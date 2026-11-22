"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db, transaction, uuid, type Db } from "@/lib/db";
import { logClientActivity } from "@/lib/crm";
import { logActivity } from "@/lib/activity";
import { CLIENT_STATUSES, label } from "@/lib/crm-constants";
import { feeStatusSql, isUuid } from "@/lib/deals";
import { isDesk } from "@/lib/desks";
import { formatNumber } from "@/lib/format";
import { notify } from "@/lib/whatsapp";
import type { ActionState, ClientStatus, Deal, ListingType } from "@/lib/types";

// Deals & commission actions. Admin only: every action re-checks the session itself, and
// status changes are conditional UPDATEs so a double click or a second admin can't apply
// one twice.

const text = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim() : "");
const opt = (v: FormDataEntryValue | null) => text(v) || null;

/** Whole rupees from "45,00,000" / "₹ 25000"; null when empty, NaN when not a number. */
function rupees(v: FormDataEntryValue | null) {
  const s = text(v).replace(/[,\s₹]/g, "");
  if (!s) return null;
  return /^\d{1,13}(\.\d+)?$/.test(s) ? Math.round(Number(s)) : NaN;
}

/** A percentage 0–100 with up to two decimals; null when empty, NaN when invalid. */
function percent(v: FormDataEntryValue | null) {
  const s = text(v).replace(/[%\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return /^\d{1,3}(\.\d{1,2})?$/.test(s) && n >= 0 && n <= 100 ? n : NaN;
}

const rs = (n: number) => `₹${formatNumber(n)}`;

function revalidateDeal(id?: string, clientId?: string | null) {
  revalidatePath("/admin/deals");
  if (id) revalidatePath(`/admin/deals/${id}`);
  if (clientId) revalidatePath(`/admin/clients/${clientId}`);
  revalidatePath("/admin/reports");
}

type DealFields = Pick<
  Deal,
  "client_id" | "property_id" | "desk" | "deal_type" | "title" | "deal_value" | "fee_pct" | "fee_amount" | "agent_id" | "agent_share_pct" | "partner_id" | "partner_share_pct" | "notes"
>;

/**
 * Reads and checks the deal form. Linked client, listing, agent and partner must exist. A newly
 * chosen agent or partner must be active; the one already on the deal (`current`) may be kept.
 */
async function readDealForm(formData: FormData, current?: { agent_id: string | null; partner_id: string | null }): Promise<{ ok: true; fields: DealFields } | { ok: false; error: string }> {
  const title = text(formData.get("title"));
  if (title.length < 3 || title.length > 160) return { ok: false, error: "Give the deal a short title (3 to 160 characters)." };
  const desk = text(formData.get("desk"));
  if (!isDesk(desk)) return { ok: false, error: "Choose the desk this deal belongs to." };
  const dealType = text(formData.get("deal_type"));
  if (dealType !== "sale" && dealType !== "rent") return { ok: false, error: "Choose whether this is a sale or a rental." };

  const dealValue = rupees(formData.get("deal_value"));
  if (dealValue === null || Number.isNaN(dealValue)) return { ok: false, error: dealType === "rent" ? "Enter the monthly rent in rupees." : "Enter the sale price in rupees." };
  const feePct = percent(formData.get("fee_pct"));
  if (Number.isNaN(feePct)) return { ok: false, error: "The fee percentage must be between 0 and 100." };
  let feeAmount = rupees(formData.get("fee_amount"));
  if (Number.isNaN(feeAmount)) return { ok: false, error: "Enter the brokerage fee in rupees." };
  // No amount typed: work it out from the percentage.
  if (feeAmount === null) feeAmount = feePct !== null ? Math.round((dealValue * feePct) / 100) : 0;

  const agentShare = percent(formData.get("agent_share_pct"));
  const partnerShare = percent(formData.get("partner_share_pct"));
  if (Number.isNaN(agentShare) || Number.isNaN(partnerShare)) return { ok: false, error: "Shares must be percentages between 0 and 100." };
  if ((agentShare ?? 0) + (partnerShare ?? 0) > 100) return { ok: false, error: "The agent's and partner's shares together can't be more than 100% of the fee." };

  const notes = opt(formData.get("notes"));
  if (notes && notes.length > 4000) return { ok: false, error: "Notes can be up to 4000 characters." };

  const clientId = opt(formData.get("client_id"));
  const propertyId = opt(formData.get("property_id"));
  const agentId = opt(formData.get("agent_id"));
  const partnerId = opt(formData.get("partner_id"));
  for (const v of [clientId, propertyId, agentId, partnerId]) if (v && !isUuid(v)) return { ok: false, error: "Something in the form is out of date. Reload and try again." };

  const [client, property, agent, partner] = await Promise.all([
    clientId ? db.one<{ id: string }>("SELECT id FROM clients WHERE id = ?", [clientId]) : null,
    propertyId ? db.one<{ id: string }>("SELECT id FROM properties WHERE id = ?", [propertyId]) : null,
    agentId
      ? db.one<{ id: string }>("SELECT id FROM users WHERE id = ? AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type <> 'broker') AND (is_active = 1 OR id = ?)", [
          agentId,
          current?.agent_id ?? "",
        ])
      : null,
    partnerId
      ? db.one<{ id: string }>("SELECT id FROM users WHERE id = ? AND role = 'agent' AND agent_type = 'broker' AND (is_active = 1 OR id = ?)", [partnerId, current?.partner_id ?? ""])
      : null,
  ]);
  if (clientId && !client) return { ok: false, error: "That client no longer exists." };
  if (propertyId && !property) return { ok: false, error: "That listing no longer exists." };
  if (agentId && !agent) return { ok: false, error: "Choose an active agent." };
  if (partnerId && !partner) return { ok: false, error: "Choose an active channel partner." };
  if (partnerShare && !partnerId) return { ok: false, error: "Choose the channel partner, or clear the partner's share." };

  return {
    ok: true,
    fields: {
      client_id: clientId,
      property_id: propertyId,
      desk,
      deal_type: dealType as ListingType,
      title,
      deal_value: dealValue,
      fee_pct: feePct,
      fee_amount: feeAmount,
      agent_id: agentId,
      agent_share_pct: agentId ? agentShare : null,
      partner_id: partnerId,
      partner_share_pct: partnerId ? partnerShare : null,
      notes,
    },
  };
}

/** Creates a deal (redirects to it) or saves changes to one (form field `id`). */
export async function saveDeal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const id = opt(formData.get("id"));
  if (id && !isUuid(id)) return { ok: false, error: "Deal not found." };
  const before = id
    ? await db.one<Pick<Deal, "id" | "client_id" | "status" | "agent_id" | "partner_id" | "fee_received">>(
        "SELECT id, client_id, status, agent_id, partner_id, fee_received FROM deals WHERE id = ?",
        [id],
      )
    : null;
  if (id && !before) return { ok: false, error: "Deal not found." };
  const read = await readDealForm(formData, before ?? undefined);
  if (!read.ok) return read;
  const f = read.fields;

  if (!before) {
    const newId = uuid();
    const created = await transaction(async (tx) => {
      if (f.client_id && (await clientHasOpenDeal(tx, f.client_id))) return false;
      await tx.insert("deals", { id: newId, ...f, created_by: admin.userId });
      if (f.client_id) await logClientActivity({ clientId: f.client_id, type: "deal", body: `Deal started: ${f.title}`, propertyId: f.property_id, actorId: admin.userId }, tx);
      return true;
    });
    if (!created) return { ok: false, error: "This client already has a deal in progress. Open it from the client's page instead." };
    revalidateDeal(newId, f.client_id);
    redirect(`/admin/deals/${newId}?saved=1`);
  }

  if (f.fee_amount < before.fee_received) {
    return { ok: false, error: `${rs(before.fee_received)} has already been received, more than this fee. Correct the total received first.` };
  }
  const keys = Object.keys(f) as (keyof DealFields)[];
  const saved = await transaction(async (tx): Promise<string | null> => {
    if (f.client_id && f.client_id !== before.client_id && before.status === "in_progress" && (await clientHasOpenDeal(tx, f.client_id, before.id))) {
      return "That client already has another deal in progress.";
    }
    // fee_status follows the (new) fee amount in the same statement: MySQL applies SET left to right.
    // Guarded on fee_received so a payment recorded meanwhile can't end up above the fee.
    const res = await tx.run(`UPDATE deals SET ${keys.map((k) => `\`${k}\` = ?`).join(", ")}, fee_status = ${feeStatusSql()} WHERE id = ? AND fee_received <= ?`, [
      ...keys.map((k) => f[k]),
      before.id,
      f.fee_amount,
    ]);
    return res.affectedRows ? null : "The fee received was just changed. Reload and try again.";
  });
  if (saved) return { ok: false, error: saved };
  revalidateDeal(before.id, f.client_id);
  if (before.client_id && before.client_id !== f.client_id) revalidatePath(`/admin/clients/${before.client_id}`);
  return { ok: true, message: "Deal saved." };
}

/**
 * True when the client already has a deal in progress (other than `exceptId`). Locks the
 * client row first, so two saves or reopens for one client run one after the other.
 */
async function clientHasOpenDeal(tx: Db, clientId: string, exceptId?: string) {
  await tx.one("SELECT id FROM clients WHERE id = ? FOR UPDATE", [clientId]);
  const open = await tx.one<{ id: string }>("SELECT id FROM deals WHERE client_id = ? AND status = 'in_progress' AND id <> ? LIMIT 1", [clientId, exceptId ?? ""]);
  return !!open;
}

/** India calendar day "YYYY-MM-DD" → that day's noon in India (UTC Date), so it lands on the right day. */
function closingDate(v: FormDataEntryValue | null) {
  const s = text(v);
  if (!s) return new Date();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return null;
  // Today (or earlier): use now for today so the time is real.
  const todayIst = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  if (s > todayIst) return null;
  return s === todayIst ? new Date() : d;
}

/**
 * Closes a deal in progress. The client becomes Won; for a sale the listing is marked sold
 * (only from live or awaiting-sold). A rental leaves the listing as it is.
 */
export async function closeDeal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const id = text(formData.get("id"));
  if (!isUuid(id)) return { ok: false, error: "Deal not found." };
  const closedAt = closingDate(formData.get("closed_on"));
  if (!closedAt) return { ok: false, error: "Choose a closing date that isn't in the future." };

  type Sold = { id: string; reference_no: string; owner_id: string; from: string } | null;
  const result = await transaction(async (tx: Db): Promise<{ error: string } | { deal: Deal; sold: Sold }> => {
    const deal = await tx.one<Deal>("SELECT * FROM deals WHERE id = ? FOR UPDATE", [id]);
    if (!deal) return { error: "Deal not found." };
    if (deal.status !== "in_progress") return { error: deal.status === "closed" ? "This deal is already closed." : "A cancelled deal can't be closed. Reopen it first." };
    if (!(await tx.update("deals", { status: "closed", closed_at: closedAt }, "id = ? AND status = 'in_progress'", [id]))) return { error: "This deal was just changed. Reload and try again." };

    if (deal.client_id) {
      const client = await tx.one<{ status: ClientStatus }>("SELECT status FROM clients WHERE id = ? FOR UPDATE", [deal.client_id]);
      if (client && client.status !== "won") {
        const changed = await tx.update("clients", { status: "won", lost_reason: null, next_follow_up: null }, "id = ? AND status = ?", [deal.client_id, client.status]);
        if (changed) {
          await logClientActivity({ clientId: deal.client_id, type: "status", body: `${label(CLIENT_STATUSES, client.status)} → ${label(CLIENT_STATUSES, "won")}`, actorId: admin.userId }, tx);
        }
      }
      const fee = deal.fee_amount ? ` · fee ${rs(deal.fee_amount)}` : "";
      await logClientActivity(
        { clientId: deal.client_id, type: "deal", body: `Deal closed: ${deal.title} · ${rs(deal.deal_value)}${deal.deal_type === "rent" ? "/month" : ""}${fee}`, propertyId: deal.property_id, actorId: admin.userId },
        tx,
      );
    }

    let sold: Sold = null;
    if (deal.deal_type === "sale" && deal.property_id) {
      const p = await tx.one<{ id: string; status: string; reference_no: string; owner_id: string; listing_type: ListingType }>(
        "SELECT id, status, reference_no, owner_id, listing_type FROM properties WHERE id = ? FOR UPDATE",
        [deal.property_id],
      );
      // Only a sale listing is marked sold; a rental listing is left as it is.
      if (p && p.listing_type === "sale" && (p.status === "approved" || p.status === "sold_pending")) {
        const done = await tx.update("properties", { status: "sold", sold_at: closedAt, featured: false }, "id = ? AND status IN ('approved', 'sold_pending')", [p.id]);
        if (done) sold = { id: p.id, reference_no: p.reference_no, owner_id: p.owner_id, from: p.status };
      }
    }
    return { deal, sold };
  });
  if ("error" in result) return { ok: false, error: result.error };

  const { deal, sold } = result;
  if (sold) {
    await logActivity({ entityType: "property", entityId: sold.id, action: "sold", actorType: "admin", actorId: admin.userId, diff: { status: { from: sold.from, to: "sold" }, deal_id: deal.id } });
    // Same follow-ups as marking a listing sold by hand: open visits and a pending "sold" request are settled.
    await db.update("site_verifications", { status: "cancelled" }, "property_id = ? AND status = 'scheduled'", [sold.id]);
    await db.update("change_requests", { status: "approved", reviewed_at: new Date() }, "property_id = ? AND type = 'sold' AND status = 'pending'", [sold.id]);
    updateTag("listings");
    updateTag(`property:${sold.reference_no}`);
    const owner = await db.one<{ phone: string | null }>("SELECT phone FROM users WHERE id = ?", [sold.owner_id]);
    await notify(owner?.phone, "sold_confirmed", [sold.reference_no]);
    revalidatePath(`/admin/properties/${sold.id}`);
  }
  revalidateDeal(id, deal.client_id);
  const notes = [deal.client_id ? "client marked Won" : null, sold ? "listing marked sold" : null].filter(Boolean);
  return { ok: true, message: `Deal closed${notes.length ? `: ${notes.join(", ")}` : ""}.` };
}

/** Cancels a deal in progress. The client and listing are left as they are. */
export async function cancelDeal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const id = text(formData.get("id"));
  if (!isUuid(id)) return { ok: false, error: "Deal not found." };
  const deal = await db.one<Pick<Deal, "id" | "client_id" | "title" | "property_id">>("SELECT id, client_id, title, property_id FROM deals WHERE id = ?", [id]);
  if (!deal) return { ok: false, error: "Deal not found." };
  if (!(await db.update("deals", { status: "cancelled" }, "id = ? AND status = 'in_progress'", [id]))) return { ok: false, error: "Only a deal in progress can be cancelled." };
  if (deal.client_id) await logClientActivity({ clientId: deal.client_id, type: "deal", body: `Deal cancelled: ${deal.title}`, propertyId: deal.property_id, actorId: admin.userId });
  revalidateDeal(id, deal.client_id);
  return { ok: true, message: "Deal cancelled." };
}

/** Puts a cancelled deal back in progress (not when the client already has another one open). */
export async function reopenDeal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const id = text(formData.get("id"));
  if (!isUuid(id)) return { ok: false, error: "Deal not found." };
  const deal = await db.one<Pick<Deal, "id" | "client_id" | "title" | "property_id">>("SELECT id, client_id, title, property_id FROM deals WHERE id = ?", [id]);
  if (!deal) return { ok: false, error: "Deal not found." };
  const error = await transaction(async (tx): Promise<string | null> => {
    if (deal.client_id && (await clientHasOpenDeal(tx, deal.client_id, id))) return "This client already has another deal in progress.";
    if (!(await tx.update("deals", { status: "in_progress" }, "id = ? AND status = 'cancelled'", [id]))) return "Only a cancelled deal can be reopened.";
    return null;
  });
  if (error) return { ok: false, error };
  if (deal.client_id) await logClientActivity({ clientId: deal.client_id, type: "deal", body: `Deal reopened: ${deal.title}`, propertyId: deal.property_id, actorId: admin.userId });
  revalidateDeal(id, deal.client_id);
  return { ok: true, message: "Deal reopened." };
}

/** Records brokerage fee received: adds a payment, or corrects the total received so far. */
export async function recordFeeReceived(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  const id = text(formData.get("id"));
  if (!isUuid(id)) return { ok: false, error: "Deal not found." };
  const mode = text(formData.get("mode")) === "set" ? "set" : "add";
  const amount = rupees(formData.get("amount"));
  if (amount === null || Number.isNaN(amount) || (mode === "add" && amount <= 0)) return { ok: false, error: mode === "add" ? "Enter the amount received." : "Enter the total received so far." };

  const deal = await db.one<Pick<Deal, "fee_amount" | "fee_received" | "status" | "client_id">>("SELECT fee_amount, fee_received, status, client_id FROM deals WHERE id = ?", [id]);
  if (!deal) return { ok: false, error: "Deal not found." };
  if (deal.status === "cancelled") return { ok: false, error: "This deal is cancelled. Reopen it to record a fee." };
  const next = mode === "add" ? deal.fee_received + amount : amount;
  if (next > deal.fee_amount) return { ok: false, error: `That makes ${rs(next)}, more than the fee of ${rs(deal.fee_amount)}. Change the fee first if it went up.` };

  // Guarded on what was read, so two people recording at once can't both add on the same base.
  const res = await db.run(`UPDATE deals SET fee_received = ?, fee_status = ${feeStatusSql()} WHERE id = ? AND fee_received = ? AND status <> 'cancelled'`, [next, id, deal.fee_received]);
  if (!res.affectedRows) return { ok: false, error: "The fee was just changed by someone else. Reload and try again." };
  revalidateDeal(id, deal.client_id);
  return { ok: true, message: next >= deal.fee_amount ? "Fee fully received." : `Recorded. ${rs(deal.fee_amount - next)} still to come.` };
}

/** Marks the channel partner's commission paid (or not yet paid). Closed deals with a partner only. */
export async function setPartnerPaid(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  const id = text(formData.get("id"));
  if (!isUuid(id)) return { ok: false, error: "Deal not found." };
  const paid = text(formData.get("paid")) === "1";
  const changed = await db.update(
    "deals",
    { partner_paid: paid, partner_paid_at: paid ? new Date() : null },
    "id = ? AND partner_id IS NOT NULL AND status = 'closed' AND partner_paid = ?",
    [id, !paid],
  );
  if (!changed) return { ok: false, error: "Only a closed deal with a partner can be marked paid, and it may have just changed. Reload and try again." };
  revalidateDeal(id);
  return { ok: true, message: paid ? "Partner marked paid." : "Partner marked not paid." };
}
