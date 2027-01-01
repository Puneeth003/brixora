"use server";

import { notifyAdmins } from "@/lib/push-events";
import { revalidatePath, updateTag } from "next/cache";
import sharp from "sharp";
import { requireStaff, type Staff, requireAdminFor } from "@/lib/auth";
import { db, transaction, uuid } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { putFile, removeFile } from "@/lib/storage";
import { parseIstInput } from "@/lib/time";
import { notify } from "@/lib/whatsapp";
import { VERIFICATION_CHECKLIST } from "@/lib/verification-constants";
import { PIN_MISMATCH_M, distanceMetres } from "@/lib/geo";
import { PHOTO_LIMITS } from "@/lib/constants";
import type { ActionState, SiteVerification } from "@/lib/types";

// On-site verification, step one of the two-step approval. An admin schedules a visit
// and assigns it (usually to a field auditor); only the assigned person completes it,
// with the checklist, GPS and proof photos. A different admin then gives the final approval.

/** GPS fixes worse than this don't prove the auditor was at the property. */
const MAX_GPS_ACCURACY_M = 200;

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

function refresh(propertyId?: string) {
  revalidatePath("/admin", "layout");
  if (propertyId) revalidatePath(`/admin/properties/${propertyId}`);
}

/** The visit, if this staff member may see it (admin: any; others: assigned to them). */
async function visitFor(staff: Staff, id: string) {
  if (!isUuid(id)) return null;
  const v = await db.one<SiteVerification & { reference_no: string; owner_id: string; property_status: string; pin_lat: number | null; pin_lng: number | null }>(
    `SELECT v.*, p.reference_no, p.owner_id, p.status AS property_status, p.latitude AS pin_lat, p.longitude AS pin_lng
       FROM site_verifications v JOIN properties p ON p.id = v.property_id WHERE v.id = ?`,
    [id],
  );
  if (!v) return null;
  return staff.role === "admin" || v.assigned_to === staff.userId ? v : null;
}

export async function scheduleVerification(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdminFor("listings");
  const propertyId = String(formData.get("property_id") ?? "");
  const assignee = String(formData.get("assigned_to") ?? "");
  const when = parseIstInput(formData.get("scheduled_at"));
  if (!isUuid(propertyId)) return { ok: false, error: "Property not found." };
  if (!when) return { ok: false, error: "Choose a date and time for the visit." };
  // A little slack for "now", but no visits booked in the past.
  if (when.getTime() < Date.now() - 60 * 60_000) return { ok: false, error: "Choose a time that hasn't passed yet." };

  const [property, staffRow] = await Promise.all([
    db.one<{ id: string; reference_no: string; owner_id: string; status: string }>(
      "SELECT id, reference_no, owner_id, status FROM properties WHERE id = ?",
      [propertyId],
    ),
    isUuid(assignee)
      ? db.one<{ id: string; name: string | null }>(
          "SELECT id, name FROM users WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type IN ('agent', 'auditor'))",
          [assignee],
        )
      : Promise.resolve(null),
  ]);
  if (!property || property.status === "draft") return { ok: false, error: "Property not found." };
  // Archived listings can be re-verified too, so they can go live again.
  if (!["pending", "under_review", "approved", "expired", "archived"].includes(property.status)) {
    return { ok: false, error: `This listing is ${property.status}, so it doesn't need a site audit.` };
  }
  if (!staffRow) return { ok: false, error: "Choose who will visit." };

  // One open visit per property: rescheduling updates it.
  const open = await db.one<{ id: string }>("SELECT id FROM site_verifications WHERE property_id = ? AND status = 'scheduled'", [propertyId]);
  if (open) {
    await db.update("site_verifications", { scheduled_at: when, assigned_to: staffRow.id }, "id = ?", [open.id]);
  } else {
    await db.insert("site_verifications", { id: uuid(), property_id: propertyId, scheduled_at: when, assigned_to: staffRow.id, created_by: admin.userId });
  }
  await logActivity({
    entityType: "property",
    entityId: propertyId,
    action: open ? "verification_rescheduled" : "verification_scheduled",
    actorType: "admin",
    actorId: admin.userId,
    diff: { visit_at: when.toISOString(), assigned_to: staffRow.name },
  });

  const owner = await db.one<{ phone: string | null }>("SELECT phone FROM users WHERE id = ?", [property.owner_id]);
  const whenText = when.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  await notify(owner?.phone, "site_visit_scheduled", [property.reference_no, whenText]);

  refresh(propertyId);
  return { ok: true, message: open ? "Site audit rescheduled. Owner notified." : "Site audit scheduled. Owner notified." };
}

export async function cancelVerification(id: string) {
  const admin = await requireAdminFor("listings");
  if (!isUuid(id)) return;
  const v = await db.one<{ property_id: string }>("SELECT property_id FROM site_verifications WHERE id = ? AND status = 'scheduled'", [id]);
  if (!v) return;
  if (!(await db.update("site_verifications", { status: "cancelled" }, "id = ? AND status = 'scheduled'", [id]))) return;
  await logActivity({ entityType: "property", entityId: v.property_id, action: "verification_cancelled", actorType: "admin", actorId: admin.userId });
  refresh(v.property_id);
}

export async function completeVerification(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const v = await visitFor(staff, String(formData.get("id") ?? ""));
  if (!v) return { ok: false, error: "Visit not found." };
  if (v.status !== "scheduled") return { ok: false, error: "This visit is already closed." };
  // The person who visits signs it off. Admins may complete any open visit themselves; it
  // is then recorded under their name (the earlier assignee goes on the activity log).
  const takeover = v.assigned_to !== staff.userId;
  if (takeover && staff.role !== "admin") return { ok: false, error: "Only the person assigned to this visit can complete it. Ask an admin to reassign it to you." };

  const result = String(formData.get("result") ?? "");
  if (result !== "verified" && result !== "issues") return { ok: false, error: "Choose Verified or Issues found." };
  const checklist = Object.fromEntries(VERIFICATION_CHECKLIST.map((c) => [c.key, formData.get(c.key) === "on"]));
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 4000) || null;
  if (result === "verified") {
    const missing = VERIFICATION_CHECKLIST.filter((c) => c.required && !checklist[c.key]);
    if (missing.length) return { ok: false, error: `To mark verified, confirm: ${missing.map((m) => m.label.toLowerCase()).join("; ")}.` };
  } else if (!notes) {
    return { ok: false, error: "Describe the issues you found." };
  }

  // Location from the phone's GPS, if the browser shared it.
  const num = (k: string) => {
    const n = Number(formData.get(k));
    return Number.isFinite(n) && String(formData.get(k) ?? "") !== "" ? n : null;
  };
  let lat = num("latitude");
  let lng = num("longitude");
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) lat = lng = null;
  const accuracy = lat === null ? null : Math.round(num("accuracy") ?? 0) || null;
  if (result === "verified") {
    if (lat === null) return { ok: false, error: "Capture your location at the property to mark it verified." };
    if (!accuracy || accuracy > MAX_GPS_ACCURACY_M) {
      return { ok: false, error: `Your location is only accurate to about ${accuracy ?? "?"} m. Step outside and capture it again (needs ${MAX_GPS_ACCURACY_M} m or better).` };
    }
  }
  // Compare with the owner's map pin. Too far away can't be "verified"; issues can still be saved.
  const pin = v.pin_lat !== null && v.pin_lng !== null ? { lat: Number(v.pin_lat), lng: Number(v.pin_lng) } : null;
  const fromPin = pin && lat !== null && lng !== null ? distanceMetres(pin, { lat, lng }) : null;
  if (result === "verified" && fromPin !== null && fromPin > PIN_MISMATCH_M) {
    return {
      ok: false,
      error: `You're ${fromPin.toLocaleString("en-IN")} m from the owner's map pin (must be within ${PIN_MISMATCH_M} m to mark verified). Capture your location again at the property, or choose Issues found and note that the pin is wrong.`,
    };
  }
  const pinCheck = fromPin !== null ? (fromPin > PIN_MISMATCH_M ? "far_from_pin" : "near_pin") : !pin ? "no_pin" : "no_location";

  const photos = await db.count("SELECT COUNT(*) FROM site_verification_photos WHERE verification_id = ?", [v.id]);
  if (result === "verified" && photos === 0) return { ok: false, error: "Add at least one photo taken at the property." };

  const now = new Date();
  const saved = await transaction(async (tx) => {
    // Only if still open: a cancel or a second submit in the meantime wins.
    const changed = await tx.update(
      "site_verifications",
      { status: "completed", result, visited_at: now, checklist, notes, latitude: lat, longitude: lng, location_accuracy_m: accuracy, assigned_to: staff.userId },
      "id = ? AND status = 'scheduled'",
      [v.id],
    );
    if (!changed) return false;
    await tx.update(
      "properties",
      result === "verified" ? { verified_at: now, verified_by: staff.userId, audit_skipped_at: null, audit_skipped_by: null, audit_skip_reason: null } : { verified_at: null, verified_by: null },
      "id = ?",
      [v.property_id],
    );
    return true;
  });
  if (!saved) return { ok: false, error: "This visit was closed or cancelled in the meantime." };
  // Admins hear when an auditor finishes (not when an admin completed it themselves).
  if (staff.role !== "admin") {
    notifyAdmins(
      "audit_done",
      `Site audit done: ${v.reference_no}`,
      `${staff.name ?? "The auditor"}: ${result === "verified" ? "verified" : "issues found"}${pinCheck === "far_from_pin" ? " · far from the map pin" : ""}`,
      `/admin/verifications/${v.id}`,
      `audit:${v.id}`,
    );
  }
  await logActivity({
    entityType: "property",
    entityId: v.property_id,
    action: result === "verified" ? "verified_on_site" : "verification_issues",
    actorType: "admin", // "admin" covers all staff; the actor's own role comes from actorId
    actorId: staff.userId,
    diff: {
      visit_id: v.id,
      notes,
      location: lat !== null ? `${lat},${lng}` : null,
      distance_from_pin_m: fromPin,
      pin_check: pinCheck,
      ...(takeover ? { completed_by_admin_instead_of: v.assigned_to } : {}),
    },
  });
  if (v.property_status === "approved") {
    updateTag("listings");
    updateTag(`property:${v.reference_no}`);
  }
  refresh(v.property_id);
  return { ok: true, message: result === "verified" ? "Marked verified on site. An admin will now give the final approval." : "Saved with issues. The admin will follow up." };
}

/** One proof photo per call (keeps request bodies small). Stored privately. */
export async function uploadVerificationPhoto(formData: FormData): Promise<{ ok: boolean; error?: string }> {
  const staff = await requireStaff();
  const v = await visitFor(staff, String(formData.get("id") ?? ""));
  if (!v || v.status !== "scheduled") return { ok: false, error: "This visit can no longer be changed." };
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "No photo received." };
  if (file.size > PHOTO_LIMITS.maxBytes) return { ok: false, error: `Each photo must be under ${PHOTO_LIMITS.maxBytes / 1024 / 1024} MB.` };
  const count = await db.count("SELECT COUNT(*) FROM site_verification_photos WHERE verification_id = ?", [v.id]);
  if (count >= 12) return { ok: false, error: "Up to 12 photos per visit." };

  let jpeg: Buffer;
  try {
    jpeg = await sharp(Buffer.from(await file.arrayBuffer()))
      .rotate()
      .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
  } catch {
    return { ok: false, error: "That file doesn't look like a valid photo." };
  }
  const key = `${v.property_id}/${uuid()}.jpg`;
  await putFile("originals", key, jpeg);
  await db.insert("site_verification_photos", { id: uuid(), verification_id: v.id, storage_path: key, uploaded_by: staff.userId });
  revalidatePath(`/admin/verifications/${v.id}`);
  return { ok: true };
}

/** Removes a proof photo uploaded by mistake, while the visit is still open. */
export async function deleteVerificationPhoto(photoId: string) {
  const staff = await requireStaff();
  if (!isUuid(photoId)) return;
  const ph = await db.one<{ id: string; verification_id: string; storage_path: string }>(
    "SELECT id, verification_id, storage_path FROM site_verification_photos WHERE id = ?",
    [photoId],
  );
  if (!ph) return;
  const v = await visitFor(staff, ph.verification_id);
  if (!v || v.status !== "scheduled") return;
  await db.run("DELETE FROM site_verification_photos WHERE id = ?", [ph.id]);
  await removeFile("originals", ph.storage_path);
  revalidatePath(`/admin/verifications/${v.id}`);
}
