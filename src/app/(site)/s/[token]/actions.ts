"use server";

import { z } from "zod";
import { db, uuid } from "@/lib/db";
import { clientIp, getOwner, recordAttempt, tooManyAttempts } from "@/lib/auth";
import { logClientActivity, recordEnquiryInCrm } from "@/lib/crm";
import { isShortlistToken, recordShortlistView } from "@/lib/lead-shortlist";
import { brokeragePhone, notify } from "@/lib/whatsapp";
import { displayPhone } from "@/lib/format";
import { propertyUrl } from "@/lib/site";
import { logActivity } from "@/lib/activity";
import { parseVisitRequest, withVisitRequest } from "@/lib/visit-request";
import type { ActionState } from "@/lib/types";

// Public actions on a shortlist page (/s/<token>). The token is the only credential, so
// each action re-reads the shortlist, refuses ended links (expired, or the lead is in
// Trash) and only accepts listings that are on it and still live (public_properties).

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

type LiveShortlist = { id: string; client_id: string; title: string | null; client_name: string; client_phone: string };

async function liveShortlist(token: string) {
  if (typeof token !== "string" || !isShortlistToken(token)) return null;
  return db.one<LiveShortlist>(
    `SELECT s.id, s.client_id, s.title, c.name AS client_name, c.phone AS client_phone
       FROM lead_shortlists s JOIN clients c ON c.id = s.client_id
      WHERE s.token = ? AND (s.expires_at IS NULL OR s.expires_at > UTC_TIMESTAMP(3)) AND c.deleted_at IS NULL`,
    [token],
  );
}

/** A listing on this shortlist that is still live, or null. */
function listedProperty(shortlistId: string, propertyId: string) {
  if (!isUuid(propertyId)) return Promise.resolve(null);
  return db.one<{ id: string; reference_no: string; title: string; listing_type: "sale" | "rent" }>(
    `SELECT p.id, p.reference_no, p.title, p.listing_type
       FROM lead_shortlist_items i JOIN public_properties p ON p.id = i.property_id
      WHERE i.shortlist_id = ? AND i.property_id = ?`,
    [shortlistId, propertyId],
  );
}

/** The list (propertyId null) or one listing on it was opened in the browser. */
export async function trackShortlistView(token: string, propertyId: string | null): Promise<void> {
  try {
    const s = await liveShortlist(token);
    if (!s) return;
    const listing = propertyId ? await listedProperty(s.id, propertyId) : null;
    if (propertyId && !listing) return;
    const first = await recordShortlistView(s.id, listing?.id ?? null, await clientIp());
    if (first) {
      await logClientActivity({ clientId: s.client_id, type: "shortlist", body: `Opened the shortlist: ${s.title || "shortlist"}` });
    }
  } catch (err) {
    // Tracking must never break the page.
    console.error("[shortlist] view not recorded", err);
  }
}

const schema = z.object({
  token: z.string().min(22).max(48),
  propertyId: z.string().min(36).max(36),
  message: z.string().trim().max(1000).optional(),
});

/** "I'm interested / book a visit": an enquiry for the client the shortlist was made for. */
export async function shortlistInterest(_prev: ActionState, formData: FormData): Promise<ActionState> {
  // Honeypot: real visitors never fill this hidden field.
  if (formData.get("website")) return { ok: true, message: "Thanks! We'll be in touch shortly." };

  const parsed = schema.safeParse({ token: formData.get("token"), propertyId: formData.get("property_id"), message: formData.get("message") || undefined });
  if (!parsed.success) return { ok: false, error: "Something's missing. Please reload the page and try again." };

  const s = await liveShortlist(parsed.data.token);
  if (!s) return { ok: false, error: "This shortlist has ended. Please call us and we'll help you." };
  const property = await listedProperty(s.id, parsed.data.propertyId);
  if (!property) return { ok: false, error: "This listing is no longer available." };

  const visitCheck = parseVisitRequest(String(formData.get("visit_date") ?? "").trim(), String(formData.get("visit_time") ?? "").trim(), Date.now());
  if (!visitCheck.ok) return { ok: false, error: visitCheck.error };
  const visit = visitCheck.visit;
  const message = withVisitRequest(parsed.data.message || `Interested in ${property.reference_no} from the shortlist we sent.`, visit);

  // One click is enough: a repeat for the same listing within a few minutes is not a new enquiry.
  const repeat = await db.count(
    "SELECT COUNT(*) FROM enquiries WHERE shortlist_id = ? AND property_id = ? AND created_at > UTC_TIMESTAMP(3) - INTERVAL 10 MINUTE",
    [s.id, property.id],
  );
  if (repeat && !visit) return { ok: true, message: "We already have your interest in this one. Our team will call you shortly." };

  // Spam guard, per client number (the page sends for the client it was made for).
  if (await tooManyAttempts("enquiry", s.client_phone, 10, 60, { countSuccess: true })) {
    return { ok: false, error: "You've sent several requests already. We'll call you shortly, or please call us directly." };
  }
  await recordAttempt("enquiry", s.client_phone, true);

  const member = await getOwner();
  const enquiryId = uuid();
  try {
    await db.insert("enquiries", {
      id: enquiryId,
      user_id: member && member.phone === s.client_phone ? member.id : null,
      property_id: property.id,
      name: s.client_name,
      phone: s.client_phone,
      message,
      shortlist_id: s.id,
    });
  } catch (err) {
    console.error("[shortlist] enquiry insert failed", err);
    return { ok: false, error: "Something went wrong. Please try again or call us." };
  }

  // Same phone as the client, so this lands on that client's record and timeline.
  await recordEnquiryInCrm({
    enquiryId,
    name: s.client_name,
    phone: s.client_phone,
    message,
    propertyId: property.id,
    listingType: property.listing_type,
    visitAt: visit?.at ?? null,
  });

  const to = await brokeragePhone();
  const result = await notify(
    to,
    "enquiry_forward",
    [property.reference_no, s.client_name, displayPhone(s.client_phone), `[Shortlist] ${message}`.replace(/\s+/g, " ").slice(0, 900), propertyUrl(property.reference_no)],
    enquiryId,
  );
  if (!to || (!result.ok && !result.status)) {
    await db.update("enquiries", { forwarded: false, forward_error: result.error ?? "Not sent" }, "id = ?", [enquiryId]);
  }
  await logActivity({ entityType: "property", entityId: property.id, action: "enquiry_received", actorType: "system", diff: { enquiry_id: enquiryId, shortlist_id: s.id } });

  return {
    ok: true,
    message: visit ? `Thanks! We've noted your visit request for ${visit.label}. Our team will call you to confirm.` : "Thanks! Our team will call you shortly.",
  };
}
