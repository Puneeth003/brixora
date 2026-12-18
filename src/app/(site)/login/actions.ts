"use server";

import { z } from "zod";
import { getMemberSession, recordAttempt, startSession, tooManyAttempts } from "@/lib/auth";
import { db, dbConfigured, transaction, uuid } from "@/lib/db";
import { hmac, randomDigits, safeEqual } from "@/lib/crypto";
import { normalizeIndianPhone } from "@/lib/format";
import { firstError, ownerNameSchema } from "@/lib/validation";
import { accountHolding, onlyTyped, releaseTyped } from "@/lib/member-identity";
import { loginCodeEmail, loginRefusedEmail, mailConfigured, mailErrorReason, sendMail } from "@/lib/mail";
import { site } from "@/lib/site";
import { sendOtp, sendWelcomeIfNew, whatsappConnection } from "@/lib/whatsapp";

// Member sign-in: a 6-digit code on WhatsApp or by email → session cookie → details.
// Every account has a name, an email and a WhatsApp number: whatever is missing is asked
// once, right after signing in (changed later in My account).

type Result = { ok: true } | { ok: false; error: string };

const CODE_TTL_MS = 5 * 60_000;
const MAX_VERIFY_TRIES = 5;
const OTP_SENDS_PER_HOUR = 10;

const codeHash = (phone: string, code: string) => hmac("otp", `${phone}:${code}`);

const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
const emailCodeHash = (email: string, code: string) => hmac("otp-email", `${email}:${code}`);

/** Signed in, and which details we still need (name, email, WhatsApp number). */
export async function ownerSessionState() {
  const m = await getMemberSession();
  return {
    signedIn: Boolean(m),
    name: m?.name?.trim() || null,
    needsName: Boolean(m && !m.name?.trim()),
    needsEmail: Boolean(m && !m.email),
    needsPhone: Boolean(m && !m.phone),
  };
}

/**
 * The step after signing in: the name, plus the email (WhatsApp sign-in) or WhatsApp
 * number (email sign-in) when the account has none yet. Both are required. A number
 * typed here stays unverified until they sign in with WhatsApp once, and an email typed
 * here until they sign in with an email code once.
 */
export async function saveOwnerDetails(input: { name: string; email?: string; phone?: string }): Promise<Result & { field?: "name" | "email" | "phone" }> {
  const m = await getMemberSession();
  if (!m) return { ok: false, error: "Your session expired. Please sign in again." };
  const name = ownerNameSchema.safeParse(input.name);
  if (!name.success) return { ok: false, error: firstError(name.error), field: "name" };
  const update: Record<string, unknown> = { name: name.data };

  if (!m.email) {
    const email = emailSchema.safeParse(input.email ?? "");
    if (!email.success) return { ok: false, error: firstError(email.error), field: "email" };
    const taken = await accountHolding("email", email.data);
    if (taken && taken.id !== m.id) {
      // Only typed on another account (never proven there): it doesn't block this one.
      if (!onlyTyped(taken, "email")) return { ok: false, error: "That email already has an account. Sign out and log in with that email instead.", field: "email" };
      await releaseTyped(taken, "email");
    }
    update.email = email.data;
  }
  if (!m.phone) {
    const phone = normalizeIndianPhone(input.phone ?? "");
    if (!phone) return { ok: false, error: "Enter a valid 10-digit WhatsApp number.", field: "phone" };
    const taken = await accountHolding("phone", phone);
    if (taken && taken.id !== m.id) {
      if (!onlyTyped(taken, "phone")) return { ok: false, error: "That number already has an account. Sign out and log in with WhatsApp on that number instead.", field: "phone" };
      await releaseTyped(taken, "phone");
    }
    update.phone = phone;
  }
  await db.update("users", update, "id = ?", [m.id]);
  return { ok: true };
}

export async function sendLoginCode(rawPhone: string): Promise<Result> {
  if (!dbConfigured) return { ok: false, error: "Sign-in isn't configured yet." };
  const phone = normalizeIndianPhone(rawPhone);
  if (!phone) return { ok: false, error: "Enter a valid 10-digit Indian mobile number." };
  // Outside production a missing connection is fine: the code is printed to the server console.
  if (process.env.NODE_ENV === "production" && !(await whatsappConnection())) {
    return { ok: false, error: "WhatsApp sign-in isn't set up yet. Please contact us to get access." };
  }

  // A generous cap so nobody can flood a number (or our WhatsApp bill) with codes:
  // 10 codes per number per hour, 40 per IP (tooManyAttempts widens the IP budget 4x).
  if (await tooManyAttempts("otp_send", phone, OTP_SENDS_PER_HOUR, 60, { countSuccess: true })) {
    return { ok: false, error: "Too many codes requested. Please wait a while and try again." };
  }
  await recordAttempt("otp_send", phone, true);

  const code = randomDigits(6);
  // A new code replaces any earlier one.
  await db.run("UPDATE otp_codes SET consumed_at = UTC_TIMESTAMP(3) WHERE phone = ? AND consumed_at IS NULL", [phone]);
  await db.insert("otp_codes", { id: uuid(), phone, code_hash: codeHash(phone, code), expires_at: new Date(Date.now() + CODE_TTL_MS) });

  // New customers get the welcome message first, so it arrives just above the code.
  await sendWelcomeIfNew(phone);
  if (!(await sendOtp(phone, code))) return { ok: false, error: "Could not send the code on WhatsApp. Please try again." };
  return { ok: true };
}

/** `name` is the account's saved name: null for a new number (ask for it), else shown to confirm. */
export async function verifyLoginCode(rawPhone: string, rawCode: string): Promise<{ ok: true; name: string | null; needsEmail: boolean; needsPhone: boolean } | { ok: false; error: string }> {
  if (!dbConfigured) return { ok: false, error: "Sign-in isn't configured yet." };
  const phone = normalizeIndianPhone(rawPhone);
  const code = rawCode.replace(/\D/g, "");
  const wrong = { ok: false as const, error: "That code is incorrect or has expired." };
  if (!phone || code.length !== 6) return wrong;

  if (await tooManyAttempts("otp_verify", phone, 10, 60)) {
    return { ok: false, error: "Too many attempts. Please wait a while and try again." };
  }

  const userId = await transaction(async (tx) => {
    const row = await tx.one<{ id: string; code_hash: string; attempts: number }>(
      `SELECT id, code_hash, attempts FROM otp_codes
        WHERE phone = ? AND consumed_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [phone],
    );
    if (!row || row.attempts >= MAX_VERIFY_TRIES) return null;
    if (!safeEqual(row.code_hash, codeHash(phone, code))) {
      await tx.run("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?", [row.id]);
      return null;
    }
    await tx.run("UPDATE otp_codes SET consumed_at = UTC_TIMESTAMP(3) WHERE id = ?", [row.id]);

    const existing = await accountHolding("phone", phone, tx, true);
    if (existing) {
      // Staff never sign in through the member flow.
      if (existing.role !== "owner") return null;
      if (onlyTyped(existing, "phone")) {
        // Someone who signs in by email typed this number but never proved it: it isn't their
        // account to hand over. The number comes off it, and its real owner gets their own.
        await releaseTyped(existing, "phone", tx);
      } else {
        // Blocked members can't sign in.
        if (!existing.is_active) return null;
        await tx.run("UPDATE users SET phone_verified_at = COALESCE(phone_verified_at, UTC_TIMESTAMP(3)) WHERE id = ?", [existing.id]);
        return existing.id;
      }
    }
    const id = uuid();
    await tx.insert("users", { id, role: "owner", phone, phone_verified_at: new Date() });
    return id;
  });

  await recordAttempt("otp_verify", phone, Boolean(userId));
  if (!userId) return wrong;

  // Enquiries sent from this number before signing up now show in the account.
  await db.run("UPDATE enquiries SET user_id = ? WHERE phone = ? AND user_id IS NULL", [userId, phone]);
  await db.update("users", { last_login_at: new Date() }, "id = ?", [userId]);
  await startSession("owner", userId);
  const user = await db.one<{ name: string | null; email: string | null }>("SELECT name, email FROM users WHERE id = ?", [userId]);
  return { ok: true, name: user?.name?.trim() || null, needsEmail: !user?.email, needsPhone: false };
}

/** Sends a 6-digit sign-in code by email: the alternative to WhatsApp. */
export async function sendEmailLoginCode(rawEmail: string): Promise<Result> {
  if (!dbConfigured) return { ok: false, error: "Sign-in isn't configured yet." };
  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  const email = parsed.data;
  if (process.env.NODE_ENV === "production" && !(await mailConfigured())) {
    return { ok: false, error: "Email sign-in isn't set up yet. Please use WhatsApp." };
  }
  if (await tooManyAttempts("email_otp_send", email, OTP_SENDS_PER_HOUR, 60, { countSuccess: true })) {
    return { ok: false, error: "Too many codes requested. Please wait a while and try again." };
  }
  await recordAttempt("email_otp_send", email, true);

  const user = await db.one<{ name: string | null; role: string; is_active: boolean }>("SELECT name, role, is_active FROM users WHERE email = ?", [email]);
  // Staff sign in at /admin with their password, never here; blocked members can't sign in.
  // The page answers exactly as for anyone else (so it never reveals who has an account),
  // and the email itself says why there's no code.
  if (user && (user.role !== "owner" || !user.is_active)) {
    try {
      await sendMail({ to: email, ...(await loginRefusedEmail({ name: user.name, staff: user.role !== "owner", adminUrl: `${site.url}/admin/login` })) });
    } catch (e) {
      console.error("[login] refusal email failed", e);
    }
    return { ok: true };
  }

  const code = randomDigits(6);
  await db.run("UPDATE otp_codes SET consumed_at = UTC_TIMESTAMP(3) WHERE email = ? AND consumed_at IS NULL", [email]);
  await db.insert("otp_codes", { id: uuid(), email, code_hash: emailCodeHash(email, code), expires_at: new Date(Date.now() + CODE_TTL_MS) });
  try {
    await sendMail({ to: email, ...(await loginCodeEmail({ name: user?.name ?? null, code, minutes: CODE_TTL_MS / 60_000 })) });
  } catch (e) {
    console.error("[login] email code failed", e);
    return { ok: false, error: `Could not send the email (${mailErrorReason(e)}). Please try WhatsApp instead.` };
  }
  return { ok: true };
}

/** Checks an email code; signs in (or creates the account). The WhatsApp number is asked next if missing. */
export async function verifyEmailLoginCode(rawEmail: string, rawCode: string): Promise<{ ok: true; name: string | null; needsEmail: boolean; needsPhone: boolean } | { ok: false; error: string }> {
  if (!dbConfigured) return { ok: false, error: "Sign-in isn't configured yet." };
  const parsed = emailSchema.safeParse(rawEmail);
  const code = rawCode.replace(/\D/g, "");
  const wrong = { ok: false as const, error: "That code is incorrect or has expired." };
  if (!parsed.success || code.length !== 6) return wrong;
  const email = parsed.data;

  if (await tooManyAttempts("email_otp_verify", email, 10, 60)) {
    return { ok: false, error: "Too many attempts. Please wait a while and try again." };
  }

  const userId = await transaction(async (tx) => {
    const row = await tx.one<{ id: string; code_hash: string; attempts: number }>(
      `SELECT id, code_hash, attempts FROM otp_codes
        WHERE email = ? AND consumed_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [email],
    );
    if (!row || row.attempts >= MAX_VERIFY_TRIES) return null;
    if (!safeEqual(row.code_hash, emailCodeHash(email, code))) {
      await tx.run("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?", [row.id]);
      return null;
    }
    await tx.run("UPDATE otp_codes SET consumed_at = UTC_TIMESTAMP(3) WHERE id = ?", [row.id]);

    const existing = await accountHolding("email", email, tx, true);
    if (existing) {
      if (existing.role !== "owner") return null;
      if (onlyTyped(existing, "email")) {
        // Typed into a WhatsApp account but never proven (see verifyLoginCode): free it.
        await releaseTyped(existing, "email", tx);
      } else {
        if (!existing.is_active) return null;
        await tx.run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP(3)) WHERE id = ?", [existing.id]);
        return existing.id;
      }
    }
    const id = uuid();
    await tx.insert("users", { id, role: "owner", email, email_verified_at: new Date() });
    return id;
  });

  await recordAttempt("email_otp_verify", email, Boolean(userId));
  if (!userId) return wrong;
  // Past enquiries are linked by a verified WhatsApp number only (see verifyLoginCode).
  await db.update("users", { last_login_at: new Date() }, "id = ?", [userId]);
  await startSession("owner", userId);
  const user = await db.one<{ name: string | null; phone: string | null }>("SELECT name, phone FROM users WHERE id = ?", [userId]);
  return { ok: true, name: user?.name?.trim() || null, needsEmail: false, needsPhone: !user?.phone };
}
