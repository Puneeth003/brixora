import "server-only";
import { db, likeEscape } from "./db";
import { bestSuggestions, type ScoredListing } from "./match-score";
import type { Client, ClientStatus, ClientType, DealStatus, FeeStatus, ListingType, PropertyStatus, PropertyType } from "./types";

// Channel partner portal data (feature: partner). A partner is a user with role 'agent'
// and agent_type 'broker'. Everything a partner sees is limited to clients they referred
// (clients.broker_id = partner) and, for listings, to the public_properties view. Owner
// phone numbers and addresses never leave this module, and neither does a lead's full
// phone number (only the last four digits, so partners can tell their leads apart).

export const PARTNER_WHERE = "u.role = 'agent' AND u.agent_type = 'broker' AND u.deleted_at IS NULL";

/** SQL for a deal's partner commission in rupees (deals alias), matching PartnerDealRow.partner_amount. */
export const partnerAmountSql = (alias = "d") => `ROUND(${alias}.fee_amount * COALESCE(${alias}.partner_share_pct, 0) / 100)`;

const OPEN = "c.status NOT IN ('won', 'lost')";

// ---------------------------------------------------------------------------
// Labels shown to partners
// ---------------------------------------------------------------------------

/** Pipeline stages in plain words for partners, in order. */
export const PARTNER_STAGES: { value: ClientStatus; label: string; hint: string; color: string }[] = [
  { value: "new", label: "Received", hint: "We have your lead and will call them soon.", color: "bg-sky-100 text-sky-800" },
  { value: "contacted", label: "In touch", hint: "Our team has spoken to them.", color: "bg-indigo-100 text-indigo-800" },
  { value: "site_visit", label: "Site visits", hint: "They are visiting properties.", color: "bg-violet-100 text-violet-800" },
  { value: "negotiation", label: "Negotiating", hint: "Working out the price and terms.", color: "bg-amber-100 text-amber-800" },
  { value: "won", label: "Closed", hint: "The deal went through.", color: "bg-emerald-100 text-emerald-800" },
  { value: "lost", label: "Not going ahead", hint: "This one did not work out.", color: "bg-zinc-200 text-zinc-700" },
];

/**
 * Partner-facing stage. Stages are custom per desk now; a custom open stage the partner
 * list doesn't know reads as "In touch" (never the internal stage name).
 */
export const stageOf = (s: ClientStatus) => PARTNER_STAGES.find((x) => x.value === s) ?? (s === "new" ? PARTNER_STAGES[0] : PARTNER_STAGES[1]);

const LEAD_KIND: Record<ClientType, string> = {
  buyer: "Buyer",
  investor: "Buyer",
  tenant: "Tenant",
  seller: "Owner selling",
  landlord: "Owner renting out",
};
export const leadKind = (type: ClientType) => LEAD_KIND[type] ?? "Lead";

export const DEAL_STATUS_LABEL: Record<DealStatus, string> = { in_progress: "In progress", closed: "Closed", cancelled: "Cancelled" };
export const FEE_STATUS_LABEL: Record<FeeStatus, string> = { pending: "Not received yet", partly_paid: "Partly received", paid: "Received" };

/** "+91 ••••• •3210": enough to recognise one's own lead, not enough to reuse it. */
export const maskedPhone = (tail: string | null) => (tail ? `+91 ••••• •${tail}` : "—");

// ---------------------------------------------------------------------------
// Partner side: their own leads
// ---------------------------------------------------------------------------

/** A referred lead as a partner sees it: requirement and stage only, no internal notes or staff data. */
export type PartnerLeadRow = {
  id: string;
  name: string;
  phone_tail: string | null;
  type: ClientType;
  status: ClientStatus;
  listing_type: ListingType | null;
  property_types: PropertyType[];
  localities: string | null;
  bedrooms: number | null;
  budget_min: number | null;
  budget_max: number | null;
  created_at: string;
  updated_at: string;
};

const LEAD_COLUMNS = `c.id, c.name, RIGHT(c.phone, 4) AS phone_tail, c.type, c.status, c.listing_type, c.property_types, c.localities, c.bedrooms,
  c.budget_min, c.budget_max, c.created_at, c.updated_at`;

export type LeadFilter = "all" | "open" | "won" | "lost";
const FILTER_SQL: Record<LeadFilter, string> = { all: "1 = 1", open: OPEN, won: "c.status = 'won'", lost: "c.status = 'lost'" };

export async function partnerLeadCounts(partnerId: string) {
  const row = await db.one<Record<LeadFilter, number | string | null>>(
    `SELECT COUNT(*) AS \`all\`, COALESCE(SUM(${OPEN}), 0) AS open, COALESCE(SUM(c.status = 'won'), 0) AS won, COALESCE(SUM(c.status = 'lost'), 0) AS lost
       FROM clients c WHERE c.broker_id = ? AND c.deleted_at IS NULL`,
    [partnerId],
  );
  return { all: Number(row?.all ?? 0), open: Number(row?.open ?? 0), won: Number(row?.won ?? 0), lost: Number(row?.lost ?? 0) };
}

export async function partnerLeads(partnerId: string, opts: { filter?: LeadFilter; limit: number; offset?: number }) {
  return db.all<PartnerLeadRow>(
    `SELECT ${LEAD_COLUMNS} FROM clients c WHERE c.broker_id = ? AND c.deleted_at IS NULL AND ${FILTER_SQL[opts.filter ?? "all"]}
      ORDER BY c.created_at DESC, c.id LIMIT ? OFFSET ?`,
    [partnerId, opts.limit, opts.offset ?? 0],
  );
}

/** One of this partner's own leads, or null (also for anyone else's lead). */
export async function partnerLead(partnerId: string, clientId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) return null;
  return db.one<PartnerLeadRow>(`SELECT ${LEAD_COLUMNS} FROM clients c WHERE c.id = ? AND c.broker_id = ? AND c.deleted_at IS NULL`, [clientId, partnerId]);
}

/** A listing as shown to a partner: public_properties columns only. */
export type PartnerListing = {
  id: string;
  reference_no: string;
  title: string;
  price: number;
  listing_type: ListingType;
  property_type: PropertyType;
  locality: string;
  bedrooms: number | null;
  area_sqft: number | null;
  cover_path: string | null;
  verified_at: string | null;
};

export type SharedListing = PartnerListing & { how: string[]; at: string };

const HOW: Record<string, string> = { shortlist: "Sent on a shortlist", whatsapp: "Shared on WhatsApp", email: "Sent by email", site_visit: "Site visit" };

/**
 * Live listings our team has sent this lead (shortlists that were shared, listings shared on
 * WhatsApp / email, site visits), newest first. The caller must already have checked the lead
 * is the partner's own. Sold or hidden listings drop out, because only public_properties is read.
 */
export async function listingsSharedWith(clientId: string, limit = 24): Promise<SharedListing[]> {
  const rows = await db.all<PartnerListing & { how: string; at: string }>(
    `SELECT pp.id, pp.reference_no, pp.title, pp.price, pp.listing_type, pp.property_type, pp.locality, pp.bedrooms, pp.area_sqft,
            pp.cover_path, pp.verified_at, x.how, x.at
       FROM (
         SELECT i.property_id, 'shortlist' AS how, COALESCE(s.sent_at, s.first_viewed_at) AS at
           FROM lead_shortlist_items i JOIN lead_shortlists s ON s.id = i.shortlist_id
          WHERE s.client_id = ? AND (s.sent_at IS NOT NULL OR s.first_viewed_at IS NOT NULL)
         UNION ALL
         SELECT a.property_id, a.type AS how, a.created_at AS at
           FROM client_activities a
          WHERE a.client_id = ? AND a.property_id IS NOT NULL AND a.type IN ('whatsapp', 'email', 'site_visit', 'shortlist')
       ) x JOIN public_properties pp ON pp.id = x.property_id
      ORDER BY x.at DESC
      LIMIT 200`,
    [clientId, clientId],
  );
  const byId = new Map<string, SharedListing>();
  for (const { how, at, ...listing } of rows) {
    const label = HOW[how] ?? "Shared";
    const seen = byId.get(listing.id);
    if (seen) {
      if (!seen.how.includes(label)) seen.how.push(label);
    } else if (byId.size < limit) {
      byId.set(listing.id, { ...listing, how: [label], at });
    }
  }
  return [...byId.values()];
}

/** Ranked live listings that may suit this lead (buyers and tenants only). Public data only. */
export async function suggestionsFor(partnerId: string, clientId: string, limit = 6): Promise<ScoredListing[]> {
  const client = await db.one<Client>("SELECT * FROM clients WHERE id = ? AND broker_id = ? AND deleted_at IS NULL", [clientId, partnerId]);
  if (!client || client.type === "seller" || client.type === "landlord" || client.status === "won" || client.status === "lost") return [];
  try {
    return await bestSuggestions(client, { limit });
  } catch (err) {
    console.error("[partner] suggestions failed", err);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Commission
// ---------------------------------------------------------------------------

export type CommissionTotals = { earned: number; paid: number; due: number; expected: number; deals: number };

/** Totals over a partner's deals: due = closed and not yet paid out, expected = still in progress. */
export function commissionTotals(rows: { status: DealStatus; partner_paid: boolean; partner_amount: number }[]): CommissionTotals {
  const t: CommissionTotals = { earned: 0, paid: 0, due: 0, expected: 0, deals: 0 };
  for (const d of rows) {
    if (d.status === "cancelled") continue;
    t.deals++;
    const amt = Number(d.partner_amount) || 0;
    if (d.status === "in_progress") t.expected += amt;
    else {
      t.earned += amt;
      if (d.partner_paid) t.paid += amt;
      else t.due += amt;
    }
  }
  return t;
}

// ---------------------------------------------------------------------------
// Admin side: every partner
// ---------------------------------------------------------------------------

export type PartnerOverviewRow = {
  id: string;
  name: string | null;
  email: string | null;
  work_phone: string | null;
  company: string | null;
  is_active: boolean;
  has_password: boolean;
  commission_pct: number | null;
  created_at: string;
  last_seen: string | null;
  leads: number;
  open_leads: number;
  won: number;
  properties: number;
  deals: number;
  owed: number;
  paid: number;
  expected: number;
};

function overviewSelect() {
  const amt = partnerAmountSql("d");
  return `SELECT u.id, u.name, u.email, u.work_phone, u.company, u.is_active, (u.password_hash IS NOT NULL) AS has_password, u.commission_pct, u.created_at,
            (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
            (SELECT COUNT(*) FROM clients c WHERE c.broker_id = u.id AND c.deleted_at IS NULL) AS leads,
            (SELECT COUNT(*) FROM clients c WHERE c.broker_id = u.id AND c.deleted_at IS NULL AND ${OPEN}) AS open_leads,
            (SELECT COUNT(*) FROM clients c WHERE c.broker_id = u.id AND c.deleted_at IS NULL AND c.status = 'won') AS won,
            (SELECT COUNT(*) FROM properties p WHERE p.partner_id = u.id AND p.status <> 'draft') AS properties,
            (SELECT COUNT(*) FROM deals d WHERE d.partner_id = u.id AND d.status <> 'cancelled') AS deals,
            (SELECT COALESCE(SUM(${amt}), 0) FROM deals d WHERE d.partner_id = u.id AND d.status = 'closed' AND d.partner_paid = 0) AS owed,
            (SELECT COALESCE(SUM(${amt}), 0) FROM deals d WHERE d.partner_id = u.id AND d.status = 'closed' AND d.partner_paid = 1) AS paid,
            (SELECT COALESCE(SUM(${amt}), 0) FROM deals d WHERE d.partner_id = u.id AND d.status = 'in_progress') AS expected
       FROM users u`;
}

const num = <T extends PartnerOverviewRow>(r: T): T => ({
  ...r,
  leads: Number(r.leads),
  open_leads: Number(r.open_leads),
  won: Number(r.won),
  properties: Number(r.properties),
  deals: Number(r.deals),
  owed: Number(r.owed),
  paid: Number(r.paid),
  expected: Number(r.expected),
});

function searchWhere(q: string) {
  if (!q) return { sql: "1 = 1", values: [] as unknown[] };
  const like = `%${likeEscape(q)}%`;
  return { sql: "(u.name LIKE ? OR u.email LIKE ? OR u.company LIKE ? OR u.work_phone LIKE ?)", values: [like, like, like, like] };
}

/** Admin Partners page: partners with lead, conversion and commission figures. */
export async function partnersOverview(opts: { q?: string; tab?: "active" | "blocked" | "all"; limit: number; offset: number }) {
  const search = searchWhere(opts.q ?? "");
  const tab = opts.tab === "blocked" ? "u.is_active = 0" : opts.tab === "all" ? "1 = 1" : "u.is_active = 1";
  const where = `${PARTNER_WHERE} AND ${search.sql}`;
  const [rows, counts] = await Promise.all([
    db.all<PartnerOverviewRow>(
      `${overviewSelect()} WHERE ${where} AND ${tab}
        ORDER BY u.is_active DESC, owed DESC, leads DESC, COALESCE(u.name, u.email), u.id LIMIT ? OFFSET ?`,
      [...search.values, opts.limit, opts.offset],
    ),
    db.one<{ all: number | string; active: number | string | null; blocked: number | string | null }>(
      `SELECT COUNT(*) AS \`all\`, COALESCE(SUM(u.is_active = 1), 0) AS active, COALESCE(SUM(u.is_active = 0), 0) AS blocked FROM users u WHERE ${where}`,
      search.values,
    ),
  ]);
  return {
    rows: rows.map(num),
    counts: { all: Number(counts?.all ?? 0), active: Number(counts?.active ?? 0), blocked: Number(counts?.blocked ?? 0) },
  };
}

/** Programme-wide totals for the Partners page stat tiles. */
export async function partnerProgrammeTotals() {
  const amt = partnerAmountSql("d");
  const row = await db.one<Record<string, number | string | null>>(
    `SELECT (SELECT COUNT(*) FROM users u WHERE ${PARTNER_WHERE} AND u.is_active = 1) AS partners,
            (SELECT COUNT(*) FROM clients c JOIN users u ON u.id = c.broker_id WHERE ${PARTNER_WHERE} AND c.deleted_at IS NULL) AS leads,
            (SELECT COUNT(*) FROM clients c JOIN users u ON u.id = c.broker_id WHERE ${PARTNER_WHERE} AND c.deleted_at IS NULL AND c.status = 'won') AS won,
            (SELECT COUNT(*) FROM properties p JOIN users u ON u.id = p.partner_id WHERE ${PARTNER_WHERE} AND p.status <> 'draft') AS properties,
            (SELECT COALESCE(SUM(${amt}), 0) FROM deals d WHERE d.partner_id IS NOT NULL AND d.status = 'closed' AND d.partner_paid = 1) AS paid,
            (SELECT COALESCE(SUM(${amt}), 0) FROM deals d WHERE d.partner_id IS NOT NULL AND d.status = 'closed' AND d.partner_paid = 0) AS owed`,
  );
  return {
    partners: Number(row?.partners ?? 0),
    leads: Number(row?.leads ?? 0),
    won: Number(row?.won ?? 0),
    properties: Number(row?.properties ?? 0),
    paid: Number(row?.paid ?? 0),
    owed: Number(row?.owed ?? 0),
  };
}

/** One partner for the admin detail page, or null when the id is not a partner. */
export async function partnerOverview(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const row = await db.one<PartnerOverviewRow>(`${overviewSelect()} WHERE u.id = ? AND ${PARTNER_WHERE}`, [id]);
  return row ? num(row) : null;
}

/** Admin view of a partner's referred clients (full CRM link, assigned agent). */
export async function partnerClientsForAdmin(partnerId: string, limit: number, offset: number) {
  return db.all<{
    id: string;
    name: string;
    type: ClientType;
    desk: Client["desk"];
    status: ClientStatus;
    localities: string | null;
    created_at: string;
    agent_name: string | null;
  }>(
    `SELECT c.id, c.name, c.type, c.desk, c.status, c.localities, c.created_at, a.name AS agent_name
       FROM clients c LEFT JOIN users a ON a.id = c.assigned_to
      WHERE c.broker_id = ? AND c.deleted_at IS NULL ORDER BY c.created_at DESC, c.id LIMIT ? OFFSET ?`,
    [partnerId, limit, offset],
  );
}

/** "40%" conversion text; "—" before there is anything to convert. */
export function conversionRate(won: number, leads: number) {
  return leads > 0 ? `${Math.round((won / leads) * 100)}%` : "—";
}

// ---------------------------------------------------------------------------
// Properties a partner submitted (properties.partner_id)
// ---------------------------------------------------------------------------

/** A property a partner gave us, as they (and the admin partner page) see it. No owner data. */
export type PartnerPropertyRow = {
  id: string;
  reference_no: string;
  title: string;
  listing_type: ListingType;
  locality: string | null;
  price: number;
  status: PropertyStatus;
  created_at: string;
};

/** Properties a partner submitted, newest first (unfinished drafts left out). */
export async function partnerProperties(partnerId: string, limit = 100, offset = 0) {
  if (!/^[0-9a-f-]{36}$/i.test(partnerId)) return { rows: [] as PartnerPropertyRow[], total: 0 };
  const [rows, total] = await Promise.all([
    db.all<PartnerPropertyRow>(
      `SELECT id, reference_no, title, listing_type, locality, price, status, created_at FROM properties
        WHERE partner_id = ? AND status <> 'draft' ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
      [partnerId, limit, offset],
    ),
    db.count("SELECT COUNT(*) FROM properties WHERE partner_id = ? AND status <> 'draft'", [partnerId]),
  ]);
  return { rows: rows.map((r) => ({ ...r, price: Number(r.price) })), total };
}
