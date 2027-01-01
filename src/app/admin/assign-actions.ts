"use server";

import { notifyLeadAssigned, notifyLeadsAssigned } from "@/lib/push-events";
import { revalidatePath } from "next/cache";
import { requireFullAdmin } from "@/lib/auth";
import { diffFields, logActivity, SETTINGS_ENTITY_ID } from "@/lib/activity";
import { AUTO_ASSIGN_CONFIG, assignLead, autoAssignOn } from "@/lib/assign";
import { logClientActivity } from "@/lib/crm";
import { db } from "@/lib/db";
import { clientDeskFilter, deskLabel, isDesk } from "@/lib/desks";
import type { ActionState } from "@/lib/types";

// Lead assignment actions (feature: assign). Admin only: the auto-assign switch and the
// Unassigned leads queue on the clients page.

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const FIRST_CALLBACK_MS = 2 * 60 * 60 * 1000;

/** Automations → Lead routing: switch automatic lead assignment on or off. */
export async function setAutoAssign(on: boolean): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const next = on === true ? "1" : "0";
  const before = (await autoAssignOn()) ? "1" : "0";
  await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [AUTO_ASSIGN_CONFIG, next]);
  const changes = diffFields({ [AUTO_ASSIGN_CONFIG]: before }, { [AUTO_ASSIGN_CONFIG]: next });
  if (Object.keys(changes).length) {
    await logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action: "settings_changed", actorType: "admin", actorId: admin.userId, diff: changes });
  }
  revalidatePath("/admin/settings");
  revalidatePath("/admin/automations/routing");
  revalidatePath("/admin/clients");
  return { ok: true, message: next === "1" ? "New leads will be assigned automatically." : "New leads will wait in the Unassigned queue." };
}

/** Unassigned leads queue: give one lead to a chosen in-house agent (or admin). */
export async function assignFromQueue(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const clientId = formData.get("client_id");
  const agentId = formData.get("agent_id");
  if (!isUuid(clientId)) return { ok: false, error: "That lead could not be found." };
  if (!isUuid(agentId)) return { ok: false, error: "Choose who should take this lead." };

  const agent = await db.one<{ id: string; name: string | null; email: string | null }>(
    `SELECT id, name, email FROM users
      WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type = 'agent')`,
    [agentId],
  );
  if (!agent) return { ok: false, error: "That person can't take leads (inactive, a channel partner or an auditor)." };

  // Only while still unassigned, so two admins working the queue never overwrite each other.
  const res = await db.run(
    "UPDATE clients SET assigned_to = ?, next_follow_up = COALESCE(next_follow_up, ?) WHERE id = ? AND assigned_to IS NULL AND status NOT IN ('won', 'lost')",
    [agent.id, new Date(Date.now() + FIRST_CALLBACK_MS), clientId],
  );
  if (!res.affectedRows) {
    revalidatePath("/admin/clients");
    return { ok: false, error: "Someone else has already taken this lead." };
  }
  await db.update("users", { last_assigned_at: new Date() }, "id = ?", [agent.id]);
  await logClientActivity({ clientId, type: "assigned", body: `Assigned to ${agent.name ?? agent.email ?? "agent"}`, actorId: admin.userId });
  notifyLeadAssigned(clientId, agent.id, admin.userId);
  revalidatePath("/admin/clients");
  return { ok: true, message: `Assigned to ${agent.name ?? agent.email ?? "agent"}.` };
}

/** Unassigned leads queue: run the round-robin again (after someone joins the desk). */
export async function retryAutoAssign(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const raw = formData.get("desk");
  const desk = isDesk(raw) ? raw : null;
  const filter = clientDeskFilter(desk, "c");
  const rows = await db.all<{ id: string }>(
    `SELECT c.id FROM clients c WHERE c.assigned_to IS NULL AND c.status NOT IN ('won', 'lost') AND c.deleted_at IS NULL AND ${filter.sql} ORDER BY c.created_at ASC LIMIT 200`,
    filter.values,
  );
  if (!rows.length) return { ok: true, message: "No unassigned leads left." };
  if (!(await autoAssignOn())) return { ok: false, error: "Automatic assignment is switched off in Automations → Lead routing." };

  let assigned = 0;
  const perAgent = new Map<string, number>();
  for (const r of rows) {
    const out = await assignLead(r.id, { actorId: admin.userId });
    if (out.assignedTo) {
      assigned++;
      perAgent.set(out.assignedTo, (perAgent.get(out.assignedTo) ?? 0) + 1);
    }
  }
  for (const [agentId, n] of perAgent) notifyLeadsAssigned(agentId, n, admin.userId);
  revalidatePath("/admin/clients");
  const left = rows.length - assigned;
  if (!assigned) return { ok: false, error: `No one is on ${desk ? `the ${deskLabel(desk)}` : "these desks"} to take leads yet. Give an agent a desk on their staff page, or assign by hand.` };
  return { ok: true, message: `Assigned ${assigned} lead${assigned === 1 ? "" : "s"}.${left ? ` ${left} still need someone on their desk.` : ""}` };
}
