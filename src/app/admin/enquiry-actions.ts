"use server";

import { notifyLeadAssigned } from "@/lib/push-events";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminFor } from "@/lib/auth";
import { db } from "@/lib/db";
import { advanceStage, changeClientStage, logClientActivity, recordEnquiryInCrm } from "@/lib/crm";
import type { Client } from "@/lib/types";

// Quick actions on a lead opened from Leads → Enquiries (admin, like the Enquiries list).
// Fuller editing stays on the client page.

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

function refresh(enquiryId: string, clientId?: string | null) {
  revalidatePath(`/admin/enquiries/${enquiryId}`);
  revalidatePath("/admin/enquiries");
  if (clientId) revalidatePath(`/admin/clients/${clientId}`);
  revalidatePath("/admin", "layout");
}

async function leadOf(enquiryId: string) {
  if (!isUuid(enquiryId)) return null;
  return db.one<{ id: string; client_id: string | null; status: string | null }>(
    "SELECT e.id, e.client_id, c.status FROM enquiries e LEFT JOIN clients c ON c.id = e.client_id WHERE e.id = ?",
    [enquiryId],
  );
}

/** An older enquiry that never reached the CRM: create (or link) its lead now. */
export async function createLeadFromEnquiry(enquiryId: string) {
  await requireAdminFor("enquiries");
  if (!isUuid(enquiryId)) return;
  const e = await db.one<{ id: string; name: string; phone: string; message: string | null; property_id: string | null; listing_type: "sale" | "rent" | null; client_id: string | null }>(
    "SELECT e.id, e.name, e.phone, e.message, e.property_id, p.listing_type, e.client_id FROM enquiries e LEFT JOIN properties p ON p.id = e.property_id WHERE e.id = ?",
    [enquiryId],
  );
  if (!e || e.client_id) return;
  await recordEnquiryInCrm({
    enquiryId: e.id,
    name: e.name,
    phone: e.phone,
    message: e.message,
    propertyId: e.property_id as string,
    listingType: e.listing_type ?? "sale",
  });
  refresh(e.id);
}

/** Called them: a new lead becomes Contacted. */
export async function markContacted(enquiryId: string) {
  const admin = await requireAdminFor("enquiries");
  const lead = await leadOf(enquiryId);
  if (!lead?.client_id) return;
  // Only when the lead's desk still has a "contacted" stage (stages are custom per desk).
  if (await advanceStage(lead.client_id, ["new"], "contacted", admin.userId)) {
    await db.update("clients", { last_contact_at: new Date() }, "id = ?", [lead.client_id]);
  }
  refresh(enquiryId, lead.client_id);
}

/** Not interested any more: closes the lead as Lost with the reason. */
export async function markNotInterested(enquiryId: string, formData: FormData) {
  const admin = await requireAdminFor("enquiries");
  const lead = await leadOf(enquiryId);
  if (!lead?.client_id) return;
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 250) || "Not interested";
  const client = await db.one<Pick<Client, "id" | "status" | "desk" | "type" | "listing_type">>(
    "SELECT id, status, desk, type, listing_type FROM clients WHERE id = ?",
    [lead.client_id],
  );
  if (client && client.status !== "won" && client.status !== "lost") {
    await changeClientStage(client, "lost", { actorId: admin.userId, lostReason: reason });
  }
  refresh(enquiryId, lead.client_id);
}

/** Hand the lead to an agent (in-house agents and admins; never a partner or auditor). */
export async function assignEnquiryLead(enquiryId: string, formData: FormData) {
  const admin = await requireAdminFor("enquiries");
  const lead = await leadOf(enquiryId);
  if (!lead?.client_id) return;
  const agentId = String(formData.get("agent") ?? "");
  if (!isUuid(agentId)) return;
  const agent = await db.one<{ id: string; name: string | null }>(
    "SELECT id, name FROM users WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type = 'agent')",
    [agentId],
  );
  if (!agent) return;
  if (await db.update("clients", { assigned_to: agent.id }, "id = ?", [lead.client_id])) {
    await logClientActivity({ clientId: lead.client_id, type: "assigned", body: `Assigned to ${agent.name ?? "an agent"}`, actorId: admin.userId });
    notifyLeadAssigned(lead.client_id, agent.id, admin.userId);
  }
  refresh(enquiryId, lead.client_id);
}

export async function openLead(enquiryId: string) {
  await requireAdminFor("enquiries");
  const lead = await leadOf(enquiryId);
  redirect(lead?.client_id ? `/admin/clients/${lead.client_id}` : `/admin/enquiries/${enquiryId}`);
}
