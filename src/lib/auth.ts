import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { staffSideDesk } from "./desks";
import { PAGE_GRANT_HEADER } from "./page-grant";
import { db, dbConfigured } from "./db";
import { ipFromHeaders } from "./client-ip";
import { mfaRequiredFor } from "./mfa-groups";
import { getMfaPolicy } from "./mfa-policy";
import { hmac, randomToken, safeEqual, sha256 } from "./crypto";
import { ADMIN_PATH_HEADER, nextQuery } from "./safe-next";
import { AGENT_DEFAULT, parsePermissions, permissionsConfigName, type PermissionKey } from "./permissions";
import type { Desk } from "./desks";
import type { AgentType, Profile } from "./types";

// Database-backed sessions. The cookie holds a random token; the sessions table keeps
// only its SHA-256. Owners and staff (admin + agents) use separate cookies, and the
// staff cookie is scoped to /admin so it is never sent with public pages.

type Kind = "owner" | "admin";

const COOKIE: Record<Kind, { name: string; path: string; maxAge: number; sameSite: "lax" | "strict" }> = {
  owner: { name: "brx_owner", path: "/", maxAge: 30 * 86_400, sameSite: "lax" },
  admin: { name: "brx_admin", path: "/admin", maxAge: 12 * 3_600, sameSite: "strict" },
};

const PROFILE_COLUMNS = "u.id, u.role, u.name, u.phone, u.wa_opt_out, u.created_at";

type SessionRow = Profile & {
  session_id: string;
  mfa_verified: boolean;
  email: string | null;
  totp_enabled: boolean;
  /** Per-person two-factor switch (Users → user); the workspace policy can override it (mfa-groups.ts). */
  mfa_required: boolean | number;
  phone_verified_at: string | null;
  email_verified_at: string | null;
  is_active: boolean;
  agent_type: AgentType | null;
  desk: Desk | null;
};

/** The caller's IP as the host's proxy saw it (see client-ip.ts: spoofed headers don't count). */
export async function clientIp() {
  return ipFromHeaders(await headers());
}

async function readSession(kind: Kind): Promise<SessionRow | null> {
  if (!dbConfigured) return null;
  const token = (await cookies()).get(COOKIE[kind].name)?.value;
  if (!token) return null;
  return db.one<SessionRow>(
    `SELECT s.id AS session_id, s.mfa_verified, ${PROFILE_COLUMNS}, u.email, u.totp_enabled, u.mfa_required, u.phone_verified_at, u.email_verified_at, u.is_active, u.agent_type, u.desk
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.kind = ? AND s.expires_at > UTC_TIMESTAMP(3) AND u.is_active = 1`,
    [sha256(token), kind],
  );
}

/** Creates a session and sets its cookie. Call only from a server action / route handler. */
export async function startSession(kind: Kind, userId: string, opts: { mfaVerified?: boolean } = {}) {
  const token = randomToken();
  const c = COOKIE[kind];
  const h = await headers();
  await db.insert("sessions", {
    id: sha256(token),
    user_id: userId,
    kind,
    mfa_verified: opts.mfaVerified ?? false,
    ip: await clientIp(),
    user_agent: h.get("user-agent")?.slice(0, 255) ?? null,
    expires_at: new Date(Date.now() + c.maxAge * 1000),
  });
  (await cookies()).set(c.name, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: c.sameSite,
    path: c.path,
    maxAge: c.maxAge,
  });
}

/** Deletes the current session (if any) and clears its cookie. */
export async function endSession(kind: Kind) {
  const store = await cookies();
  const token = store.get(COOKIE[kind].name)?.value;
  if (token && dbConfigured) await db.run("DELETE FROM sessions WHERE id = ?", [sha256(token)]);
  store.set(COOKIE[kind].name, "", { path: COOKIE[kind].path, maxAge: 0 });
}

/** Marks the current admin session as TOTP-verified. */
export async function markSessionMfaVerified() {
  const token = (await cookies()).get(COOKIE.admin.name)?.value;
  if (!token) return false;
  return (await db.update("sessions", { mfa_verified: true }, "id = ? AND kind = 'admin'", [sha256(token)])) > 0;
}

// ---------------------------------------------------------------------------
// Owners
// ---------------------------------------------------------------------------

/**
 * Signed-in member or null. Never redirects. They signed in with a WhatsApp code (phone
 * verified) or an email code (email verified); either way the account has a WhatsApp
 * number, asked right after an email sign-in.
 */
export async function getOwner(): Promise<{ id: string; phone: string; profile: Profile } | null> {
  const s = await readSession("owner");
  if (!s?.phone || !(s.phone_verified_at || (s.email && s.email_verified_at))) return null;
  const profile: Profile = { id: s.id, role: s.role, name: s.name, phone: s.phone, wa_opt_out: s.wa_opt_out, created_at: s.created_at };
  return { id: s.id, phone: s.phone, profile };
}

/**
 * The member session as it stands, even before their details are complete (an email
 * sign-in with no WhatsApp number yet). Only for the sign-in flow; everything else uses getOwner.
 */
export async function getMemberSession() {
  const s = await readSession("owner");
  if (!s || s.role !== "owner" || !(s.phone_verified_at || (s.email && s.email_verified_at))) return null;
  return { id: s.id, name: s.name, phone: s.phone, email: s.email };
}

export async function requireOwner(returnTo = "/manage") {
  const owner = await getOwner();
  if (!owner) redirect(`/manage?next=${encodeURIComponent(returnTo)}`);
  return owner;
}

// ---------------------------------------------------------------------------
// Staff: admin (everything) and agents (CRM, their own clients)
// ---------------------------------------------------------------------------


export type StaffRole = "admin" | "agent";
export type Staff = {
  userId: string;
  email: string;
  name: string | null;
  role: StaffRole;
  /** users.agent_type: null for admins (and older agent rows). */
  agentType: AgentType | null;
  /** users.desk: the desk this staff ID works; null = no desk (admins see every desk). */
  desk: Desk | null;
  /** Channel partner: an agent with agent_type 'broker'. Sees only the partner portal. */
  isPartner: boolean;
};

type StaffCheck =
  | ({ status: "ok" } & Staff)
  | { status: "signed_out" }
  | { status: "not_admin" }
  | { status: "needs_mfa"; enrolled: boolean; userId: string; email: string };

export async function checkStaff(): Promise<StaffCheck> {
  const s = await readSession("admin");
  if (!s?.email) return { status: "signed_out" };
  if (s.role !== "admin" && s.role !== "agent") return { status: "not_admin" };
  if (mfaRequiredFor(await getMfaPolicy(), s) && (!s.mfa_verified || !s.totp_enabled)) {
    return { status: "needs_mfa", enrolled: s.totp_enabled, userId: s.id, email: s.email };
  }
  const agentType = s.role === "admin" ? null : (s.agent_type ?? null);
  return {
    status: "ok",
    userId: s.id,
    email: s.email,
    name: s.name,
    role: s.role,
    agentType,
    // Two desks for people: Sale (which covers buyers) and Rent.
    desk: staffSideDesk(s.desk),
    isPartner: s.role === "agent" && agentType === "broker",
  };
}

/** Same as checkStaff, but an agent session counts as "not_admin". */
export async function checkAdmin(): Promise<StaffCheck> {
  const check = await checkStaff();
  return check.status === "ok" && check.role !== "admin" ? { status: "not_admin" } : check;
}

/** Where a signed-in partner lands; they never see the internal admin pages. */
export const PARTNER_HOME = "/admin/partner";

/**
 * Signed-in admin or agent (TOTP-verified when 2FA is on); otherwise redirects to login / MFA.
 * Channel partners are sent to their portal unless `allowPartner` is set (the panel
 * layout, settings → profile, and the partner pages via requirePartner).
 */
export async function requireStaff(opts: { allowPartner?: boolean } = {}): Promise<Staff> {
  const check = await checkStaff();
  if (check.status === "ok") {
    if (check.isPartner && !opts.allowPartner) redirect(PARTNER_HOME);
    const { userId, email, name, role, agentType, desk, isPartner } = check;
    return { userId, email, name, role, agentType, desk, isPartner };
  }
  // Back to the page they were opening once they have signed in (validated in safe-next.ts).
  const next = nextQuery((await headers()).get(ADMIN_PATH_HEADER));
  if (check.status === "needs_mfa") redirect(`/admin/mfa${next}`);
  redirect(`/admin/login${next}`);
}

/**
 * Pages only. Admin, plus agents who have this page ticked (permissions.ts): proxy.ts checks the
 * ticks and sends a grant signed with this session. Everyone else goes to their CRM.
 * Server actions must use requireAdminFor / requireFullAdmin instead: the grant belongs to
 * the page URL, and an action can be posted to any page URL.
 */
export async function requireAdmin(): Promise<Staff> {
  const staff = await requireStaff();
  if (staff.role !== "admin" && !(await hasPageGrant())) redirect("/admin/clients");
  return staff;
}

/**
 * A real admin only, never an agent with a ticked page: for changing staff accounts, roles and
 * page access, so nobody can give themselves more access.
 */
export async function requireFullAdmin(): Promise<Staff> {
  const staff = await requireStaff();
  if (staff.role !== "admin") redirect("/admin/clients");
  return staff;
}

/**
 * For server actions (never requireAdmin there): an admin, or an agent whose own saved ticks
 * include one of `keys`. requireAdmin's page grant only proves the agent may open the page the
 * request was posted to, and any action can be posted to any page, so actions check the ticks
 * themselves. No keys = admins only. Partners never pass.
 */
export async function requireAdminFor(...keys: PermissionKey[]): Promise<Staff> {
  const staff = await requireStaff();
  if (staff.role === "admin") return staff;
  if (keys.length && !staff.isPartner) {
    const row = await db.one<{ value: string | null }>("SELECT value FROM app_config WHERE name = ?", [
      permissionsConfigName(staff.userId),
    ]);
    const perms = parsePermissions(row?.value) ?? AGENT_DEFAULT;
    if (keys.some((k) => perms.includes(k))) return staff;
  }
  redirect("/admin/clients");
}

/** True when proxy.ts granted this request's page to the signed-in agent. */
async function hasPageGrant() {
  const grant = (await headers()).get(PAGE_GRANT_HEADER);
  const token = (await cookies()).get(COOKIE.admin.name)?.value;
  if (!grant || !token) return false;
  try {
    return safeEqual(grant, hmac("page-grant", sha256(token)));
  } catch {
    return false;
  }
}

/** Channel partner only (partner portal pages and actions). Internal staff go to the dashboard. */
export async function requirePartner(): Promise<Staff> {
  const staff = await requireStaff({ allowPartner: true });
  if (!staff.isPartner) redirect("/admin");
  return staff;
}

// ---------------------------------------------------------------------------
// Rate limiting (auth_attempts ledger)
// ---------------------------------------------------------------------------

export type AttemptKind =
  | "admin_password"
  | "admin_totp"
  | "otp_send"
  | "otp_verify"
  | "email_otp_send"
  | "email_otp_verify"
  | "reset_send"
  | "reset_verify"
  | "password_change"
  | "backup_send"
  | "backup_verify"
  | "enquiry";

export async function recordAttempt(kind: AttemptKind, identifier: string, success: boolean) {
  await db.insert("auth_attempts", { kind, identifier, ip: await clientIp(), success });
}

/** True when failures for this identifier or this IP within the window reach `max`. */
/**
 * Staff password lockout. Counted per email AND address, so someone who only knows an admin's
 * email can't lock them out from one machine: 5 wrong passwords per email from one IP, 20 from
 * one IP in all, and 50 per email from everywhere (a spread-out guessing run) in 15 minutes.
 */
export async function tooManyPasswordAttempts(email: string) {
  const ip = await clientIp();
  const since = new Date(Date.now() - 15 * 60_000);
  const q = "SELECT COUNT(*) FROM auth_attempts WHERE kind = 'admin_password' AND success = 0 AND created_at > ?";
  const [fromHere, total, byIp] = await Promise.all([
    ip ? db.count(`${q} AND identifier = ? AND ip = ?`, [since, email, ip]) : db.count(`${q} AND identifier = ? AND ip IS NULL`, [since, email]),
    db.count(`${q} AND identifier = ?`, [since, email]),
    ip ? db.count(`${q} AND ip = ?`, [since, ip]) : Promise.resolve(0),
  ]);
  return fromHere >= 5 || total >= 50 || byIp >= 20;
}

export async function tooManyAttempts(kind: AttemptKind, identifier: string, max: number, windowMinutes: number, opts: { countSuccess?: boolean } = {}) {
  const ip = await clientIp();
  const success = opts.countSuccess ? "" : "AND success = 0";
  const since = new Date(Date.now() - windowMinutes * 60_000);
  const [byId, byIp] = await Promise.all([
    db.count(`SELECT COUNT(*) FROM auth_attempts WHERE kind = ? AND identifier = ? ${success} AND created_at > ?`, [kind, identifier, since]),
    ip
      ? db.count(`SELECT COUNT(*) FROM auth_attempts WHERE kind = ? AND ip = ? ${success} AND created_at > ?`, [kind, ip, since])
      : Promise.resolve(0),
  ]);
  // The per-IP budget is wider: one office or mobile carrier NAT can share an IP.
  return byId >= max || byIp >= max * 4;
}
