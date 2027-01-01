import "server-only";
import { db, uuid, type Db } from "./db";
import type { Staff } from "./auth";
import { assignLead } from "./assign";
import { clientDesk, isDesk, type Desk } from "./desks";
import { normalizeIndianPhone } from "./format";
import { notifyEnquiry, notifyNewLead } from "./push-events";
import { ENTRY_STAGE, isOpenStage, resolveStage, stageLabel, stagesFor } from "./lead-stages";
import { fitsClient, inPreferredLocality, NEW_MATCH_DAYS, type MatchListing } from "./match";
import { teamScopeSql } from "./team-scope";
import type { PropertyCategory } from "./routing-types";
import type { Client, ClientActivityType, ClientType, CustomFieldValue, ListingType, PropertyType } from "./types";

// CRM data rules. Admins see every client; an agent sees the clients assigned to them,
// plus (team managers / TLs) their team's clients (team-scope.ts). Every CRM page and
// action goes through clientScope / loadClientFor. Leads in Trash (deleted_at set) are
// left out everywhere unless a page asks for them (Trash).

/** WHERE fragment (alias `c`): the lead is not in Trash. Use it in any clients query that doesn't go through clientScope. */
export const NOT_DELETED = "c.deleted_at IS NULL";

/** NOT_DELETED for another alias. */
export function notDeleted(alias = "c") {
  return `${alias}.deleted_at IS NULL`;
}

/** WHERE fragment (on alias `c`) limiting clients to what this staff member may see. */
export function clientScope(staff: Staff, opts: { includeDeleted?: boolean } = {}): { sql: string; values: unknown[] } {
  const live = opts.includeDeleted ? "" : `${NOT_DELETED} AND `;
  if (staff.role === "admin") return { sql: opts.includeDeleted ? "1 = 1" : NOT_DELETED, values: [] };
  const team = teamScopeSql(staff);
  // Co-owners of a shared lead (lead routing, migration 026) see and work it too.
  const shared = "c.id IN (SELECT co.client_id FROM client_owners co WHERE co.user_id = ?)";
  return team
    ? { sql: `${live}(c.assigned_to = ? OR ${shared} OR ${team.sql})`, values: [staff.userId, staff.userId, ...team.values] }
    : { sql: `${live}(c.assigned_to = ? OR ${shared})`, values: [staff.userId, staff.userId] };
}

/** The client, if this staff member may see it (Trash only with includeDeleted). */
export async function loadClientFor(staff: Staff, clientId: string, opts: { includeDeleted?: boolean } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) return null;
  const scope = clientScope(staff, opts);
  return db.one<Client>(`SELECT c.* FROM clients c WHERE c.id = ? AND ${scope.sql}`, [clientId, ...scope.values]);
}

/** Activity types that count as staff contacting the lead (first_contact_at, last contact). */
export const CONTACT_ACTIVITY_TYPES: ClientActivityType[] = ["call", "whatsapp", "email", "meeting", "site_visit"];

export async function logClientActivity(
  entry: { clientId: string; type: ClientActivityType; body?: string | null; propertyId?: string | null; actorId?: string | null },
  tx: Db = db,
) {
  await tx.insert("client_activities", {
    id: uuid(),
    client_id: entry.clientId,
    type: entry.type,
    body: entry.body ?? null,
    property_id: entry.propertyId ?? null,
    actor_id: entry.actorId ?? null,
  });
  // Time to first contact (sales dashboard): the first contact a staff member logs.
  if (entry.actorId && CONTACT_ACTIVITY_TYPES.includes(entry.type)) {
    await tx.run("UPDATE clients SET first_contact_at = UTC_TIMESTAMP(3) WHERE id = ? AND first_contact_at IS NULL", [entry.clientId]);
  }
}

type StageClient = Pick<Client, "id" | "status" | "desk" | "type" | "listing_type">;

/**
 * Moves a lead to another stage of its desk, race-safe: only when it is still in the stage
 * the caller saw (`client.status`). Logs "From → To" on the timeline with the desk's labels.
 * Closing (won / lost) clears the follow-up; lost needs a reason. stage_changed_at and
 * client_stage_changes are kept by database triggers (migration 014).
 * Returns false when the stage is unknown on the desk or someone changed it meanwhile.
 */
export async function changeClientStage(
  client: StageClient,
  to: string,
  opts: { actorId?: string | null; lostReason?: string | null; note?: string | null; extra?: Record<string, unknown> } = {},
  tx: Db = db,
): Promise<boolean> {
  if (to === client.status) return false;
  const stages = await stagesFor(clientDesk(client));
  if (!stages.some((s) => s.key === to)) return false;
  const closing = !isOpenStage(to);
  const changed = await tx.update(
    "clients",
    {
      ...opts.extra,
      status: to,
      lost_reason: to === "lost" ? (opts.lostReason ?? null) : null,
      ...(closing ? { next_follow_up: null } : {}),
    },
    "id = ? AND status = ?",
    [client.id, client.status],
  );
  if (!changed) return false;
  if (opts.actorId) {
    // The trigger wrote the history row; record who moved it (sales dashboard by agent).
    await tx.run(
      "UPDATE client_stage_changes SET changed_by = ? WHERE client_id = ? AND to_stage = ? AND changed_by IS NULL ORDER BY id DESC LIMIT 1",
      [opts.actorId, client.id, to],
    );
  }
  const reason = to === "lost" && opts.lostReason ? ` (${opts.lostReason})` : "";
  await logClientActivity(
    {
      clientId: client.id,
      type: "status",
      body: `${stageLabel(stages, client.status)} → ${stageLabel(stages, to)}${reason}${opts.note ? `\n${opts.note}` : ""}`,
      actorId: opts.actorId ?? null,
    },
    tx,
  );
  return true;
}

/**
 * Automatic pipeline moves (a first call moves "new" to "contacted", a visit to
 * "site_visit"): only when the lead is still in one of `from` and its desk still has the
 * stage `to` (desks can delete or rename these stages). Race-safe like changeClientStage.
 */
export async function advanceStage(clientId: string, from: string[], to: string, actorId: string | null, tx: Db = db) {
  const c = await tx.one<StageClient>("SELECT id, status, desk, type, listing_type FROM clients WHERE id = ?", [clientId]);
  if (!c || !from.includes(c.status)) return false;
  return changeClientStage(c, to, { actorId }, tx);
}

/**
 * New-lead WhatsApp flow (lib/lead-matches): thank-you, matches for approval, staff alerts.
 * Runs after the response; loaded lazily because lead-matches imports this file.
 */
function leadArrivedLater(clientId: string, created: boolean) {
  void import("./lead-matches")
    .then((m) => m.inBackground("lead arrival", () => m.leadArrived(clientId, { created })))
    .catch((err) => console.error("[crm] lead-matches not loaded", err));
}

/** Brings a lead back out of Trash (a trashed number that enquires again). */
async function restoreFromTrash(clientId: string, why: string) {
  const restored = await db.run("UPDATE clients SET deleted_at = NULL, deleted_by = NULL WHERE id = ? AND deleted_at IS NOT NULL", [clientId]);
  if (restored.affectedRows) await logClientActivity({ clientId, type: "restore", body: why });
  return restored.affectedRows > 0;
}

/**
 * Website enquiry → CRM. Finds the client by phone (or creates one), links the
 * enquiry and adds it to the client's timeline. A closed client (won/lost) who
 * enquires again is reopened as "new".
 */
export async function recordEnquiryInCrm(e: {
  enquiryId: string;
  name: string;
  phone: string;
  message: string | null;
  propertyId: string;
  listingType: ListingType;
  /** When the visitor asked to see the property, if they did. */
  visitAt?: Date | null;
}) {
  try {
    // Phone numbers are unique across live and trashed leads: a trashed lead comes back.
    const existing = await db.one<{ id: string; status: string; property_id: string | null; deleted_at: string | null }>(
      "SELECT id, status, property_id, deleted_at FROM clients WHERE phone = ?",
      [e.phone],
    );
    if (existing?.deleted_at) await restoreFromTrash(existing.id, "Back from Trash: new website enquiry.");
    let clientId = existing?.id;
    if (!existing) {
      clientId = uuid();
      await db.insert("clients", {
        id: clientId,
        name: e.name,
        phone: e.phone,
        type: e.listingType === "rent" ? "tenant" : "buyer",
        status: "new",
        source: "website",
        listing_type: e.listingType,
        property_types: [],
        property_id: e.propertyId,
        last_contact_at: new Date(),
      });
    } else {
      await db.update(
        "clients",
        {
          last_contact_at: new Date(),
          ...(existing.property_id ? {} : { property_id: e.propertyId }),
          ...(existing.status === "won" || existing.status === "lost" ? { status: "new", lost_reason: null } : {}),
        },
        "id = ?",
        [existing.id],
      );
    }
    if (e.visitAt) {
      // Put the requested visit on the follow-up calendar, unless something earlier is already planned.
      await db.run("UPDATE clients SET next_follow_up = ? WHERE id = ? AND (next_follow_up IS NULL OR next_follow_up > ?)", [e.visitAt, clientId, e.visitAt]);
    }
    if (existing && (existing.status === "won" || existing.status === "lost")) {
      await logClientActivity({ clientId: clientId!, type: "status", body: `Reopened: a new enquiry arrived (${existing.status} → new).` });
    }
    await db.update("enquiries", { client_id: clientId }, "id = ?", [e.enquiryId]);
    await logClientActivity({ clientId: clientId!, type: "enquiry", body: e.message, propertyId: e.propertyId });
    // Desk + round-robin owner for the lead; a failure here must not unlink the enquiry.
    await assignLead(clientId!).catch((err) => console.error("[crm] assign failed", err));
    // Staff notification: a new (or reopened) lead, or an enquiry from a lead already open.
    if (!existing || existing.deleted_at || existing.status === "won" || existing.status === "lost") notifyNewLead(clientId!);
    else notifyEnquiry(clientId!, e.propertyId);
    if (e.visitAt) {
      // The time they picked becomes a visit request for Leads → Site visits.
      const owner = await db.one<{ assigned_to: string | null }>("SELECT assigned_to FROM clients WHERE id = ?", [clientId]);
      await db
        .insert("lead_visits", {
          id: uuid(),
          client_id: clientId,
          property_id: e.propertyId,
          enquiry_id: e.enquiryId,
          scheduled_at: e.visitAt,
          status: "requested",
          assigned_to: owner?.assigned_to ?? null,
        })
        .catch((err) => console.error("[crm] visit request failed", err));
    }
    leadArrivedLater(clientId!, !existing);
    return clientId!;
  } catch (err) {
    // The enquiry itself is already saved; the CRM link must never fail it.
    console.error("[crm] enquiry link failed", err);
    return null;
  }
}

/**
 * A requirement posted from the public site → CRM. A new number becomes a client with the
 * requirement filled in, so matching listings show at once. For a number already on file
 * only empty fields are filled: what staff recorded is never overwritten from a public
 * form. Either way the requirement goes on the timeline, and a closed client is reopened.
 */
export async function recordRequirementInCrm(e: {
  name: string;
  phone: string;
  listingType: ListingType;
  propertyTypes: string[];
  localities: string[];
  bedrooms: number | null;
  budgetMin: number | null;
  budgetMax: number | null;
  summary: string;
}) {
  const wanted = {
    listing_type: e.listingType,
    property_types: e.propertyTypes,
    localities: e.localities.join(", ").slice(0, 255) || null,
    bedrooms: e.bedrooms,
    budget_min: e.budgetMin,
    budget_max: e.budgetMax,
  };
  const existing = await db.one<Client>("SELECT * FROM clients WHERE phone = ?", [e.phone]);
  if (existing?.deleted_at) await restoreFromTrash(existing.id, "Back from Trash: posted a requirement.");
  let clientId = existing?.id;
  if (!existing) {
    clientId = uuid();
    await db.insert("clients", {
      id: clientId,
      name: e.name,
      phone: e.phone,
      type: e.listingType === "rent" ? "tenant" : "buyer",
      status: "new",
      source: "website",
      ...wanted,
      last_contact_at: new Date(),
    });
  } else {
    const fill: Record<string, unknown> = {};
    if (!existing.listing_type) fill.listing_type = wanted.listing_type;
    if (!existing.property_types?.length && wanted.property_types.length) fill.property_types = wanted.property_types;
    if (!existing.localities && wanted.localities) fill.localities = wanted.localities;
    if (!existing.bedrooms && wanted.bedrooms) fill.bedrooms = wanted.bedrooms;
    if (!existing.budget_min && !existing.budget_max) {
      if (wanted.budget_min) fill.budget_min = wanted.budget_min;
      if (wanted.budget_max) fill.budget_max = wanted.budget_max;
    }
    await db.update(
      "clients",
      {
        ...fill,
        last_contact_at: new Date(),
        ...(existing.status === "won" || existing.status === "lost" ? { status: "new", lost_reason: null } : {}),
      },
      "id = ?",
      [existing.id],
    );
  }
  if (existing && (existing.status === "won" || existing.status === "lost")) {
    await logClientActivity({ clientId: clientId!, type: "status", body: `Reopened: a new requirement arrived (${existing.status} → new).` });
  }
  await logClientActivity({ clientId: clientId!, type: "enquiry", body: e.summary });
  // Desk + round-robin owner for the lead; never fails the requirement.
  await assignLead(clientId!).catch((err) => console.error("[crm] assign failed", err));
  if (!existing || existing.status === "won" || existing.status === "lost") notifyNewLead(clientId!);
  leadArrivedLater(clientId!, !existing);
  return clientId!;
}

// ---------------------------------------------------------------------------
// Leads from integrations, imports and other automatic intake
// ---------------------------------------------------------------------------

/** A lead arriving from outside (webhook, Facebook / Instagram Lead Ads, CSV import…). */
export type LeadIntake = {
  name: string;
  /** Any Indian format; normalised to 91XXXXXXXXXX. */
  phone: string;
  email?: string | null;
  /** Default: tenant when listingType is rent, else buyer. */
  type?: ClientType | null;
  /** Fixed desk; null / omitted = the assigner decides from type and listing. */
  desk?: Desk | null;
  /** Stage key for a new lead (checked against the desk; unknown → "new"). */
  stage?: string | null;
  /** lead_sources key, e.g. "99acres", "facebook_ads". */
  source: string;
  integrationId?: number | null;
  /** Residential / commercial / plot (lead routing conditions). */
  propertyCategory?: PropertyCategory | null;
  /** Where exactly it came from: Facebook form, campaign, ad (lead routing conditions). */
  sourceMeta?: Record<string, string> | null;
  listingType?: ListingType | null;
  propertyTypes?: PropertyType[];
  localities?: string | null;
  bedrooms?: number | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
  propertyId?: string | null;
  /** Free text for the lead's notes on a new lead (not overwritten on a merge). */
  notes?: string | null;
  /** Values by lead_custom_fields.field_key; on a merge only keys not set yet are filled. */
  customFields?: Record<string, CustomFieldValue>;
  /** The timeline entry: what arrived (message, requirement, form answers). */
  message?: string | null;
  /** Timeline type for the arrival entry. Default "enquiry". */
  activityType?: ClientActivityType;
  /** Staff member who caused it (CSV import); null for automatic intake. */
  actorId?: string | null;
  /** Run lead assignment (rules, then desk round-robin). Default true. */
  assign?: boolean;
};

export type LeadIntakeResult =
  | { ok: true; clientId: string; created: boolean; restored: boolean; reopened: boolean }
  | { ok: false; error: "invalid_phone" | "invalid_name" | "failed" };

/**
 * Creates a lead, or merges into the one with the same phone number (live or in Trash).
 * A merge never overwrites what staff recorded: only empty fields are filled. A trashed
 * lead is restored; a closed (won / lost) one is reopened at "new". The arrival goes on
 * the timeline, then assignment runs (rules by source / integration, then the desk
 * round-robin). Never throws.
 */
export async function createOrMergeLead(input: LeadIntake, attempt = 0): Promise<LeadIntakeResult> {
  const phone = normalizeIndianPhone(input.phone ?? "");
  if (!phone) return { ok: false, error: "invalid_phone" };
  const name = (input.name ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (name.length < 1) return { ok: false, error: "invalid_name" };
  try {
    const listingType = input.listingType ?? null;
    const type: ClientType = input.type ?? (listingType === "rent" ? "tenant" : "buyer");
    const desk = isDesk(input.desk) ? input.desk : null;
    const wanted = {
      email: input.email?.trim().slice(0, 254) || null,
      listing_type: listingType,
      property_types: input.propertyTypes ?? [],
      localities: input.localities?.trim().slice(0, 255) || null,
      bedrooms: input.bedrooms ?? null,
      budget_min: input.budgetMin ?? null,
      budget_max: input.budgetMax ?? null,
      property_id: input.propertyId ?? null,
    };
    const existing = await db.one<Client>("SELECT * FROM clients WHERE phone = ?", [phone]);
    let clientId: string;
    let created = false;
    let restored = false;
    let reopened = false;

    if (!existing) {
      clientId = uuid();
      const stageDesk = desk ?? clientDesk({ desk: null, type, listing_type: listingType });
      try {
        await db.insert("clients", {
          id: clientId,
          name,
          phone,
          type,
          desk,
          status: await resolveStage(stageDesk, input.stage ?? ENTRY_STAGE),
          source: input.source,
          ...wanted,
          notes: input.notes?.slice(0, 4000) || null,
          custom_json: input.customFields && Object.keys(input.customFields).length ? input.customFields : null,
          integration_id: input.integrationId ?? null,
          property_category: input.propertyCategory ?? null,
          source_meta: input.sourceMeta && Object.keys(input.sourceMeta).length ? input.sourceMeta : null,
          created_by: input.actorId ?? null,
          last_contact_at: new Date(),
        });
      } catch (err) {
        // Two deliveries for the same new number at once: the other one won; merge into it.
        if ((err as { code?: string }).code === "ER_DUP_ENTRY" && attempt === 0) return createOrMergeLead(input, 1);
        throw err;
      }
      created = true;
    } else {
      clientId = existing.id;
      if (existing.deleted_at) restored = await restoreFromTrash(existing.id, "Back from Trash: a new lead arrived for this number.");
      const fill: Record<string, unknown> = {};
      if (!existing.email && wanted.email) fill.email = wanted.email;
      if (!existing.listing_type && wanted.listing_type) fill.listing_type = wanted.listing_type;
      if (!existing.property_types?.length && wanted.property_types.length) fill.property_types = wanted.property_types;
      if (!existing.localities && wanted.localities) fill.localities = wanted.localities;
      if (!existing.bedrooms && wanted.bedrooms) fill.bedrooms = wanted.bedrooms;
      if (!existing.budget_min && !existing.budget_max) {
        if (wanted.budget_min) fill.budget_min = wanted.budget_min;
        if (wanted.budget_max) fill.budget_max = wanted.budget_max;
      }
      if (!existing.property_id && wanted.property_id) fill.property_id = wanted.property_id;
      if (!existing.integration_id && input.integrationId) fill.integration_id = input.integrationId;
      if (!existing.property_category && input.propertyCategory) fill.property_category = input.propertyCategory;
      // Describes the latest arrival (routing of a reopened lead uses it).
      if (input.sourceMeta && Object.keys(input.sourceMeta).length) fill.source_meta = input.sourceMeta;
      if (input.customFields) {
        const current = existing.custom_json ?? {};
        const extra = Object.fromEntries(Object.entries(input.customFields).filter(([k]) => current[k] === undefined || current[k] === null || current[k] === ""));
        if (Object.keys(extra).length) fill.custom_json = { ...current, ...extra };
      }
      await db.update("clients", { ...fill, last_contact_at: new Date() }, "id = ?", [existing.id]);
      if (!isOpenStage(existing.status)) {
        // Reopen at the entry stage, only if nobody changed the stage meanwhile.
        reopened = (await db.update("clients", { status: ENTRY_STAGE, lost_reason: null }, "id = ? AND status = ?", [existing.id, existing.status])) > 0;
        if (reopened) await logClientActivity({ clientId, type: "status", body: `Reopened: a new lead arrived (${existing.status} → ${ENTRY_STAGE}).` });
      }
    }

    await logClientActivity({ clientId, type: input.activityType ?? "enquiry", body: input.message?.slice(0, 4000) || null, propertyId: input.propertyId ?? null, actorId: input.actorId ?? null });
    if (input.assign !== false) await assignLead(clientId, { actorId: input.actorId ?? null }).catch((err) => console.error("[crm] assign failed", err));
    // Automatic intake only (integrations, Lead Ads): not CSV imports or staff typing a lead in.
    if (!input.actorId) {
      leadArrivedLater(clientId, created);
      // Staff notification (not for CSV imports or leads staff type in themselves).
      if (created || restored || reopened) notifyNewLead(clientId);
    }
    return { ok: true, clientId, created, restored, reopened };
  } catch (err) {
    console.error("[crm] lead intake failed", err);
    return { ok: false, error: "failed" };
  }
}

export type MatchRow = {
  id: string;
  reference_no: string;
  title: string;
  price: number;
  listing_type: ListingType;
  locality: string;
  bedrooms: number | null;
  cover_path: string | null;
  approved_at: string | null;
};

/** Live listings that fit a buyer/tenant's requirements, best matches first. */
export async function matchingListings(c: Client, limit = 6) {
  if (c.type === "seller" || c.type === "landlord") return [];
  const where: string[] = [];
  const values: unknown[] = [];
  if (c.listing_type) {
    where.push("listing_type = ?");
    values.push(c.listing_type);
  }
  if (c.property_types?.length) {
    where.push("property_type IN (?)");
    values.push(c.property_types);
  }
  if (c.budget_max) {
    where.push("price <= ?");
    values.push(Math.round(c.budget_max * 1.1)); // a little headroom for negotiation
  }
  if (c.budget_min) {
    where.push("price >= ?");
    values.push(Math.round(c.budget_min * 0.8));
  }
  if (c.bedrooms) {
    where.push("(bedrooms IS NULL OR bedrooms >= ?)");
    values.push(c.bedrooms);
  }
  const localities = (c.localities ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);
  // Preferred localities rank first rather than excluding everything else.
  const rank = localities.length ? `(locality IN (?)) DESC,` : "";
  if (localities.length) values.push(localities);
  return db.all<MatchRow>(
    `SELECT id, reference_no, title, price, listing_type, locality, bedrooms, cover_path, approved_at FROM public_properties
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY ${rank} featured DESC, approved_at DESC LIMIT ?`,
    [...values, limit],
  );
}

// ---------------------------------------------------------------------------
// Listing → clients (the reverse of matchingListings). The rule lives in match.ts.
// ---------------------------------------------------------------------------

type LookingClient = Client & { agent_name: string | null };
type ListingForMatch = MatchRow & { property_type: PropertyType };

/** Clients still looking, within what this staff member may see (all of them when `staff` is omitted: admin pages only). */
function lookingClients(staff?: Staff) {
  const scope = staff ? clientScope(staff) : { sql: NOT_DELETED, values: [] };
  return db.all<LookingClient>(
    `SELECT c.*, u.name AS agent_name FROM clients c LEFT JOIN users u ON u.id = c.assigned_to
      WHERE ${scope.sql} AND c.status NOT IN ('won', 'lost') AND c.type NOT IN ('seller', 'landlord')
      ORDER BY c.updated_at DESC LIMIT 2000`,
    scope.values,
  );
}

/** "client:property" for every pair already on a timeline (shared, enquired about, visited…). */
async function contactedPairs(propertyIds: string[]) {
  if (!propertyIds.length) return new Set<string>();
  const rows = await db.all<{ client_id: string; property_id: string }>(
    "SELECT DISTINCT client_id, property_id FROM client_activities WHERE property_id IN (?)",
    [propertyIds],
  );
  return new Set(rows.map((r) => `${r.client_id}:${r.property_id}`));
}

export type NewMatch = { client: LookingClient; listing: ListingForMatch; preferred: boolean };

/**
 * Recently approved listings paired with the clients they suit, for the dashboard.
 * A pair drops off once that listing is on the client's timeline (shared, enquiry,
 * visit) or is already the listing they are interested in.
 */
export async function newMatchesFor(staff: Staff, now: number, limit = 6): Promise<{ rows: NewMatch[]; total: number }> {
  const listings = await db.all<ListingForMatch>(
    `SELECT id, reference_no, title, price, listing_type, property_type, locality, bedrooms, cover_path, approved_at
       FROM public_properties WHERE approved_at >= ? ORDER BY approved_at DESC LIMIT 100`,
    [new Date(now - NEW_MATCH_DAYS * 86_400_000)],
  );
  if (!listings.length) return { rows: [], total: 0 };

  const [clients, contacted] = await Promise.all([lookingClients(staff), contactedPairs(listings.map((l) => l.id))]);
  const pairs: NewMatch[] = [];
  for (const listing of listings) {
    const forMatch = { ...listing, price: Number(listing.price) };
    for (const client of clients) {
      if (client.property_id === listing.id || contacted.has(`${client.id}:${listing.id}`)) continue;
      if (fitsClient(client, forMatch)) pairs.push({ client, listing, preferred: inPreferredLocality(client, listing) });
    }
  }
  // Preferred-locality matches first; within each group the newest listing first (already the listing order).
  pairs.sort((a, b) => Number(b.preferred) - Number(a.preferred));
  return { rows: pairs.slice(0, limit), total: pairs.length };
}

export type ClientForListing = LookingClient & { preferred: boolean; contacted: boolean };

/** Every client a listing suits, the ones not yet told about it first. Admin pages only: not scoped to an agent. */
export async function matchingClientsFor(listing: MatchListing & { id: string }): Promise<ClientForListing[]> {
  const [clients, contacted] = await Promise.all([lookingClients(), contactedPairs([listing.id])]);
  const forMatch = { ...listing, price: Number(listing.price) };
  return clients
    .filter((c) => fitsClient(c, forMatch))
    .map((c) => ({
      ...c,
      preferred: inPreferredLocality(c, listing),
      contacted: c.property_id === listing.id || contacted.has(`${c.id}:${listing.id}`),
    }))
    .sort((a, b) => Number(a.contacted) - Number(b.contacted) || Number(b.preferred) - Number(a.preferred));
}

/** Active staff for assignment pickers. */
export function staffOptions() {
  return db.all<{ id: string; name: string | null; email: string | null; role: string; agent_type: string | null }>(
    "SELECT id, name, email, role, agent_type FROM users WHERE role IN ('admin', 'agent') AND is_active = 1 ORDER BY role, name",
  );
}
