"use server";

import { revalidatePath } from "next/cache";
import { requireStaff, type Staff } from "@/lib/auth";
import { db, uuid } from "@/lib/db";
import { advanceStage, clientScope, loadClientFor, logClientActivity } from "@/lib/crm";
import { parseIstInput } from "@/lib/time";
import { VISIT_OUTCOMES } from "@/lib/lead-visit-constants";
import type { ActionState } from "@/lib/types";

// Buyer / tenant site visits. Staff see the visits of clients they may see (clientScope);
// every change re-checks that and only applies if the visit is still in the expected state.

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

type VisitRow = { id: string; client_id: string; property_id: string | null; status: string; reference_no: string | null };

async function visitFor(staff: Staff, id: string) {
  if (!isUuid(id)) return null;
  const scope = clientScope(staff);
  return db.one<VisitRow>(
    `SELECT v.id, v.client_id, v.property_id, v.status, p.reference_no
       FROM lead_visits v JOIN clients c ON c.id = v.client_id LEFT JOIN properties p ON p.id = v.property_id
      WHERE v.id = ? AND ${scope.sql}`,
    [id, ...scope.values],
  );
}

function refresh(clientId: string) {
  revalidatePath("/admin/visits");
  revalidatePath(`/admin/clients/${clientId}`);
  revalidatePath("/admin", "layout");
}

const whenText = (d: Date) =>
  d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Staff book a visit for a lead: a live listing (by reference) and a time. */
export async function bookVisit(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, String(formData.get("client_id") ?? ""));
  if (!client) return { ok: false, error: "Client not found." };
  const ref = String(formData.get("property_ref") ?? "").trim().toUpperCase();
  const when = parseIstInput(formData.get("scheduled_at"));
  if (!ref) return { ok: false, error: "Enter the listing's reference number, e.g. BRX-2026-0012." };
  if (!when) return { ok: false, error: "Choose the date and time of the visit." };
  if (when.getTime() < Date.now() - 60 * 60_000) return { ok: false, error: "Choose a time that hasn't passed yet." };
  const property = await db.one<{ id: string; reference_no: string }>("SELECT id, reference_no FROM properties WHERE reference_no = ? AND status = 'approved'", [ref]);
  if (!property) return { ok: false, error: `No live listing ${ref}. Check the reference number.` };

  await db.insert("lead_visits", {
    id: uuid(),
    client_id: client.id,
    property_id: property.id,
    scheduled_at: when,
    status: "confirmed",
    assigned_to: client.assigned_to ?? staff.userId,
    created_by: staff.userId,
  });
  await logClientActivity({ clientId: client.id, type: "site_visit", body: `Visit booked for ${whenText(when)} at ${property.reference_no}.`, propertyId: property.id, actorId: staff.userId });
  refresh(client.id);
  return { ok: true, message: `Visit booked for ${whenText(when)}.` };
}

/** Confirm a requested visit, optionally at another time. */
export async function confirmVisit(id: string, formData: FormData) {
  const staff = await requireStaff();
  const v = await visitFor(staff, id);
  if (!v) return;
  const when = parseIstInput(formData.get("scheduled_at"));
  const changed = await db.update(
    "lead_visits",
    { status: "confirmed", ...(when ? { scheduled_at: when } : {}), assigned_to: staff.role === "admin" ? undefined : staff.userId },
    "id = ? AND status IN ('requested', 'confirmed')",
    [v.id],
  );
  if (!changed) return;
  const row = await db.one<{ scheduled_at: string }>("SELECT scheduled_at FROM lead_visits WHERE id = ?", [v.id]);
  await logClientActivity({
    clientId: v.client_id,
    type: "site_visit",
    body: `Visit confirmed for ${row ? whenText(new Date(row.scheduled_at)) : "the requested time"}${v.reference_no ? ` at ${v.reference_no}` : ""}.`,
    propertyId: v.property_id,
    actorId: staff.userId,
  });
  refresh(v.client_id);
}

/** The visit happened: record how it went. Moves an early-stage client to "Site visit". */
export async function completeVisit(id: string, formData: FormData) {
  const staff = await requireStaff();
  const v = await visitFor(staff, id);
  if (!v) return;
  const outcome = String(formData.get("outcome") ?? "");
  if (!VISIT_OUTCOMES.some((o) => o.value === outcome)) return;
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 2000) || null;
  if (!(await db.update("lead_visits", { status: "done", outcome, notes }, "id = ? AND status IN ('requested', 'confirmed')", [v.id]))) return;
  await db.update("clients", { last_contact_at: new Date() }, "id = ?", [v.client_id]);
  // Race-safe, only if the desk has the stage, logs "From → To" and who moved it.
  await advanceStage(v.client_id, ["new", "contacted"], "site_visit", staff.userId);
  const label = VISIT_OUTCOMES.find((o) => o.value === outcome)!.label;
  await logClientActivity({
    clientId: v.client_id,
    type: "site_visit",
    body: `Visited${v.reference_no ? ` ${v.reference_no}` : ""}: ${label}.${notes ? ` ${notes}` : ""}`,
    propertyId: v.property_id,
    actorId: staff.userId,
  });
  refresh(v.client_id);
}

export async function markNoShow(id: string) {
  const staff = await requireStaff();
  const v = await visitFor(staff, id);
  if (!v) return;
  if (!(await db.update("lead_visits", { status: "no_show" }, "id = ? AND status = 'confirmed'", [v.id]))) return;
  await logClientActivity({ clientId: v.client_id, type: "site_visit", body: `Didn't turn up for the visit${v.reference_no ? ` at ${v.reference_no}` : ""}.`, propertyId: v.property_id, actorId: staff.userId });
  refresh(v.client_id);
}

export async function cancelVisit(id: string) {
  const staff = await requireStaff();
  const v = await visitFor(staff, id);
  if (!v) return;
  if (!(await db.update("lead_visits", { status: "cancelled" }, "id = ? AND status IN ('requested', 'confirmed')", [v.id]))) return;
  await logClientActivity({ clientId: v.client_id, type: "site_visit", body: `Visit cancelled${v.reference_no ? ` (${v.reference_no})` : ""}.`, propertyId: v.property_id, actorId: staff.userId });
  refresh(v.client_id);
}
