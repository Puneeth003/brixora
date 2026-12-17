import "server-only";
import { db, uuid } from "./db";
import { randomToken, sha256 } from "./crypto";

// One-time invite links for staff: /admin/join?t=<token>. The link itself proves it
// reached the invited person (by email or WhatsApp), so it sets the password directly,
// without the emailed code of the forgot-password flow. Stored in password_resets
// (token_hash set up front, a random code_hash nobody knows), so resetPassword() checks
// and uses it like any reset: once used, every open link and code for the user is retired.

/** How long an invite link works: short, so a forwarded or old message is useless. */
export const INVITE_MINUTES = 10;

/** A fresh invite link token for this staff user. Retires every earlier link and reset code. */
export async function createInviteToken(userId: string): Promise<string> {
  const token = randomToken();
  await db.run("UPDATE password_resets SET used_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND used_at IS NULL", [userId]);
  await db.insert("password_resets", {
    id: uuid(),
    user_id: userId,
    code_hash: sha256(randomToken()),
    token_hash: sha256(token),
    expires_at: new Date(Date.now() + INVITE_MINUTES * 60_000),
  });
  return token;
}

/** The staff member an invite link belongs to, while it's unused and in date. */
export async function inviteFor(token: string): Promise<{ email: string; name: string | null } | null> {
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) return null;
  return db.one<{ email: string; name: string | null }>(
    `SELECT u.email, u.name FROM password_resets r JOIN users u ON u.id = r.user_id
      WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > UTC_TIMESTAMP(3)
        AND u.role IN ('admin', 'agent') AND u.is_active = 1 AND u.email IS NOT NULL`,
    [sha256(token)],
  );
}
