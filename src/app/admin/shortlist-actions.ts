"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { db, transaction, uuid } from "@/lib/db";
import { randomToken } from "@/lib/crypto";
import { loadClientFor, logClientActivity } from "@/lib/crm";
import { SHORTLIST_DEFAULT_EXPIRY_DAYS, SHORTLIST_EXPIRY_DAYS, SHORTLIST_MAX_ITEMS, shortlistMessage, shortlistUrl } from "@/lib/lead-shortlist";
import { getSite } from "@/lib/site-settings";

// Lead shortlists from the client page (feature: shortlist). Every action re-checks the
// session and that this staff member may see the client (loadClientFor).

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

const createSchema = z.object({
  propertyIds: z.array(z.string().refine(isUuid)).min(1, "Tick at least one listing first.").max(SHORTLIST_MAX_ITEMS, `A shortlist can hold up to ${SHORTLIST_MAX_ITEMS} listings.`),
  title: z.string().trim().max(160).optional(),
  note: z.string().trim().max(1000).optional(),
  expiryDays: z.coerce.number().int(),
});

export type CreateShortlistResult = { ok: true; id: string; url: string; message: string; count: number; skipped: number } | { ok: false; error: string };

export async function createShortlist(
  clientId: string,
  input: { propertyIds: string[]; title?: string; note?: string; expiryDays?: number },
): Promise<CreateShortlistResult> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, clientId);
  if (!client) return { ok: false, error: "You can't share listings with this client." };

  const parsed = createSchema.safeParse({ ...input, expiryDays: input.expiryDays ?? SHORTLIST_DEFAULT_EXPIRY_DAYS });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const days = (SHORTLIST_EXPIRY_DAYS as readonly number[]).includes(parsed.data.expiryDays) ? parsed.data.expiryDays : SHORTLIST_DEFAULT_EXPIRY_DAYS;
  const wanted = [...new Set(parsed.data.propertyIds)];

  // Live listings only, read through the public view; keep the order they were ticked in.
  const live = await db.all<{ id: string }>("SELECT id FROM public_properties WHERE id IN (?)", [wanted]);
  const liveIds = new Set(live.map((r) => r.id));
  const ids = wanted.filter((id) => liveIds.has(id));
  if (!ids.length) return { ok: false, error: "None of those listings is live any more. Pick others and try again." };

  const id = uuid();
  const token = randomToken();
  try {
    await transaction(async (tx) => {
      await tx.run(
        `INSERT INTO lead_shortlists (id, token, client_id, created_by, title, note, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3) + INTERVAL ${days} DAY)`,
        [id, token, client.id, staff.userId, parsed.data.title || null, parsed.data.note || null],
      );
      for (const [i, propertyId] of ids.entries()) await tx.insert("lead_shortlist_items", { shortlist_id: id, property_id: propertyId, sort_order: i });
    });
  } catch (err) {
    console.error("[shortlist] create failed", err);
    return { ok: false, error: "Couldn't create the shortlist. Please try again." };
  }

  revalidatePath(`/admin/clients/${client.id}`);
  const url = shortlistUrl(token);
  const message = shortlistMessage(client.name, (await getSite()).name, url, ids.length);
  return { ok: true, id, url, message, count: ids.length, skipped: wanted.length - ids.length };
}

/** Loads a shortlist the staff member may act on (through its client). */
async function shortlistFor(shortlistId: string) {
  const staff = await requireStaff();
  if (!isUuid(shortlistId)) return null;
  const s = await db.one<{ id: string; client_id: string; title: string | null }>("SELECT id, client_id, title FROM lead_shortlists WHERE id = ?", [shortlistId]);
  if (!s) return null;
  const client = await loadClientFor(staff, s.client_id);
  return client ? { staff, client, shortlist: s } : null;
}

/** The agent copied the link or opened WhatsApp with it. Logged on the timeline the first time only. */
export async function markShortlistSent(shortlistId: string, via: "whatsapp" | "copy"): Promise<{ ok: boolean }> {
  const found = await shortlistFor(shortlistId);
  if (!found) return { ok: false };
  const { staff, client, shortlist } = found;
  // Conditional, so a double click or two tabs log "sent" once.
  const first = await db.run("UPDATE lead_shortlists SET sent_at = UTC_TIMESTAMP(3) WHERE id = ? AND sent_at IS NULL", [shortlist.id]);
  if (first.affectedRows === 1) {
    const count = await db.count("SELECT COUNT(*) FROM lead_shortlist_items WHERE shortlist_id = ?", [shortlist.id]);
    await logClientActivity({
      clientId: client.id,
      type: "shortlist",
      body: `${via === "whatsapp" ? "Sent on WhatsApp" : "Link copied to send"}: ${shortlist.title || "shortlist"} (${count} listing${count === 1 ? "" : "s"})`,
      actorId: staff.userId,
    });
    await db.update("clients", { last_contact_at: new Date() }, "id = ?", [client.id]);
    revalidatePath(`/admin/clients/${client.id}`);
  }
  return { ok: true };
}

/** Turns a link off now. The list stays on the client page. */
export async function endShortlist(shortlistId: string): Promise<{ ok: boolean }> {
  const found = await shortlistFor(shortlistId);
  if (!found) return { ok: false };
  await db.run("UPDATE lead_shortlists SET expires_at = UTC_TIMESTAMP(3) WHERE id = ? AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP(3))", [found.shortlist.id]);
  revalidatePath(`/admin/clients/${found.client.id}`);
  return { ok: true };
}
