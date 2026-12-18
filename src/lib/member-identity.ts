import "server-only";
import { db } from "./db";

// Member accounts: an email or WhatsApp number counts as theirs only once they sign in with a
// code sent to it. Until then it was only typed in ("your details", My account), and nobody
// proved they own it. So a typed value never lets anyone into that account, and never pulls
// someone else's listings or enquiries into it: whoever proves the value gets it.

type Field = "phone" | "email";
type Runner = Pick<typeof db, "one" | "run">;

const VERIFIED = { phone: "phone_verified_at", email: "email_verified_at" } as const;
const OTHER = { phone: "email", email: "phone" } as const;

type Holder = {
  id: string;
  role: string;
  is_active: boolean;
  phone_verified_at: string | null;
  email_verified_at: string | null;
};

/** The account holding this email / number, with what it has proven. */
export async function accountHolding(field: Field, value: string, run: Runner = db, lock = false): Promise<Holder | null> {
  return run.one<Holder>(
    `SELECT id, role, is_active, phone_verified_at, email_verified_at FROM users WHERE ${field} = ?${lock ? " FOR UPDATE" : ""}`,
    [value],
  );
}

/**
 * True when `holder` has `field` only typed in, while it signs in through the other one: a
 * member account whose owner never proved this value. Staff-made placeholder accounts
 * (nothing verified yet) are not "claimed": their owner takes them over by proving the number.
 */
export function onlyTyped(holder: Holder, field: Field): boolean {
  return holder.role === "owner" && !holder[VERIFIED[field]] && Boolean(holder[VERIFIED[OTHER[field]]]);
}

/** Takes the typed (unverified) value off that account so the person who proves it can use it. */
export async function releaseTyped(holder: Holder, field: Field, run: Runner = db): Promise<void> {
  await run.run(`UPDATE users SET ${field} = NULL WHERE id = ? AND ${VERIFIED[field]} IS NULL`, [holder.id]);
}
