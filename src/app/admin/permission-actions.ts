"use server";

import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity";
import { requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { PAGE_PERMISSIONS, permissionsConfigName, type PermissionKey } from "@/lib/permissions";

// Tick-based page access (permissions.ts): saved per user as a JSON list in app_config.
// Only a real admin can change anyone's access (requireFullAdmin), never an agent who has
// the Users page ticked.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEYS = new Set<string>(PAGE_PERMISSIONS.map((p) => p.key));

export async function savePagePermissions(userId: string, keys: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireFullAdmin();
  if (!UUID_RE.test(userId)) return { ok: false, error: "Unknown user." };
  const user = await db.one<{ role: string; agent_type: string | null }>("SELECT role, agent_type FROM users WHERE id = ?", [userId]);
  if (!user || user.role !== "agent" || user.agent_type === "broker") {
    return { ok: false, error: "Page access is set for agents and auditors only. Admins always have every page." };
  }
  const clean = [...new Set(keys.filter((k) => KEYS.has(k)))] as PermissionKey[];
  await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [
    permissionsConfigName(userId),
    JSON.stringify(clean),
  ]);
  await logActivity({ entityType: "user", entityId: userId, action: "page_access_changed", actorType: "admin", actorId: admin.userId, diff: { pages: clean } });
  revalidatePath(`/admin/users/${userId}`);
  return { ok: true };
}
