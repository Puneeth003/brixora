"use server";

import { notifyAdmins } from "@/lib/push-events";
import { checkStaff, getOwner } from "@/lib/auth";
import { normalizeIndianPhone } from "@/lib/format";
import { db, nextReferenceNo, uuid } from "@/lib/db";
import { accountHolding, onlyTyped, releaseTyped } from "@/lib/member-identity";
import { firstError, firstErrorField, ownerNameSchema, ownerPropertySchema, pinSchema } from "@/lib/validation";
import { ImageError, processAndStore, removeStoredImage } from "@/lib/images";
import { removeFile } from "@/lib/storage";
import { DocumentError, storeDocument } from "@/lib/documents";
import { notify } from "@/lib/whatsapp";
import { logActivity } from "@/lib/activity";
import { DOCUMENT_LIMITS, DOCUMENT_TYPES, OWNER_CONSENT_VERSION, PHOTO_LIMITS } from "@/lib/constants";
import type { Property } from "@/lib/types";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string | null };

/**
 * Who is posting. Owners post their own property (WhatsApp sign-in). Staff (admins and
 * agents) add one for an owner from the admin panel ("Add property"): then `asStaff` is set
 * and any draft may be edited; the owner comes from createDraft's name and phone. Channel
 * partners use the same form ("Submit a property"): their listings carry partner_id and
 * they may only edit their own drafts. Every listing still goes to Submissions for the
 * usual audit and approval.
 */
type Poster = { kind: "owner"; id: string; phone: string; name: string | null } | { kind: "staff"; id: string; partner: boolean };

async function poster(asStaff: boolean): Promise<Poster | null> {
  if (asStaff) {
    const s = await checkStaff();
    return s.status === "ok" ? { kind: "staff", id: s.userId, partner: s.isPartner } : null;
  }
  const owner = await getOwner();
  return owner ? { kind: "owner", id: owner.id, phone: owner.phone, name: owner.profile.name ?? null } : null;
}

/** May this poster still change the draft? Staff any draft; partners and owners only their own. */
const canEditDraft = (who: Poster, p: { owner_id: string; partner_id?: string | null; status: string } | null) =>
  Boolean(p && p.status === "draft" && (who.kind === "staff" ? !who.partner || p.partner_id === who.id : p.owner_id === who.id));

/** Staff "Add property": the owner's account by phone, created (with their name) if new. */
async function ownerForStaff(rawName: unknown, rawPhone: unknown): Promise<{ ok: true; id: string } | { ok: false; error: string; field: string }> {
  const name = ownerNameSchema.safeParse(rawName);
  if (!name.success) return { ok: false, error: "Enter the owner's name.", field: "owner_name" };
  const phone = normalizeIndianPhone(String(rawPhone ?? ""));
  if (!phone) return { ok: false, error: "Enter the owner's 10-digit mobile number.", field: "owner_phone" };
  const existing = await db.one<{ id: string; role: string; name: string | null }>("SELECT id, role, name FROM users WHERE phone = ?", [phone]);
  if (existing) {
    if (existing.role !== "owner") return { ok: false, error: "That number belongs to a staff account. Use the owner's own number.", field: "owner_phone" };
    const holder = await accountHolding("phone", phone);
    if (holder && onlyTyped(holder, "phone")) {
      // Only typed into someone's account, never proven there (member-identity.ts): the listing
      // mustn't land in that account. The number comes off it; the owner gets their own below.
      await releaseTyped(holder, "phone");
    } else {
      if (!existing.name?.trim()) await db.update("users", { name: name.data }, "id = ?", [existing.id]);
      return { ok: true, id: existing.id };
    }
  }
  const id = uuid();
  await db.insert("users", { id, role: "owner", phone, name: name.data });
  return { ok: true, id };
}

/** Unfinished submissions one number may start per day (each takes a reference number). */
const MAX_DRAFTS_PER_DAY = 5;

/**
 * Step 1 of submit: create the draft (status forced to "draft", owner forced to self).
 * The owner's name comes from their account (asked at WhatsApp sign-in), not the form.
 * `draftId`: the draft an earlier, failed attempt (or the same browser before a reload)
 * created. It is updated with the current values instead of starting another one.
 */
export async function createDraft(
  input: unknown,
  draftId?: string | null,
  staffOwner?: { name: string; phone: string } | null,
): Promise<Result<{ id: string; ref: string }>> {
  const who = await poster(Boolean(staffOwner));
  if (!who) return { ok: false, error: staffOwner ? "Your session expired. Please sign in again." : "Please verify your phone number first." };
  if (who.kind === "owner" && !who.name?.trim()) return { ok: false, error: "Please sign in again and tell us your name." };
  let ownerId = who.id;
  if (who.kind === "staff") {
    const o = await ownerForStaff(staffOwner?.name, staffOwner?.phone);
    if (!o.ok) return o;
    ownerId = o.id;
  }
  const parsed = ownerPropertySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error), field: firstErrorField(parsed.error) };
  const pin = pinSchema.safeParse(input);
  if (!pin.success) return { ok: false, error: firstError(pin.error), field: "latitude" };

  if (typeof draftId === "string" && draftId) {
    const existing = await db.one<{ id: string; reference_no: string; owner_id: string; partner_id: string | null; status: string }>(
      "SELECT id, reference_no, owner_id, partner_id, status FROM properties WHERE id = ?",
      [draftId],
    );
    if (existing && canEditDraft(who, existing)) {
      try {
        await db.update("properties", { ...parsed.data, ...pin.data, owner_id: ownerId }, "id = ? AND status = 'draft'", [existing.id]);
        return { ok: true, id: existing.id, ref: existing.reference_no };
      } catch (error) {
        console.error("[post] draft update failed", error);
        return { ok: false, error: "Could not save your property. Please try again." };
      }
    }
  }

  const recentDrafts = await db.count(
    "SELECT COUNT(*) FROM properties WHERE owner_id = ? AND status = 'draft' AND created_at > ?",
    [ownerId, new Date(Date.now() - 86_400_000)],
  );
  if ((who.kind === "owner" || who.partner) && recentDrafts >= MAX_DRAFTS_PER_DAY) {
    return { ok: false, error: "Too many unfinished submissions today. Please try again tomorrow, or contact us." };
  }

  try {
    const id = uuid();
    const ref = await nextReferenceNo();
    await db.insert("properties", {
      ...parsed.data,
      ...pin.data,
      id,
      reference_no: ref,
      status: "draft",
      owner_id: ownerId,
      ...(who.kind === "staff" && who.partner ? { partner_id: who.id } : {}),
    });
    return { ok: true, id, ref };
  } catch (error) {
    console.error("[post] draft insert failed", error);
    return { ok: false, error: "Could not save your property. Please try again." };
  }
}

/**
 * Before a retry: drop the photos or documents an earlier attempt uploaded, when the
 * owner has since removed or reordered them, so the upload starts again in the current order.
 */
export async function resetDraftMedia(propertyId: string, kind: "photos" | "documents", asStaff = false): Promise<Result> {
  const who = await poster(asStaff);
  if (!who) return { ok: false, error: "Your session expired. Please verify again." };
  const property = await db.one<{ status: string; owner_id: string; partner_id: string | null }>("SELECT status, owner_id, partner_id FROM properties WHERE id = ?", [propertyId]);
  if (!canEditDraft(who, property)) {
    return { ok: false, error: "This submission can no longer be changed." };
  }
  if (kind === "photos") {
    const rows = await db.all<{ storage_path: string; watermarked_path: string }>(
      "SELECT storage_path, watermarked_path FROM property_images WHERE property_id = ?",
      [propertyId],
    );
    await db.run("DELETE FROM property_images WHERE property_id = ?", [propertyId]);
    await Promise.all(rows.map((r) => removeStoredImage(r.storage_path, r.watermarked_path).catch(() => {})));
  } else {
    const rows = await db.all<{ storage_path: string }>("SELECT storage_path FROM property_documents WHERE property_id = ?", [propertyId]);
    await db.run("DELETE FROM property_documents WHERE property_id = ?", [propertyId]);
    await Promise.all(rows.map((r) => removeFile("documents", r.storage_path).catch(() => {})));
  }
  return { ok: true };
}

/** Step 2: one photo per call (keeps request bodies small). */
export async function uploadDraftPhoto(formData: FormData): Promise<Result> {
  const who = await poster(formData.get("asStaff") === "1");
  if (!who) return { ok: false, error: "Your session expired. Please verify again." };

  const propertyId = String(formData.get("propertyId") ?? "");
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "No photo received." };

  const property = await db.one<{ id: string; status: string; owner_id: string }>(
    "SELECT id, status, owner_id, partner_id FROM properties WHERE id = ?",
    [propertyId],
  );
  if (!canEditDraft(who, property)) {
    return { ok: false, error: "This submission can no longer be changed." };
  }

  const count = await db.count("SELECT COUNT(*) FROM property_images WHERE property_id = ?", [propertyId]);
  if (count >= PHOTO_LIMITS.max) return { ok: false, error: `Maximum ${PHOTO_LIMITS.max} photos.` };

  try {
    const stored = await processAndStore(file, propertyId);
    await db.insert("property_images", {
      id: uuid(),
      property_id: propertyId,
      storage_path: stored.storagePath,
      watermarked_path: stored.watermarkedPath,
      sort_order: count,
      is_cover: count === 0,
      approved: false,
      uploaded_by: who.id,
    });
    return { ok: true };
  } catch (e) {
    if (e instanceof ImageError) return { ok: false, error: e.message };
    console.error("[post] photo upload failed", e);
    return { ok: false, error: "A photo failed to upload. Please try again." };
  }
}

/** Step 2b (optional): one ownership document per call, stored privately. */
export async function uploadDraftDocument(formData: FormData): Promise<Result> {
  const who = await poster(formData.get("asStaff") === "1");
  if (!who) return { ok: false, error: "Your session expired. Please verify again." };

  const propertyId = String(formData.get("propertyId") ?? "");
  const docType = String(formData.get("docType") ?? "");
  const file = formData.get("file");
  if (!DOCUMENT_TYPES.some((t) => t.value === docType)) return { ok: false, error: "Choose what kind of document this is." };
  if (!(file instanceof File) || !file.size) return { ok: false, error: "No document received." };

  const property = await db.one<{ status: string; owner_id: string; partner_id: string | null }>("SELECT status, owner_id, partner_id FROM properties WHERE id = ?", [propertyId]);
  if (!canEditDraft(who, property)) {
    return { ok: false, error: "This submission can no longer be changed." };
  }
  const count = await db.count("SELECT COUNT(*) FROM property_documents WHERE property_id = ?", [propertyId]);
  if (count >= DOCUMENT_LIMITS.max) return { ok: false, error: `Up to ${DOCUMENT_LIMITS.max} documents per listing.` };

  try {
    const stored = await storeDocument(file, propertyId);
    await db.insert("property_documents", {
      id: uuid(),
      property_id: propertyId,
      doc_type: docType,
      storage_path: stored.storagePath,
      original_name: stored.originalName,
      mime_type: stored.mimeType,
      size_bytes: stored.sizeBytes,
      uploaded_by: who.id,
    });
    return { ok: true };
  } catch (e) {
    if (e instanceof DocumentError) return { ok: false, error: e.message };
    console.error("[post] document upload failed", e);
    return { ok: false, error: "A document failed to upload. Please try again." };
  }
}

/** Step 3: move draft → pending, snapshot the original, notify the owner. */
export async function finalizeSubmission(
  propertyId: string,
  consent: { owner: boolean; brokerage: boolean },
  asStaff = false,
): Promise<Result<{ ref: string }>> {
  const who = await poster(asStaff);
  if (!who) return { ok: false, error: "Your session expired. Please verify again." };
  if (consent?.owner !== true || consent?.brokerage !== true) return { ok: false, error: "Please tick both boxes to submit.", field: "consent" };

  const property = await db.one<Property>("SELECT * FROM properties WHERE id = ?", [propertyId]);
  if (!property || (who.kind === "owner" && property.owner_id !== who.id) || (who.kind === "staff" && who.partner && property.partner_id !== who.id)) {
    return { ok: false, error: "Submission not found." };
  }
  if (property.status !== "draft") return { ok: true, ref: property.reference_no };

  const count = await db.count("SELECT COUNT(*) FROM property_images WHERE property_id = ?", [propertyId]);
  if (count < PHOTO_LIMITS.min) {
    return { ok: false, error: `Please add at least ${PHOTO_LIMITS.min} photos.` };
  }

  const snapshot = Object.fromEntries(
    Object.entries(property).filter(
      ([k]) => !["id", "status", "owner_id", "created_at", "updated_at", "original_submission", "owner_consent_at", "owner_consent_version"].includes(k),
    ),
  );

  const changed = await db.update(
    "properties",
    { status: "pending", submitted_at: new Date(), original_submission: snapshot, owner_consent_at: new Date(), owner_consent_version: OWNER_CONSENT_VERSION },
    "id = ? AND status = 'draft'",
    [propertyId],
  );
  if (!changed) return { ok: true, ref: property.reference_no };

  await logActivity({
    entityType: "property",
    entityId: propertyId,
    action: "submitted",
    actorType: who.kind === "staff" ? "admin" : "owner",
    actorId: who.id,
    ...(who.kind === "staff" ? { diff: who.partner ? { added_by_partner: true } : { added_by_staff: true } } : {}),
  });
  // The owner hears that their property is with the team, whoever typed it in.
  const owner = await db.one<{ phone: string | null; name: string | null }>("SELECT phone, name FROM users WHERE id = ?", [property.owner_id]);
  if (owner?.phone) await notify(owner.phone, "submission_received", [owner.name ?? "there", property.reference_no]);
  // Admins: a listing to review (not when an admin or agent typed it in themselves).
  if (who.kind !== "staff" || who.partner) {
    notifyAdmins(
      "submission",
      `New listing to review: ${property.reference_no}`,
      [property.title, property.locality, who.kind === "staff" ? "from a channel partner" : "from the owner"].filter(Boolean).join(" · "),
      `/admin/properties/${property.id}`,
      `submission:${property.id}`,
    );
  }

  return { ok: true, ref: property.reference_no };
}
