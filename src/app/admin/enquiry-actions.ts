"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { logClientActivity, recordEnquiryInCrm } from "@/lib/crm";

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
  await requireAdmin();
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
  const admin = await requireAdmin();
  const lead = await leadOf(enquiryId);
  if (!lead?.client_id) return;
  const changed = await db.update("clients", { status: "contacted", last_contact_at: new Date() }, "id = ? AND status = 'new'", [lead.client_id]);
  if (changed) await logClientActivity({ clientId: lead.client_id, type: "status", body: "New → Contacted", actorId: admin.userId });
  refresh(enquiryId, lead.client_id);
}

/** Not interested any more: closes the lead as Lost with the reason. */
export async function markNotInterested(enquiryId: string, formData: FormData) {
  const admin = await requireAdmin();
  const lead = await leadOf(enquiryId);
  if (!lead?.client_id) return;
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 250) || "Not interested";
  const changed = await db.update(
    "clients",
    { status: "lost", lost_reason: reason, next_follow_up: null },
    "id = ? AND status NOT IN ('won', 'lost')",
    [lead.client_id],
  );
  if (changed) await logClientActivity({ clientId: lead.client_id, type: "status", body: `→ Lost (${reason})`, actorId: admin.userId });
  refresh(enquiryId, lead.client_id);
}

/** Hand the lead to an agent (in-house agents and admins; never a partner or auditor). */
export async function assignEnquiryLead(enquiryId: string, formData: FormData) {
  const admin = await requireAdmin();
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
  }
  refresh(enquiryId, lead.client_id);
}

export async function openLead(enquiryId: string) {
  await requireAdmin();
  const lead = await leadOf(enquiryId);
  redirect(lead?.client_id ? `/admin/clients/${lead.client_id}` : `/admin/enquiries/${enquiryId}`);
}
