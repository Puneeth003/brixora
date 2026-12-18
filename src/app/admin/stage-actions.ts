"use server";

import { copyToBin } from "@/lib/bin";

import { revalidatePath } from "next/cache";
import { requireStaff, requireAdminFor } from "@/lib/auth";
import { db, transaction, type Db } from "@/lib/db";
import { changeClientStage, loadClientFor, logClientActivity } from "@/lib/crm";
import { clientDesk, clientDeskExpr, isDesk, type Desk } from "@/lib/desks";
import { logActivity } from "@/lib/activity";
import { stageKeyFrom, SYSTEM_STAGE_KEYS } from "@/lib/lead-stages";
import {
  FIELD_OPTIONS_MAX,
  FIELDS_SHOWN_INPUT,
  fieldKeyFrom,
  fieldsFor,
  formatFieldValue,
  parseCustomFields,
} from "@/lib/lead-fields";
import type { ActionState, Client, CustomFieldType, CustomFieldValue, LeadStageRow, StageKind } from "@/lib/types";

// Settings → Lead stages & fields (admins), and the custom fields card on the client page
// (any staff member who can see the lead). Every action re-checks the session; stage moves
// go through changeClientStage (race-safe, logged on the lead's timeline).

const MAX_OPEN_STAGES = 15;
const MAX_FIELDS = 60;
const HEX = /^#[0-9a-f]{6}$/i;
const FIELD_TYPES: CustomFieldType[] = ["text", "number", "date", "select", "checkbox", "textarea"];

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim() : "");

function done(message: string): ActionState {
  revalidatePath("/admin", "layout");
  return { ok: true, message };
}

/** Time limit in hours from the form ("sla" + "sla_unit" hours | days). Empty = none; undefined = invalid. */
function parseSla(fd: FormData): number | null | undefined {
  const raw = str(fd.get("sla"));
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const hours = Math.round(str(fd.get("sla_unit")) === "days" ? n * 24 : n);
  return hours >= 1 && hours <= 24 * 365 ? hours : undefined;
}

function parseLabel(fd: FormData, max: number) {
  const label = str(fd.get("label")).replace(/\s+/g, " ");
  return label && label.length <= max ? label : null;
}

async function deskStages(desk: Desk, tx: Db = db) {
  return tx.all<LeadStageRow>("SELECT * FROM lead_stages WHERE desk = ? ORDER BY position, id", [desk]);
}

/** Open stages in the given order, then won, then lost: positions 0…n. */
async function renumber(tx: Db, desk: Desk, openIds?: number[]) {
  const rows = await deskStages(desk, tx);
  const kindOrder: Record<StageKind, number> = { open: 0, won: 1, lost: 2 };
  const openOrder = openIds ? new Map(openIds.map((id, i) => [id, i])) : null;
  const sorted = [...rows].sort((a, b) => {
    if (a.kind !== b.kind) return kindOrder[a.kind] - kindOrder[b.kind];
    if (openOrder && a.kind === "open") return (openOrder.get(a.id) ?? 1e6) - (openOrder.get(b.id) ?? 1e6);
    return a.position - b.position || a.id - b.id;
  });
  for (const [i, r] of sorted.entries()) if (r.position !== i) await tx.run("UPDATE lead_stages SET position = ? WHERE id = ?", [i, r.id]);
}

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

export async function addStage(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const staff = await requireAdminFor("lead_setup");
  const desk = str(fd.get("desk"));
  if (!isDesk(desk)) return { ok: false, error: "Choose a desk." };
  const label = parseLabel(fd, 60);
  if (!label) return { ok: false, error: "Give the stage a name (up to 60 characters)." };
  const color = str(fd.get("color"));
  if (!HEX.test(color)) return { ok: false, error: "Pick a colour." };
  const sla = parseSla(fd);
  if (sla === undefined) return { ok: false, error: "Time limit: enter a number of hours or days (up to a year), or leave it empty." };

  const result = await transaction(async (tx) => {
    const rows = await deskStages(desk, tx);
    if (rows.filter((r) => r.kind === "open").length >= MAX_OPEN_STAGES) return `A desk can have up to ${MAX_OPEN_STAGES} open stages.`;
    if (rows.some((r) => r.label.toLowerCase() === label.toLowerCase())) return `This desk already has a stage called “${label}”.`;
    const key = stageKeyFrom(label, [...rows.map((r) => r.stage_key), ...SYSTEM_STAGE_KEYS]);
    const ins = await tx.insert("lead_stages", { desk, stage_key: key, label, color, position: 999, sla_hours: sla, kind: "open", is_system: 0 });
    await renumber(tx, desk);
    return Number(ins.insertId);
  });
  if (typeof result === "string") return { ok: false, error: result };
  await logActivity({ entityType: "settings", entityId: `lead_stage:${result}`, action: "lead_stage_added", actorType: "admin", actorId: staff.userId, diff: { desk, label } });
  return done(`Added “${label}”.`);
}

export async function updateStage(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const staff = await requireAdminFor("lead_setup");
  const id = Number(fd.get("id"));
  const label = parseLabel(fd, 60);
  if (!label) return { ok: false, error: "Give the stage a name (up to 60 characters)." };
  const color = str(fd.get("color"));
  if (!HEX.test(color)) return { ok: false, error: "Pick a colour." };
  const sla = parseSla(fd);
  if (sla === undefined) return { ok: false, error: "Time limit: enter a number of hours or days (up to a year), or leave it empty." };

  const stage = Number.isInteger(id) && id > 0 ? await db.one<LeadStageRow>("SELECT * FROM lead_stages WHERE id = ?", [id]) : null;
  if (!stage) return { ok: false, error: "This stage no longer exists. Reload the page." };
  const clash = await db.one<{ id: number }>("SELECT id FROM lead_stages WHERE desk = ? AND LOWER(label) = LOWER(?) AND id <> ?", [stage.desk, label, id]);
  if (clash) return { ok: false, error: `This desk already has a stage called “${label}”.` };
  // Won and lost leads are closed: no time limit there.
  const slaHours = stage.kind === "open" ? sla : null;
  if (stage.label === label && stage.color.toLowerCase() === color.toLowerCase() && (stage.sla_hours ?? null) === slaHours) return { ok: true, message: "No change." };
  // Key and kind never change; only what people see.
  await db.update("lead_stages", { label, color, sla_hours: slaHours }, "id = ?", [id]);
  await logActivity({
    entityType: "settings",
    entityId: `lead_stage:${id}`,
    action: "lead_stage_updated",
    actorType: "admin",
    actorId: staff.userId,
    diff: { desk: stage.desk, key: stage.stage_key, label: [stage.label, label], color: [stage.color, color], sla_hours: [stage.sla_hours, slaHours] },
  });
  return done("Saved.");
}

/** New order of a desk's open stages (won and lost always come last). */
export async function reorderStages(desk: string, openIds: number[]): Promise<ActionState> {
  await requireAdminFor("lead_setup");
  if (!isDesk(desk) || !Array.isArray(openIds) || !openIds.every((n) => Number.isInteger(n))) return { ok: false, error: "Invalid order." };
  const ok = await transaction(async (tx) => {
    const rows = await tx.all<{ id: number }>("SELECT id FROM lead_stages WHERE desk = ? AND kind = 'open' FOR UPDATE", [desk]);
    const have = new Set(rows.map((r) => r.id));
    if (have.size !== openIds.length || !openIds.every((id) => have.has(id))) return false;
    await renumber(tx, desk, openIds);
    return true;
  });
  if (!ok) return { ok: false, error: "The stages changed meanwhile. Reload the page and try again." };
  return done("Order saved.");
}

/**
 * Deletes an open (non-system) stage. Every lead in it, on its desk, moves to `move_to`
 * (a stage of the same desk) through changeClientStage, so each move is on the lead's
 * timeline and in the stage history.
 */
export async function deleteStage(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const staff = await requireAdminFor("lead_setup");
  const id = Number(fd.get("id"));
  const moveTo = str(fd.get("move_to"));
  const stage = Number.isInteger(id) && id > 0 ? await db.one<LeadStageRow>("SELECT * FROM lead_stages WHERE id = ?", [id]) : null;
  if (!stage) return { ok: false, error: "This stage no longer exists. Reload the page." };
  if (stage.is_system || stage.kind !== "open") return { ok: false, error: "New, Won and Lost can be renamed but not deleted." };
  const target = await db.one<LeadStageRow>("SELECT * FROM lead_stages WHERE desk = ? AND stage_key = ?", [stage.desk, moveTo]);
  if (!target || target.id === stage.id) return { ok: false, error: "Choose the stage its leads should move to." };
  // Won leads get their deal recorded one by one (the Won pop-up), so not in bulk here.
  if (target.kind === "won") return { ok: false, error: "Move them to an open stage or Lost. Mark won leads one at a time so each deal is recorded." };

  const note = `The stage “${stage.label}” was removed.`;
  const moved = await transaction(async (tx) => {
    // Every lead of this desk in the stage, Trash included, so no lead is left on a key that no longer exists.
    const leads = await tx.all<Pick<Client, "id" | "status" | "desk" | "type" | "listing_type">>(
      `SELECT c.id, c.status, c.desk, c.type, c.listing_type FROM clients c WHERE c.status = ? AND ${clientDeskExpr("c")} = ? FOR UPDATE`,
      [stage.stage_key, stage.desk],
    );
    let n = 0;
    for (const c of leads) {
      const ok = await changeClientStage(c, target.stage_key, { actorId: staff.userId, lostReason: target.kind === "lost" ? note : null, note: target.kind === "lost" ? null : note }, tx);
      if (ok) n++;
    }
    await tx.run("DELETE FROM lead_stages WHERE id = ?", [stage.id]);
    await renumber(tx, stage.desk);
    return n;
  });
  await logActivity({
    entityType: "settings",
    entityId: `lead_stage:${stage.id}`,
    action: "lead_stage_deleted",
    actorType: "admin",
    actorId: staff.userId,
    diff: { desk: stage.desk, key: stage.stage_key, label: stage.label, moved_to: target.stage_key, leads_moved: moved },
  });
  return done(moved ? `Deleted “${stage.label}”. ${moved} lead${moved === 1 ? "" : "s"} moved to ${target.label}.` : `Deleted “${stage.label}”.`);
}

// ---------------------------------------------------------------------------
// Custom fields (definitions)
// ---------------------------------------------------------------------------

function parseOptions(raw: string) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const o = line.trim().replace(/\s+/g, " ").slice(0, 80);
    if (o && !seen.has(o.toLowerCase())) {
      seen.add(o.toLowerCase());
      out.push(o);
    }
  }
  return out;
}

/** Adds (no id) or edits a field. The key is made once from the first label; the type is fixed after creation. */
export async function saveField(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const staff = await requireAdminFor("lead_setup");
  const id = Number(fd.get("id") || 0);
  const label = parseLabel(fd, 120);
  if (!label) return { ok: false, error: "Give the field a name (up to 120 characters)." };
  const deskRaw = str(fd.get("desk"));
  const desk: Desk | null = isDesk(deskRaw) ? deskRaw : null;
  if (deskRaw && !desk) return { ok: false, error: "Choose a desk." };
  const isRequired = fd.get("is_required") === "1";
  const showInList = fd.get("show_in_list") === "1";
  const isActive = fd.get("is_active") !== "0";

  if (id) {
    const before = await db.one<{ id: number; field_type: CustomFieldType; label: string; desk: Desk | null }>(
      "SELECT id, field_type, label, desk FROM lead_custom_fields WHERE id = ?",
      [id],
    );
    if (!before) return { ok: false, error: "This field no longer exists. Reload the page." };
    const options = before.field_type === "select" ? parseOptions(str(fd.get("options"))) : null;
    if (options && (options.length < 1 || options.length > FIELD_OPTIONS_MAX)) return { ok: false, error: `Add 1 to ${FIELD_OPTIONS_MAX} options, one per line.` };
    const clash = await db.one<{ id: number }>(
      "SELECT id FROM lead_custom_fields WHERE LOWER(label) = LOWER(?) AND id <> ? AND (desk IS NULL OR ? IS NULL OR desk = ?)",
      [label, id, desk, desk],
    );
    if (clash) return { ok: false, error: `There is already a field called “${label}” on this desk.` };
    await db.update(
      "lead_custom_fields",
      { label, desk, options_json: options, is_required: isRequired ? 1 : 0, show_in_list: showInList ? 1 : 0, is_active: isActive ? 1 : 0 },
      "id = ?",
      [id],
    );
    await logActivity({ entityType: "settings", entityId: `lead_field:${id}`, action: "lead_field_updated", actorType: "admin", actorId: staff.userId, diff: { label: [before.label, label], desk: [before.desk, desk] } });
    return done("Saved.");
  }

  const type = str(fd.get("field_type")) as CustomFieldType;
  if (!FIELD_TYPES.includes(type)) return { ok: false, error: "Choose a field type." };
  const options = type === "select" ? parseOptions(str(fd.get("options"))) : null;
  if (options && (options.length < 1 || options.length > FIELD_OPTIONS_MAX)) return { ok: false, error: `Add 1 to ${FIELD_OPTIONS_MAX} options, one per line.` };
  const result = await transaction(async (tx) => {
    const rows = await tx.all<{ field_key: string; label: string; desk: Desk | null }>("SELECT field_key, label, desk FROM lead_custom_fields FOR UPDATE");
    if (rows.length >= MAX_FIELDS) return `You can have up to ${MAX_FIELDS} fields.`;
    if (rows.some((r) => r.label.toLowerCase() === label.toLowerCase() && (r.desk === null || desk === null || r.desk === desk))) {
      return `There is already a field called “${label}” on this desk.`;
    }
    const key = fieldKeyFrom(label, rows.map((r) => r.field_key));
    const pos = await tx.count("SELECT COALESCE(MAX(position), -1) + 1 FROM lead_custom_fields");
    const ins = await tx.insert("lead_custom_fields", {
      desk,
      field_key: key,
      label,
      field_type: type,
      options_json: options,
      is_required: isRequired ? 1 : 0,
      show_in_list: showInList ? 1 : 0,
      position: pos,
      is_active: 1,
    });
    return Number(ins.insertId);
  });
  if (typeof result === "string") return { ok: false, error: result };
  await logActivity({ entityType: "settings", entityId: `lead_field:${result}`, action: "lead_field_added", actorType: "admin", actorId: staff.userId, diff: { label, desk, type } });
  return done(`Added “${label}”.`);
}

/** Shows or hides a field without touching its values. */
export async function setFieldActive(id: number, active: boolean): Promise<ActionState> {
  const staff = await requireAdminFor("lead_setup");
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Invalid field." };
  const changed = await db.update("lead_custom_fields", { is_active: active ? 1 : 0 }, "id = ?", [id]);
  if (!changed) return { ok: false, error: "This field no longer exists. Reload the page." };
  await logActivity({ entityType: "settings", entityId: `lead_field:${id}`, action: active ? "lead_field_shown" : "lead_field_hidden", actorType: "admin", actorId: staff.userId });
  return done(active ? "Field shown again." : "Field hidden. Its values are kept.");
}

export async function reorderFields(ids: number[]): Promise<ActionState> {
  await requireAdminFor("lead_setup");
  if (!Array.isArray(ids) || !ids.every((n) => Number.isInteger(n))) return { ok: false, error: "Invalid order." };
  const ok = await transaction(async (tx) => {
    const rows = await tx.all<{ id: number }>("SELECT id FROM lead_custom_fields FOR UPDATE");
    const have = new Set(rows.map((r) => r.id));
    if (have.size !== ids.length || !ids.every((id) => have.has(id))) return false;
    for (const [i, id] of ids.entries()) await tx.run("UPDATE lead_custom_fields SET position = ? WHERE id = ?", [i, id]);
    return true;
  });
  if (!ok) return { ok: false, error: "The fields changed meanwhile. Reload the page and try again." };
  return done("Order saved.");
}

/**
 * Moves a field to the bin. Its values stay on the leads (hidden) so restoring brings them
 * back; they are removed when the field is deleted for good (bin.ts purgeItem). The field's
 * key is [a-z0-9_], safe in a JSON path.
 */
export async function deleteField(id: number): Promise<ActionState> {
  const staff = await requireAdminFor("lead_setup");
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Invalid field." };
  const field = await db.one<{ id: number; field_key: string; label: string }>("SELECT id, field_key, label FROM lead_custom_fields WHERE id = ?", [id]);
  if (!field) return { ok: false, error: "This field no longer exists. Reload the page." };
  if (!/^[a-z][a-z0-9_]*$/.test(field.field_key)) return { ok: false, error: "This field can't be deleted. Hide it instead." };
  await copyToBin({
    kind: "field",
    entityId: String(id),
    label: field.label,
    detail: field.field_key,
    actorId: staff.userId,
    tables: [{ table: "lead_custom_fields", where: "id = ?", values: [id] }],
  });
  await logActivity({ entityType: "settings", entityId: `lead_field:${id}`, action: "lead_field_binned", actorType: "admin", actorId: staff.userId, diff: { key: field.field_key, label: field.label } });
  return done(`“${field.label}” moved to the bin.`);
}

// ---------------------------------------------------------------------------
// Custom field values (client page card)
// ---------------------------------------------------------------------------

/**
 * Saves the custom fields card on the client page. Reads the stored values under a row
 * lock so two people editing different fields don't overwrite each other, and logs what
 * changed on the lead's timeline.
 */
export async function saveClientCustomFields(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, str(fd.get("client_id")));
  if (!client) return { ok: false, error: "Client not found." };
  if (!fd.has(FIELDS_SHOWN_INPUT)) return { ok: false, error: "Nothing to save." };
  const desk = clientDesk(client);
  const fields = await fieldsFor(desk);

  const result = await transaction(async (tx) => {
    const row = await tx.one<{ custom_json: Record<string, CustomFieldValue> | null }>("SELECT custom_json FROM clients WHERE id = ? FOR UPDATE", [client.id]);
    const before = row?.custom_json && typeof row.custom_json === "object" ? row.custom_json : {};
    const parsed = await parseCustomFields(fd, desk, before);
    if (!parsed.ok) return parsed;
    if (!parsed.values) return { ok: true as const, changes: [] as string[] };
    const after = parsed.values;
    const changes: string[] = [];
    for (const f of fields) {
      const a = formatFieldValue(f, before[f.field_key]);
      const b = formatFieldValue(f, after[f.field_key]);
      if (a !== b) changes.push(`${f.label}: ${a || "—"} → ${b || "—"}`);
    }
    if (!changes.length) return { ok: true as const, changes };
    await tx.update("clients", { custom_json: after }, "id = ?", [client.id]);
    await logClientActivity({ clientId: client.id, type: "field", body: changes.join("\n").slice(0, 4000), actorId: staff.userId }, tx);
    return { ok: true as const, changes };
  });
  if (!result.ok) return result;
  if (!result.changes.length) return { ok: true, message: "No change." };
  revalidatePath(`/admin/clients/${client.id}`);
  return { ok: true, message: "Saved." };
}
