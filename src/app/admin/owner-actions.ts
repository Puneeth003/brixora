"use server";

import { notifyLeadAssigned } from "@/lib/push-events";
import { revalidatePath } from "next/cache";
import { requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { logClientActivity } from "@/lib/crm";
import type { ActionState } from "@/lib/types";

// Change a lead's owner (the agent it is assigned to) from the lead page or the Leads
// drawer. Admins only, like the Assigned agent field in Edit details and bulk Assign.

const FIRST_CALLBACK_MS = 2 * 60 * 60 * 1000;
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

/**
 * `expected` is the owner the admin saw: the change only goes through while the lead
 * still has it, so two admins reassigning at once can't silently overwrite each other.
 * An empty ownerId makes the lead unassigned.
 */
export async function changeLeadOwner(clientId: string, ownerId: string, expected: string): Promise<ActionState> {
  const admin = await requireFullAdmin();
  if (!isUuid(String(clientId))) return { ok: false, error: "Lead not found." };
  const to = String(ownerId ?? "");
  const before = String(expected ?? "");

  let who = "Unassigned";
  if (to) {
    const owner = isUuid(to)
      ? await db.one<{ name: string | null; email: string | null }>(
          `SELECT name, email FROM users
            WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type IN ('agent', 'auditor'))`,
          [to],
        )
      : null;
    if (!owner) return { ok: false, error: "Choose an active agent. Channel partners can't own leads." };
    who = owner.name ?? owner.email ?? "agent";
  }

  // An open lead given to someone gets a first callback if none is planned.
  const res = await db.run(
    `UPDATE clients SET assigned_to = ?,
            next_follow_up = CASE WHEN ? IS NOT NULL AND status NOT IN ('won', 'lost') THEN COALESCE(next_follow_up, ?) ELSE next_follow_up END
      WHERE id = ? AND deleted_at IS NULL AND assigned_to <=> ?`,
    [to || null, to || null, new Date(Date.now() + FIRST_CALLBACK_MS), clientId, before || null],
  );
  if (!res.affectedRows) return { ok: false, error: "Someone else just changed this lead. Reload to see its current owner." };

  await logClientActivity({ clientId, type: "assigned", body: to ? `Owner changed to ${who}` : "Owner removed: unassigned", actorId: admin.userId });
  if (to) await db.update("users", { last_assigned_at: new Date() }, "id = ?", [to]);
  notifyLeadAssigned(clientId, to || null, admin.userId);
  revalidatePath("/admin/clients");
  revalidatePath(`/admin/clients/${clientId}`);
  return { ok: true, message: to ? `Owner changed to ${who}.` : "Lead is now unassigned." };
}

// ---------------------------------------------------------------------------
// Co-owners ("Shared with"): other staff who see and work the lead. The owner above stays
// the one for reports and commission. Routing rules set to "Shared" add them too.
// ---------------------------------------------------------------------------

async function coOwnerTarget(clientId: string, userId: string) {
  if (!isUuid(String(clientId)) || !isUuid(String(userId))) return null;
  const [lead, user] = await Promise.all([
    db.one<{ id: string; assigned_to: string | null }>("SELECT id, assigned_to FROM clients WHERE id = ? AND deleted_at IS NULL", [clientId]),
    db.one<{ id: string; name: string | null; email: string | null }>(
      `SELECT id, name, email FROM users
        WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type IN ('agent', 'auditor'))`,
      [userId],
    ),
  ]);
  return lead && user ? { lead, user, who: user.name ?? user.email ?? "agent" } : null;
}

export async function addCoOwner(clientId: string, userId: string): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const t = await coOwnerTarget(clientId, userId);
  if (!t) return { ok: false, error: "Choose an active agent. Channel partners can't work leads." };
  if (t.lead.assigned_to === t.user.id) return { ok: false, error: `${t.who} already owns this lead.` };
  const res = await db.run("INSERT IGNORE INTO client_owners (client_id, user_id, added_by) VALUES (?, ?, ?)", [clientId, userId, admin.userId]);
  if (res.affectedRows) await logClientActivity({ clientId, type: "note", body: `Shared with ${t.who}`, actorId: admin.userId });
  revalidatePath(`/admin/clients/${clientId}`);
  return { ok: true, message: `Shared with ${t.who}.` };
}

export async function removeCoOwner(clientId: string, userId: string): Promise<ActionState> {
  const admin = await requireFullAdmin();
  if (!isUuid(String(clientId)) || !isUuid(String(userId))) return { ok: false, error: "Lead not found." };
  const u = await db.one<{ name: string | null; email: string | null }>("SELECT name, email FROM users WHERE id = ?", [userId]);
  const res = await db.run("DELETE FROM client_owners WHERE client_id = ? AND user_id = ?", [clientId, userId]);
  if (res.affectedRows) await logClientActivity({ clientId, type: "note", body: `No longer shared with ${u?.name ?? u?.email ?? "agent"}`, actorId: admin.userId });
  revalidatePath(`/admin/clients/${clientId}`);
  return { ok: true, message: "Removed." };
}
