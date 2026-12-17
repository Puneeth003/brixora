// Workspace two-factor sign-in policy (Settings → Security), shared by server and client code.
//
//   * Switched off: nobody is asked for an authenticator code; a password is enough.
//   * Switched on: every group ticked as compulsory must use the authenticator, and admins
//     can't switch it off for anyone in that group. Groups left unticked follow the
//     per-person switch (Users → name → Access).
//
// Stored as JSON in app_config under "mfa_policy". With no saved policy it's on with
// nothing compulsory, which is how sign-in worked before the policy existed.

import type { AgentType } from "./types";

export const MFA_GROUPS = [
  { key: "admin", label: "Admins", hint: "Full access to the workspace" },
  { key: "agent", label: "Staff (agents)", hint: "Sales and rental agents in the CRM" },
  { key: "auditor", label: "Site auditors", hint: "Field staff who verify properties on site" },
  { key: "partner", label: "Channel partners", hint: "Outside brokers using the partner portal" },
] as const;

export type MfaGroup = (typeof MFA_GROUPS)[number]["key"];
export type MfaPolicy = { on: boolean; required: MfaGroup[] };

export const DEFAULT_MFA_POLICY: MfaPolicy = { on: true, required: [] };

const GROUP_KEYS = new Set<string>(MFA_GROUPS.map((g) => g.key));
export const isMfaGroup = (v: unknown): v is MfaGroup => typeof v === "string" && GROUP_KEYS.has(v);

export function parseMfaPolicy(raw: string | null | undefined): MfaPolicy {
  if (!raw) return DEFAULT_MFA_POLICY;
  try {
    const v = JSON.parse(raw) as { on?: unknown; required?: unknown };
    return {
      on: v.on !== false,
      required: Array.isArray(v.required) ? [...new Set(v.required.filter(isMfaGroup))] : [],
    };
  } catch {
    return DEFAULT_MFA_POLICY;
  }
}

/** Which policy group a staff account belongs to. */
export function mfaGroupOf(role: string, agentType: AgentType | null | undefined): MfaGroup {
  if (role === "admin") return "admin";
  if (agentType === "auditor") return "auditor";
  if (agentType === "broker") return "partner";
  return "agent";
}

/** How the policy treats one account: forced on, forced off, or left to its own switch. */
export function mfaLock(policy: MfaPolicy, group: MfaGroup): "compulsory" | "off" | null {
  if (!policy.on) return "off";
  return policy.required.includes(group) ? "compulsory" : null;
}

/** Whether this account must enter an authenticator code to sign in. */
export function mfaRequiredFor(policy: MfaPolicy, user: { role: string; agent_type?: AgentType | null; mfa_required: boolean | number }): boolean {
  const lock = mfaLock(policy, mfaGroupOf(user.role, user.agent_type));
  if (lock === "off") return false;
  if (lock === "compulsory") return true;
  return Boolean(Number(user.mfa_required));
}
