import "server-only";
import { cache } from "react";
import { configValue, db } from "./db";
import { mfaRequiredFor, parseMfaPolicy, type MfaPolicy } from "./mfa-groups";
import type { AgentType } from "./types";

const KEY = "mfa_policy";

/** The workspace two-factor policy (see mfa-groups.ts); read once per request. */
export const getMfaPolicy = cache(async (): Promise<MfaPolicy> => parseMfaPolicy(await configValue(KEY)));

export async function saveMfaPolicy(policy: MfaPolicy) {
  await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [KEY, JSON.stringify(policy)]);
}

/** Active staff accounts that sign in with a password only, under the current policy. */
export async function staffWithoutMfa(): Promise<{ id: string; name: string | null; email: string }[]> {
  const policy = await getMfaPolicy();
  const rows = await db.all<{ id: string; name: string | null; email: string; role: string; agent_type: AgentType | null; mfa_required: boolean | number }>(
    "SELECT id, name, email, role, agent_type, mfa_required FROM users WHERE role IN ('admin', 'agent') AND is_active = 1 AND email IS NOT NULL ORDER BY name",
  );
  return rows.filter((u) => !mfaRequiredFor(policy, u));
}
