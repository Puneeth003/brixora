"use server";

import { clientIp, recordAttempt, requireFullAdmin, tooManyAttempts } from "@/lib/auth";
import { hmac, randomDigits, randomToken, safeEqual, sha256, tryDecrypt, verifyTotp } from "@/lib/crypto";
import { db, uuid } from "@/lib/db";
import { backupCodeEmail, sendMail } from "@/lib/mail";

// Settings → Backup: a full-admin asks for a code, enters it, and gets a one-time token
// that the download route (/admin/backup/download) swaps for the .sql file. The code is
// emailed to the admin, or comes from their authenticator app when they have one set up.

const CODE_MINUTES = 10;
const TOKEN_MINUTES = 10;
const MAX_CODE_TRIES = 5;

const codeHash = (userId: string, code: string) => hmac("backup-code", `${userId}:${code}`);
const mask = (email: string) => email.replace(/^(.)(.*)(@.*)$/, (_m, a: string, b: string, c: string) => `${a}${"•".repeat(Math.min(b.length, 6))}${c}`);

export type BackupCodeState = { ok: boolean; error?: string; message?: string; sent?: boolean } | null;
export type BackupVerifyState = { ok: boolean; error?: string; token?: string } | null;

/** Step 1: email a 6-digit code to the signed-in admin. */
export async function sendBackupCode(): Promise<BackupCodeState> {
  const admin = await requireFullAdmin();
  if (await tooManyAttempts("backup_send", admin.userId, 3, 15, { countSuccess: true })) {
    return { ok: false, error: "Too many codes asked for. Try again in 15 minutes." };
  }
  await recordAttempt("backup_send", admin.userId, true);

  const code = randomDigits(6);
  const ip = await clientIp();
  // A new code retires every earlier unused one.
  await db.run("UPDATE backup_requests SET used_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND used_at IS NULL AND token_hash IS NULL", [admin.userId]);
  await db.insert("backup_requests", {
    id: uuid(),
    user_id: admin.userId,
    code_hash: codeHash(admin.userId, code),
    expires_at: new Date(Date.now() + CODE_MINUTES * 60_000),
    ip,
  });
  try {
    await sendMail({ to: admin.email, ...(await backupCodeEmail({ name: admin.name, code, minutes: CODE_MINUTES, ip })) });
  } catch (e) {
    console.error("[backup] code email failed", e);
    return { ok: false, error: "The code email couldn't be sent. Check Settings → Security → email, or use your authenticator app." };
  }
  return { ok: true, sent: true, message: `Code sent to ${mask(admin.email)}. It works for ${CODE_MINUTES} minutes.` };
}

/** One-time download token, valid TOKEN_MINUTES, tied to a backup_requests row. */
async function issueToken(rowId: string) {
  const token = randomToken();
  const set = await db.update(
    "backup_requests",
    { token_hash: sha256(token), expires_at: new Date(Date.now() + TOKEN_MINUTES * 60_000) },
    "id = ? AND token_hash IS NULL AND used_at IS NULL",
    [rowId],
  );
  return set ? token : null;
}

/** Step 2: check the emailed code (or an authenticator code) and hand back a download token. */
export async function verifyBackupCode(_prev: BackupVerifyState, formData: FormData): Promise<BackupVerifyState> {
  const admin = await requireFullAdmin();
  const code = String(formData.get("code") ?? "").replace(/\D/g, "");
  const method = formData.get("method") === "app" ? "app" : "email";
  if (code.length !== 6) return { ok: false, error: "Enter the 6-digit code." };
  if (await tooManyAttempts("backup_verify", admin.userId, 10, 15)) {
    return { ok: false, error: "Too many wrong codes. Try again in 15 minutes." };
  }

  if (method === "app") {
    const user = await db.one<{ totp_secret: string | null; totp_enabled: boolean; totp_last_step: number | null }>(
      "SELECT totp_secret, totp_enabled, totp_last_step FROM users WHERE id = ?",
      [admin.userId],
    );
    const secret = user?.totp_enabled && user.totp_secret ? tryDecrypt(user.totp_secret) : null;
    if (!secret) return { ok: false, error: "You don't have an authenticator app set up. Use the emailed code." };
    const step = verifyTotp(secret, code);
    // Each code works once, also across sign-in.
    const ok = step !== null && step > (user?.totp_last_step ?? -1);
    await recordAttempt("backup_verify", admin.userId, ok);
    if (!ok) return { ok: false, error: "That code didn't work. Check your authenticator app and try again." };
    const claimed = await db.update("users", { totp_last_step: step }, "id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)", [admin.userId, step]);
    if (!claimed) return { ok: false, error: "That code was just used. Wait for the next one." };
    const id = uuid();
    await db.insert("backup_requests", { id, user_id: admin.userId, code_hash: null, expires_at: new Date(Date.now() + TOKEN_MINUTES * 60_000), ip: await clientIp() });
    const token = await issueToken(id);
    return token ? { ok: true, token } : { ok: false, error: "Something went wrong. Try again." };
  }

  const live = await db.one<{ id: string; code_hash: string }>(
    `SELECT id, code_hash FROM backup_requests
      WHERE user_id = ? AND code_hash IS NOT NULL AND used_at IS NULL AND token_hash IS NULL AND expires_at > UTC_TIMESTAMP(3)
      ORDER BY created_at DESC LIMIT 1`,
    [admin.userId],
  );
  if (!live) return { ok: false, error: "That code has expired. Ask for a new one." };
  // Claim one guess first, so parallel requests can't go past MAX_CODE_TRIES.
  const claimed = (await db.run("UPDATE backup_requests SET attempts = attempts + 1 WHERE id = ? AND used_at IS NULL AND attempts < ?", [live.id, MAX_CODE_TRIES])).affectedRows === 1;
  if (!claimed) {
    await db.update("backup_requests", { used_at: new Date() }, "id = ?", [live.id]);
    await recordAttempt("backup_verify", admin.userId, false);
    return { ok: false, error: "Too many wrong codes. Ask for a new code." };
  }
  const matches = safeEqual(live.code_hash, codeHash(admin.userId, code));
  await recordAttempt("backup_verify", admin.userId, matches);
  if (!matches) return { ok: false, error: "That code is incorrect." };
  const token = await issueToken(live.id);
  return token ? { ok: true, token } : { ok: false, error: "That code was already used. Ask for a new one." };
}
