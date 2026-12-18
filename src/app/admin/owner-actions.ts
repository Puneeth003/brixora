"use server";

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
  revalidatePath("/admin/clients");
  revalidatePath(`/admin/clients/${clientId}`);
  return { ok: true, message: to ? `Owner changed to ${who}.` : "Lead is now unassigned." };
}
