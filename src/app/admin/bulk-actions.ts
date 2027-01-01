"use server";

import { notifyLeadsAssigned } from "@/lib/push-events";
import { afterWonMove } from "@/lib/won-gate";
import { revalidatePath } from "next/cache";
import { requireStaff, type Staff, requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { changeClientStage, clientScope, logClientActivity } from "@/lib/crm";
import { clientDesk, deskLabel, type Desk } from "@/lib/desks";
import { findStage, stagesFor } from "@/lib/lead-stages";
import { cleanIds, moveToTrash } from "@/lib/lead-trash";
import type { ActionState, Client, LeadTemperature } from "@/lib/types";

// Bulk actions on the Clients list (feature: bulk actions). Every action re-checks the
// session and only touches leads in the caller's scope (clientScope: an agent's own and
// team's leads; admins everything not in Trash). Assigning and moving to Trash are
// admin-only. Changes are per lead and conditional, so two people working the same
// leads never overwrite each other blindly; each lead's timeline records the change.

const MAX = 500;
const FIRST_CALLBACK_MS = 2 * 60 * 60 * 1000;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type ScopedLead = Pick<Client, "id" | "name" | "status" | "desk" | "type" | "listing_type" | "assigned_to" | "temperature">;

/** The chosen leads this staff member may change (live leads only). */
async function scopedLeads(staff: Staff, ids: unknown): Promise<ScopedLead[]> {
  const clean = cleanIds(ids, MAX);
  if (!clean.length) return [];
  const scope = clientScope(staff);
  return db.all<ScopedLead>(
    `SELECT c.id, c.name, c.status, c.desk, c.type, c.listing_type, c.assigned_to, c.temperature
       FROM clients c WHERE c.id IN (?) AND ${scope.sql}`,
    [clean, ...scope.values],
  );
}

function done(message: string, skipped: string[] = []): ActionState {
  revalidatePath("/admin/clients");
  return { ok: true, message: [message, ...skipped].join(" ") };
}

const nothing: ActionState = { ok: false, error: "None of the chosen leads can be changed. They may have been moved, or aren't yours." };

/** Give the chosen leads to one in-house agent (or admin). Admins only. */
export async function bulkAssign(input: { ids: string[]; agentId: string }): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const agentId = String(input?.agentId ?? "");
  const agent = /^[0-9a-f-]{36}$/i.test(agentId)
    ? await db.one<{ id: string; name: string | null; email: string | null }>(
        `SELECT id, name, email FROM users
          WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type = 'agent')`,
        [agentId],
      )
    : null;
  if (!agent) return { ok: false, error: "Choose an active agent. Channel partners and auditors can't take leads." };
  const leads = await scopedLeads(admin, input?.ids);
  if (!leads.length) return nothing;

  const who = agent.name ?? agent.email ?? "agent";
  let moved = 0;
  for (const c of leads) {
    if (c.assigned_to === agent.id) continue;
    // Only while it still has the owner we saw; an open lead gets a first callback if none is planned.
    const res = await db.run(
      `UPDATE clients SET assigned_to = ?,
              next_follow_up = CASE WHEN status NOT IN ('won', 'lost') THEN COALESCE(next_follow_up, ?) ELSE next_follow_up END
        WHERE id = ? AND deleted_at IS NULL AND assigned_to <=> ?`,
      [agent.id, new Date(Date.now() + FIRST_CALLBACK_MS), c.id, c.assigned_to],
    );
    if (!res.affectedRows) continue;
    moved++;
    await logClientActivity({ clientId: c.id, type: "assigned", body: `Assigned to ${who}`, actorId: admin.userId });
  }
  if (moved) await db.update("users", { last_assigned_at: new Date() }, "id = ?", [agent.id]);
  notifyLeadsAssigned(agent.id, moved, admin.userId);
  const already = leads.length - moved;
  return done(moved ? `Assigned ${plural(moved, "lead")} to ${who}.` : `Nothing to change.`, already ? [`${plural(already, "lead")} already with ${who} or changed by someone else.`] : []);
}

/**
 * Move the chosen leads to a stage. Stages belong to a desk: a lead whose desk has no
 * stage with this key is left alone and counted. Lost needs a reason.
 */
export async function bulkStage(input: { ids: string[]; stage: string; lostReason?: string | null }): Promise<ActionState> {
  const staff = await requireStaff();
  const key = String(input?.stage ?? "");
  if (!/^[a-z0-9_]{1,40}$/.test(key)) return { ok: false, error: "Choose a stage." };
  const lostReason = String(input?.lostReason ?? "").trim().slice(0, 200) || null;
  if (key === "lost" && !lostReason) return { ok: false, error: "Add a reason for losing these leads." };
  const leads = await scopedLeads(staff, input?.ids);
  if (!leads.length) return nothing;

  let moved = 0;
  let same = 0;
  let raced = 0;
  let pendingDeals = 0;
  const offDesk = new Set<Desk>();
  let offDeskCount = 0;
  let label = key;
  for (const c of leads) {
    const desk = clientDesk(c);
    const stage = findStage(await stagesFor(desk), key);
    if (!stage) {
      offDesk.add(desk);
      offDeskCount++;
      continue;
    }
    label = stage.label;
    if (c.status === key) {
      same++;
      continue;
    }
    const ok = await changeClientStage(c, key, { actorId: staff.userId, lostReason: stage.kind === "lost" ? lostReason : null });
    if (ok) {
      moved++;
      // Won in bulk: each lead's deal goes into Deals as commission pending.
      if (stage.kind === "won") {
        await afterWonMove(c.id, stage, staff.userId);
        pendingDeals++;
      }
    } else raced++;
  }
  const notes: string[] = [];
  if (same) notes.push(`${plural(same, "lead was", "leads were")} already there.`);
  if (offDeskCount) notes.push(`${plural(offDeskCount, "lead")} skipped: the ${[...offDesk].map((d) => deskLabel(d).toLowerCase()).join(" and ")} has no such stage.`);
  if (pendingDeals) notes.push(`Their deals are in Deals as commission pending.`);
  if (raced) notes.push(`${plural(raced, "lead")} changed by someone else meanwhile.`);
  if (!moved && !same) return { ok: false, error: notes.join(" ") || "No lead could be moved." };
  if (moved) revalidatePath("/admin", "layout");
  return done(moved ? `Moved ${plural(moved, "lead")} to ${label}.` : "Nothing to change.", notes);
}

const TEMPERATURES: (LeadTemperature | "")[] = ["hot", "warm", "cold", ""];

/** Set (or clear, with "") the temperature of the chosen leads. */
export async function bulkTemperature(input: { ids: string[]; temperature: string }): Promise<ActionState> {
  const staff = await requireStaff();
  const t = String(input?.temperature ?? "") as LeadTemperature | "";
  if (!TEMPERATURES.includes(t)) return { ok: false, error: "Choose hot, warm or cold." };
  const leads = await scopedLeads(staff, input?.ids);
  if (!leads.length) return nothing;
  const value = t || null;
  let changed = 0;
  for (const c of leads) {
    if ((c.temperature ?? null) === value) continue;
    const res = await db.run("UPDATE clients SET temperature = ? WHERE id = ? AND deleted_at IS NULL AND temperature <=> ?", [value, c.id, c.temperature ?? null]);
    if (!res.affectedRows) continue;
    changed++;
    const label = (x: string | null) => (x ? x[0].toUpperCase() + x.slice(1) : "None");
    await logClientActivity({ clientId: c.id, type: "temperature", body: `${label(c.temperature ?? null)} → ${label(value)}`, actorId: staff.userId });
  }
  return done(changed ? `${value ? `Marked ${plural(changed, "lead")} ${value}` : `Cleared the temperature of ${plural(changed, "lead")}`}.` : "Nothing to change.");
}

/** Active tags for the bulk bar's tag picker. */
export async function bulkTagOptions(): Promise<{ value: string; label: string; color: string }[]> {
  await requireStaff();
  try {
    const rows = await db.all<{ id: number; label: string; color: string }>("SELECT id, label, color FROM lead_tags WHERE is_active = 1 ORDER BY position, label");
    return rows.map((r) => ({ value: String(r.id), label: r.label, color: /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : "#10b981" }));
  } catch (err) {
    console.error("[bulk] tags read failed", err);
    return [];
  }
}

/** Add a tag to, or remove it from, the chosen leads. */
export async function bulkTag(input: { ids: string[]; tagId: string; mode: "add" | "remove" }): Promise<ActionState> {
  const staff = await requireStaff();
  const mode = input?.mode === "remove" ? "remove" : "add";
  const tagId = Number(input?.tagId);
  const tag = Number.isInteger(tagId) && tagId > 0 ? await db.one<{ id: number; label: string; is_active: number }>("SELECT id, label, is_active FROM lead_tags WHERE id = ?", [tagId]) : null;
  if (!tag || (mode === "add" && !Number(tag.is_active))) return { ok: false, error: "Choose a tag." };
  const leads = await scopedLeads(staff, input?.ids);
  if (!leads.length) return nothing;

  let changed = 0;
  for (const c of leads) {
    const res =
      mode === "add"
        ? await db.run("INSERT IGNORE INTO client_tags (client_id, tag_id, created_by) VALUES (?, ?, ?)", [c.id, tag.id, staff.userId])
        : await db.run("DELETE FROM client_tags WHERE client_id = ? AND tag_id = ?", [c.id, tag.id]);
    if (!res.affectedRows) continue;
    changed++;
    await logClientActivity({ clientId: c.id, type: "tag", body: `${mode === "add" ? "Tag added" : "Tag removed"}: ${tag.label}`, actorId: staff.userId });
  }
  return done(
    changed ? `${mode === "add" ? "Tagged" : "Removed the tag from"} ${plural(changed, "lead")}${mode === "add" ? ` “${tag.label}”` : ""}.` : "Nothing to change.",
    changed < leads.length ? [`${plural(leads.length - changed, "lead")} ${mode === "add" ? "already had" : "didn't have"} it.`] : [],
  );
}

/** Move the chosen leads to the bin: anyone, for the leads they can work (their scope). */
export async function bulkTrash(input: { ids: string[] }): Promise<ActionState> {
  const staff = await requireStaff();
  const leads = await scopedLeads(staff, input?.ids);
  if (!leads.length) return nothing;
  const moved = await moveToTrash(
    leads.map((c) => c.id),
    staff.userId,
    "Moved to the bin.",
  );
  revalidatePath("/admin/trash");
  return done(`Moved ${plural(moved.length, "lead")} to the bin. An admin can restore them within 30 days.`);
}
