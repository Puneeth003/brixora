"use server";

import { notifyNewLead } from "@/lib/push-events";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePartner } from "@/lib/auth";
import { db, uuid } from "@/lib/db";
import { assignLead } from "@/lib/assign";
import { logClientActivity } from "@/lib/crm";
import { restoreFromTrash } from "@/lib/lead-trash";
import { deskForClientType } from "@/lib/desks";
import { formatPrice, normalizeIndianPhone } from "@/lib/format";
import { propertyTypeLabel } from "@/lib/constants";
import type { ActionState, ClientType, ListingType } from "@/lib/types";

// Channel partner actions. Every action re-checks that the caller is a signed-in partner.
// A partner can only add leads; they never read or change an existing client. When the
// phone number is already on file the reply is exactly the same as for a new lead, so a
// partner cannot use this form to find out who the brokerage is working with.

const opt = (v: FormDataEntryValue | null) => (typeof v === "string" && v.trim() ? v.trim() : null);
const optNum = (v: FormDataEntryValue | null) => {
  const n = Number(typeof v === "string" ? v.replace(/[,\s₹]/g, "") : NaN);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

const PROPERTY_TYPE = z.enum(["apartment", "villa", "independent_house", "plot", "commercial", "office", "shop", "warehouse"]);

/** What the partner is referring: someone looking (buy / rent) or an owner (sell / rent out). */
const KINDS = {
  buy: { type: "buyer", listingType: "sale", label: "Looking to buy" },
  rent: { type: "tenant", listingType: "rent", label: "Looking to rent" },
  sell: { type: "seller", listingType: "sale", label: "Owner selling" },
  let: { type: "landlord", listingType: "rent", label: "Owner renting out" },
} as const satisfies Record<string, { type: ClientType; listingType: ListingType; label: string }>;
type Kind = keyof typeof KINDS;

const leadSchema = z.object({
  kind: z.enum(["buy", "rent", "sell", "let"], { message: "Choose what kind of lead this is." }),
  name: z.string().trim().min(2, "Enter the person's name.").max(120, "That name is too long."),
  phone: z.string().trim().min(10, "Enter a valid 10-digit mobile number."),
  property_types: z.array(PROPERTY_TYPE).max(8),
  localities: z.string().trim().max(255, "Keep the localities under 255 characters.").nullable(),
  bedrooms: z.number().int().min(1).max(10).nullable(),
  budget_min: z.number().int().max(10_000_000_000).nullable(),
  budget_max: z.number().int().max(10_000_000_000).nullable(),
  notes: z.string().trim().max(2000, "Keep the notes under 2000 characters.").nullable(),
});

/** Leads a single partner may send in a day; well above honest use, it stops scripted abuse. */
const DAILY_LIMIT = 60;

const ACCEPTED: ActionState = { ok: true, message: "Thanks, we have your lead. Our team will be in touch with them soon." };

export async function submitPartnerLead(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const partner = await requirePartner();
  const parsed = leadSchema.safeParse({
    kind: formData.get("kind"),
    name: formData.get("name"),
    phone: formData.get("phone"),
    property_types: formData.getAll("property_types").map(String),
    localities: opt(formData.get("localities")),
    bedrooms: optNum(formData.get("bedrooms")),
    budget_min: optNum(formData.get("budget_min")),
    budget_max: optNum(formData.get("budget_max")),
    notes: opt(formData.get("notes")),
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  const kind = KINDS[d.kind as Kind];
  const owner = kind.type === "seller" || kind.type === "landlord";

  const phone = normalizeIndianPhone(d.phone);
  if (!phone) return { ok: false, error: "Enter a valid 10-digit Indian mobile number." };
  if (!d.localities) return { ok: false, error: owner ? "Enter the property's locality." : "Enter at least one preferred locality." };
  if (owner && d.property_types.length !== 1) return { ok: false, error: "Choose the type of property." };
  if (!owner && d.budget_min && d.budget_max && d.budget_min > d.budget_max) return { ok: false, error: "The minimum budget is higher than the maximum." };

  const since = new Date(Date.now() - 86_400_000);
  const recent = await db.count(
    "SELECT COUNT(*) FROM client_activities WHERE actor_id = ? AND type = 'note' AND body LIKE 'Referred by partner%' AND created_at > ?",
    [partner.userId, since],
  );
  if (recent >= DAILY_LIMIT) return { ok: false, error: "You have sent a lot of leads today. Please try again tomorrow, or call us." };

  const partnerName = partner.name ?? partner.email;
  // Owners: one locality and the property's type. Seekers: what they want.
  const row = {
    name: d.name,
    phone,
    type: kind.type,
    desk: deskForClientType(kind.type, kind.listingType),
    source: "broker",
    listing_type: kind.listingType,
    property_types: d.property_types,
    localities: owner ? d.localities.split(",")[0].trim().slice(0, 80) : d.localities,
    bedrooms: d.bedrooms,
    budget_min: owner ? null : d.budget_min,
    budget_max: owner ? null : d.budget_max,
    notes: d.notes,
  };
  const summary = [
    kind.label,
    d.property_types.map(propertyTypeLabel).join(" / ") || null,
    d.bedrooms ? `${d.bedrooms} BHK` : null,
    row.budget_min && row.budget_max
      ? `${formatPrice(row.budget_min, kind.listingType)} – ${formatPrice(row.budget_max, kind.listingType)}`
      : row.budget_max
        ? `up to ${formatPrice(row.budget_max, kind.listingType)}`
        : row.budget_min
          ? `from ${formatPrice(row.budget_min, kind.listingType)}`
          : null,
    row.localities,
  ]
    .filter(Boolean)
    .join(" · ");

  const existing = await db.one<{ id: string; deleted_at: string | null }>("SELECT id, deleted_at FROM clients WHERE phone = ?", [phone]);
  let clientId = existing?.id ?? null;
  if (!clientId) {
    const newId = uuid();
    try {
      await db.insert("clients", { id: newId, ...row, status: "new", broker_id: partner.userId, created_by: partner.userId });
      clientId = newId;
    } catch (err) {
      // Someone else saved this number a moment ago (unique phone): treat it as already on file.
      const e = err as { errno?: number; code?: string };
      if (e.errno !== 1062 && e.code !== "ER_DUP_ENTRY") throw err;
      clientId = (await db.one<{ id: string }>("SELECT id FROM clients WHERE phone = ?", [phone]))?.id ?? null;
      if (!clientId) throw err;
    }
    if (clientId === newId) {
      await logClientActivity({ clientId, type: "note", body: `Referred by partner ${partnerName}: ${summary}`, actorId: partner.userId });
      // Desk + round-robin owner; a failure here must not lose the lead.
      await assignLead(clientId, { actorId: partner.userId }).catch((err) => console.error("[partner] assign failed", err));
      notifyNewLead(clientId);
      revalidatePath("/admin", "layout");
      return ACCEPTED;
    }
  }

  // Already on file: leave the client as it is and tell staff on its timeline. The partner
  // gets the same reply as for a new lead and the client does not appear in their list.
  // A lead in Trash comes back out, so the referral is seen (restoreFromTrash logs it).
  const restored = existing?.deleted_at ? (await restoreFromTrash([clientId!], partner.userId)).length > 0 : false;
  await logClientActivity({
    clientId: clientId!,
    type: "note",
    body: `Referred by partner ${partnerName} (number already on file${restored ? ", back from Trash" : ""}, not linked to them): ${summary}${d.notes ? `. Notes: ${d.notes.slice(0, 500)}` : ""}`,
    actorId: partner.userId,
  });
  if (restored) revalidatePath("/admin", "layout");
  return ACCEPTED;
}
