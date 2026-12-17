import "server-only";
import { db, likeEscape } from "./db";
import { dealDeskFilter, type Desk } from "./desks";
import { isDealStatus, shareOf } from "./deal-constants";
import { periodSql, type Period } from "./deal-period";
import { PARTNER_WHERE } from "./partner";
import type { Deal, DealStaff, DealStatus, FeeStatus } from "./types";

export { DEAL_STATUSES, FEE_STATUSES, isDealStatus, shareOf } from "./deal-constants";

// Deals & commission. A deal records the brokerage fee on a sale or rental, and the shares
// owed to the agent and the channel partner who brought the client. Admin pages only,
// except partnerDeals(), which the partner portal reads (never any owner data).

/** SQL for the fee status from fee_amount and fee_received (deals alias, or bare columns). */
export function feeStatusSql(alias = "") {
  const a = alias ? `${alias}.` : "";
  return `CASE WHEN ${a}fee_received <= 0 THEN 'pending' WHEN ${a}fee_received >= ${a}fee_amount THEN 'paid' ELSE 'partly_paid' END`;
}

/** A deal with the names shown next to it in the admin pages. */
export type DealRow = Deal & {
  client_name: string | null;
  client_phone: string | null;
  client_status: string | null;
  reference_no: string | null;
  property_title: string | null;
  property_status: string | null;
  agent_name: string | null;
  partner_name: string | null;
};

const DEAL_SELECT = `SELECT d.*, c.name AS client_name, c.phone AS client_phone, c.status AS client_status,
        p.reference_no, p.title AS property_title, p.status AS property_status,
        COALESCE(a.name, a.email) AS agent_name, COALESCE(b.name, b.email) AS partner_name
   FROM deals d
   LEFT JOIN clients c ON c.id = d.client_id
   LEFT JOIN properties p ON p.id = d.property_id
   LEFT JOIN users a ON a.id = d.agent_id
   LEFT JOIN users b ON b.id = d.partner_id`;

export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

export async function getDeal(id: string) {
  if (!isUuid(id)) return null;
  return db.one<DealRow>(`${DEAL_SELECT} WHERE d.id = ?`, [id]);
}

function listWhere(opts: { desk: Desk | null; status?: DealStatus; q?: string }) {
  const desk = dealDeskFilter(opts.desk, "d");
  const where = [desk.sql];
  const values: unknown[] = [...desk.values];
  if (opts.status) {
    where.push("d.status = ?");
    values.push(opts.status);
  }
  if (opts.q) {
    const like = `%${likeEscape(opts.q)}%`;
    where.push("(d.title LIKE ? OR c.name LIKE ? OR p.reference_no LIKE ? OR p.title LIKE ?)");
    values.push(like, like, like, like);
  }
  return { sql: where.join(" AND "), values };
}

/** One page of deals on a desk (null = all desks), newest first (closed: latest closing first). */
export async function listDeals(opts: { desk: Desk | null; status: DealStatus; q?: string; page: number; perPage: number }) {
  const w = listWhere(opts);
  const order = opts.status === "closed" ? "d.closed_at DESC, d.created_at DESC" : "d.updated_at DESC";
  const joins = "FROM deals d LEFT JOIN clients c ON c.id = d.client_id LEFT JOIN properties p ON p.id = d.property_id";
  const [rows, total] = await Promise.all([
    db.all<DealRow>(`${DEAL_SELECT} WHERE ${w.sql} ORDER BY ${order} LIMIT ? OFFSET ?`, [...w.values, opts.perPage, (opts.page - 1) * opts.perPage]),
    db.count(`SELECT COUNT(*) ${joins} WHERE ${w.sql}`, w.values),
  ]);
  return { rows, total };
}

export type DealTotals = { n: number; value: number; fee: number; received: number; partner_owed: number };

// Partner commission is only owed once the deal has closed: in-progress and cancelled deals owe nothing.
const TOTALS_SQL = `COUNT(*) AS n, COALESCE(SUM(d.deal_value), 0) AS value, COALESCE(SUM(d.fee_amount), 0) AS fee,
  COALESCE(SUM(d.fee_received), 0) AS received,
  COALESCE(SUM(CASE WHEN d.status = 'closed' AND d.partner_id IS NOT NULL AND d.partner_paid = 0 THEN ROUND(d.fee_amount * COALESCE(d.partner_share_pct, 0) / 100) ELSE 0 END), 0) AS partner_owed`;

/** Count and money totals per status on a desk, for the tabs and the stat tiles. */
export async function dealTotalsByStatus(desk: Desk | null, q?: string): Promise<Record<DealStatus, DealTotals>> {
  const w = listWhere({ desk, q });
  const rows = await db.all<DealTotals & { status: DealStatus }>(
    `SELECT d.status, ${TOTALS_SQL} FROM deals d LEFT JOIN clients c ON c.id = d.client_id LEFT JOIN properties p ON p.id = d.property_id
      WHERE ${w.sql} GROUP BY d.status`,
    w.values,
  );
  const empty = (): DealTotals => ({ n: 0, value: 0, fee: 0, received: 0, partner_owed: 0 });
  const out: Record<DealStatus, DealTotals> = { in_progress: empty(), closed: empty(), cancelled: empty() };
  for (const r of rows) out[r.status] = { n: Number(r.n), value: Number(r.value), fee: Number(r.fee), received: Number(r.received), partner_owed: Number(r.partner_owed) };
  return out;
}

/** The client's deal to show on their page: the one in progress, else the latest closed one. */
export function currentDealForClient(clientId: string) {
  return db.one<Pick<Deal, "id" | "title" | "status" | "closed_at">>(
    `SELECT id, title, status, closed_at FROM deals
      WHERE client_id = ? AND status IN ('in_progress', 'closed')
      ORDER BY status = 'in_progress' DESC, COALESCE(closed_at, created_at) DESC LIMIT 1`,
    [clientId],
  );
}

// ---------------------------------------------------------------------------
// Commission report (/admin/reports)
// ---------------------------------------------------------------------------

export type CommissionRow = {
  key: string;
  label: string;
  deals: number;
  fee: number;
  received: number;
  agent_share: number;
  partner_owed: number;
};

/** A deal's staff shares in rupees together (deals alias d). */
export const STAFF_TOTAL_SQL = "(SELECT COALESCE(SUM(ROUND(d.fee_amount * COALESCE(ds.share_pct, 0) / 100)), 0) FROM deal_staff ds WHERE ds.deal_id = d.id)";
/** A deal's partner share in rupees (deals alias d). */
const PARTNER_SHARE_SQL = "(CASE WHEN d.partner_id IS NOT NULL THEN ROUND(d.fee_amount * COALESCE(d.partner_share_pct, 0) / 100) ELSE 0 END)";

const COMMISSION_SQL = `COUNT(*) AS deals, COALESCE(SUM(d.fee_amount), 0) AS fee, COALESCE(SUM(d.fee_received), 0) AS received,
  COALESCE(SUM(${STAFF_TOTAL_SQL}), 0) AS agent_share,
  COALESCE(SUM(CASE WHEN d.partner_id IS NOT NULL AND d.partner_paid = 0 THEN ROUND(d.fee_amount * COALESCE(d.partner_share_pct, 0) / 100) ELSE 0 END), 0) AS partner_owed`;

const num = (r: Record<string, unknown>, k: string) => Number(r[k]) || 0;

/** Deals closed on or after `since`, grouped by desk and by agent, plus the overall total. */
export async function commissionReport(since: Date) {
  type Raw = Record<string, unknown> & { k: string | null; label: string | null };
  const [byDesk, byAgent, total, owedNow] = await Promise.all([
    db.all<Raw>(`SELECT d.desk AS k, d.desk AS label, ${COMMISSION_SQL} FROM deals d WHERE d.status = 'closed' AND d.closed_at >= ? GROUP BY d.desk`, [since]),
    // Per staff member: the deals they were on, the fee of those deals and their own share.
    db.all<Raw>(
      `SELECT ds.user_id AS k, COALESCE(u.name, u.email) AS label, COUNT(*) AS deals, COALESCE(SUM(d.fee_amount), 0) AS fee,
              COALESCE(SUM(d.fee_received), 0) AS received,
              COALESCE(SUM(ROUND(d.fee_amount * COALESCE(ds.share_pct, 0) / 100)), 0) AS agent_share,
              COALESCE(SUM(CASE WHEN d.partner_id IS NOT NULL AND d.partner_paid = 0 THEN ROUND(d.fee_amount * COALESCE(d.partner_share_pct, 0) / 100) ELSE 0 END), 0) AS partner_owed
         FROM deal_staff ds JOIN deals d ON d.id = ds.deal_id LEFT JOIN users u ON u.id = ds.user_id
        WHERE d.status = 'closed' AND d.closed_at >= ?
        GROUP BY ds.user_id, label ORDER BY fee DESC`,
      [since],
    ),
    db.one<Raw>(`SELECT 'all' AS k, 'All' AS label, ${COMMISSION_SQL} FROM deals d WHERE d.status = 'closed' AND d.closed_at >= ?`, [since]),
    // Everything still owed, whenever the deal closed: unpaid fees and unpaid partner shares.
    db.one<{ fee_due: number; partner_owed: number }>(
      `SELECT COALESCE(SUM(GREATEST(d.fee_amount - d.fee_received, 0)), 0) AS fee_due,
              COALESCE(SUM(CASE WHEN d.partner_id IS NOT NULL AND d.partner_paid = 0 THEN ROUND(d.fee_amount * COALESCE(d.partner_share_pct, 0) / 100) ELSE 0 END), 0) AS partner_owed
         FROM deals d WHERE d.status = 'closed'`,
    ),
  ]);
  const toRow = (r: Raw, fallback: string): CommissionRow => ({
    key: r.k ?? "none",
    label: r.label ?? fallback,
    deals: num(r, "deals"),
    fee: num(r, "fee"),
    received: num(r, "received"),
    agent_share: num(r, "agent_share"),
    partner_owed: num(r, "partner_owed"),
  });
  return {
    byDesk: byDesk.map((r) => toRow(r, "—")),
    byAgent: byAgent.map((r) => toRow(r, "No agent")),
    total: total ? toRow(total, "All") : null,
    feeDueNow: Number(owedNow?.fee_due) || 0,
    partnerOwedNow: Number(owedNow?.partner_owed) || 0,
  };
}

// ---------------------------------------------------------------------------
// Partner portal
// ---------------------------------------------------------------------------

/** What a channel partner may see of a deal: no owner data, no other partner's numbers. */
export type PartnerDealRow = Pick<Deal, "id" | "title" | "deal_type" | "deal_value" | "status" | "closed_at" | "partner_share_pct" | "partner_paid"> & {
  /** The client's name (their own referred lead). */
  client_name: string | null;
  /** Public reference of the listing, if any. */
  reference_no: string | null;
  /** Partner's commission in rupees: fee_amount × partner_share_pct / 100. */
  partner_amount: number;
  fee_status: FeeStatus;
};

/** Deals linked to this partner (deals.partner_id), newest first. */
export async function partnerDeals(partnerId: string, opts: { status?: DealStatus } = {}): Promise<PartnerDealRow[]> {
  if (!isUuid(partnerId)) return [];
  const status = opts.status && isDealStatus(opts.status) ? opts.status : null;
  // Only the listing's reference number is read (it stays printed on the partner's papers
  // after the listing is sold and leaves public_properties); never the owner, phone or address.
  // The client's name only when the partner referred that client.
  const rows = await db.all<Omit<PartnerDealRow, "partner_amount"> & { fee_amount: number }>(
    `SELECT d.id, d.title, d.deal_type, d.deal_value, d.status, d.closed_at, d.partner_share_pct, d.partner_paid, d.fee_status, d.fee_amount,
            CASE WHEN c.broker_id = d.partner_id THEN c.name END AS client_name, p.reference_no
       FROM deals d
       LEFT JOIN clients c ON c.id = d.client_id
       LEFT JOIN properties p ON p.id = d.property_id
      WHERE d.partner_id = ? ${status ? "AND d.status = ?" : ""}
      ORDER BY COALESCE(d.closed_at, d.created_at) DESC
      LIMIT 500`,
    status ? [partnerId, status] : [partnerId],
  );
  return rows.map(({ fee_amount, ...r }) => ({ ...r, partner_amount: shareOf(Number(fee_amount) || 0, r.partner_share_pct) }));
}

// ---------------------------------------------------------------------------
// Staff on a deal (deal_staff)
// ---------------------------------------------------------------------------

export type DealStaffRow = DealStaff & { name: string; is_active: boolean };

/** The staff on a deal, in the order they were added. */
export async function dealStaff(dealId: string): Promise<DealStaffRow[]> {
  if (!isUuid(dealId)) return [];
  const rows = await db.all<DealStaffRow>(
    `SELECT ds.*, COALESCE(u.name, u.email, 'Staff') AS name, u.is_active
       FROM deal_staff ds JOIN users u ON u.id = ds.user_id
      WHERE ds.deal_id = ? ORDER BY ds.sort, ds.created_at`,
    [dealId],
  );
  return rows.map((r) => ({ ...r, share_pct: r.share_pct === null ? null : Number(r.share_pct), paid: Boolean(r.paid), is_active: Boolean(r.is_active) }));
}

/** Staff names per deal for a list of deals ("Asha, Ravi"). */
export async function staffNamesFor(dealIds: string[]) {
  const out = new Map<string, string[]>();
  if (!dealIds.length) return out;
  const rows = await db.all<{ deal_id: string; name: string }>(
    `SELECT ds.deal_id, COALESCE(u.name, u.email, 'Staff') AS name FROM deal_staff ds JOIN users u ON u.id = ds.user_id
      WHERE ds.deal_id IN (?) ORDER BY ds.sort, ds.created_at`,
    [dealIds],
  );
  for (const r of rows) out.set(r.deal_id, [...(out.get(r.deal_id) ?? []), r.name]);
  return out;
}

// ---------------------------------------------------------------------------
// Money view (/admin/deals): what came in, who earned what, what is still owed
// ---------------------------------------------------------------------------

export type MoneySummary = {
  /** Deals closed in the period and their money. */
  closed: number;
  value: number;
  fee: number;
  received: number;
  staff: number;
  partner: number;
  /** Fee minus staff and partner shares: what the company keeps. */
  ours: number;
  /** Deals in progress now (any start date) and the fee they should bring. */
  open: number;
  openFee: number;
  /** Still owed now, whenever the deal closed. */
  feeToCollect: number;
  staffOwed: number;
  partnerOwed: number;
  /** People who closed at least one deal in the period. */
  staffWhoClosed: number;
  partnersWhoClosed: number;
};

export type StaffEarning = { id: string; name: string; deals: number; fee: number; earned: number; paid: number; owed: number };
export type PartnerEarning = {
  id: string;
  name: string;
  company: string | null;
  leads: number;
  won: number;
  properties: number;
  deals: number;
  fee: number;
  earned: number;
  paid: number;
  owed: number;
};

const n = (v: unknown) => Number(v) || 0;

/** Totals for the money cards: deals closed in the period, the pipeline, and what is owed now. */
export async function moneySummary(desk: Desk | null, period: Pick<Period, "from" | "to">): Promise<MoneySummary> {
  const d = dealDeskFilter(desk, "d");
  const when = periodSql("d.closed_at", period);
  const [closed, open, owed, people] = await Promise.all([
    db.one<Record<string, unknown>>(
      `SELECT COUNT(*) AS closed, COALESCE(SUM(d.deal_value), 0) AS value, COALESCE(SUM(d.fee_amount), 0) AS fee,
              COALESCE(SUM(d.fee_received), 0) AS received, COALESCE(SUM(${STAFF_TOTAL_SQL}), 0) AS staff,
              COALESCE(SUM(${PARTNER_SHARE_SQL}), 0) AS partner
         FROM deals d WHERE d.status = 'closed' AND ${d.sql} AND ${when.sql}`,
      [...d.values, ...when.values],
    ),
    db.one<Record<string, unknown>>(`SELECT COUNT(*) AS open, COALESCE(SUM(d.fee_amount), 0) AS fee FROM deals d WHERE d.status = 'in_progress' AND ${d.sql}`, d.values),
    db.one<Record<string, unknown>>(
      `SELECT COALESCE(SUM(GREATEST(d.fee_amount - d.fee_received, 0)), 0) AS fee_due,
              COALESCE(SUM(CASE WHEN d.partner_paid = 0 THEN ${PARTNER_SHARE_SQL} ELSE 0 END), 0) AS partner_owed,
              COALESCE(SUM((SELECT COALESCE(SUM(ROUND(d.fee_amount * COALESCE(ds.share_pct, 0) / 100)), 0) FROM deal_staff ds WHERE ds.deal_id = d.id AND ds.paid = 0)), 0) AS staff_owed
         FROM deals d WHERE d.status = 'closed' AND ${d.sql}`,
      d.values,
    ),
    db.one<Record<string, unknown>>(
      `SELECT (SELECT COUNT(DISTINCT ds.user_id) FROM deal_staff ds JOIN deals d ON d.id = ds.deal_id WHERE d.status = 'closed' AND ${d.sql} AND ${when.sql}) AS staff,
              (SELECT COUNT(DISTINCT d.partner_id) FROM deals d WHERE d.status = 'closed' AND d.partner_id IS NOT NULL AND ${d.sql} AND ${when.sql}) AS partners`,
      [...d.values, ...when.values, ...d.values, ...when.values],
    ),
  ]);
  const fee = n(closed?.fee);
  const staff = n(closed?.staff);
  const partner = n(closed?.partner);
  return {
    closed: n(closed?.closed),
    value: n(closed?.value),
    fee,
    received: n(closed?.received),
    staff,
    partner,
    ours: Math.max(0, fee - staff - partner),
    open: n(open?.open),
    openFee: n(open?.fee),
    feeToCollect: n(owed?.fee_due),
    staffOwed: n(owed?.staff_owed),
    partnerOwed: n(owed?.partner_owed),
    staffWhoClosed: n(people?.staff),
    partnersWhoClosed: n(people?.partners),
  };
}

/** Each staff member's deals closed in the period, the fee of those deals and their share (paid / owed). */
export async function staffEarnings(desk: Desk | null, period: Pick<Period, "from" | "to">): Promise<StaffEarning[]> {
  const d = dealDeskFilter(desk, "d");
  const when = periodSql("d.closed_at", period);
  const share = "ROUND(d.fee_amount * COALESCE(ds.share_pct, 0) / 100)";
  const rows = await db.all<Record<string, unknown>>(
    `SELECT ds.user_id AS id, COALESCE(u.name, u.email, 'Staff') AS name, COUNT(*) AS deals, COALESCE(SUM(d.fee_amount), 0) AS fee,
            COALESCE(SUM(${share}), 0) AS earned, COALESCE(SUM(CASE WHEN ds.paid = 1 THEN ${share} ELSE 0 END), 0) AS paid
       FROM deal_staff ds JOIN deals d ON d.id = ds.deal_id JOIN users u ON u.id = ds.user_id
      WHERE d.status = 'closed' AND ${d.sql} AND ${when.sql}
      GROUP BY ds.user_id, name ORDER BY earned DESC, fee DESC, name`,
    [...d.values, ...when.values],
  );
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), deals: n(r.deals), fee: n(r.fee), earned: n(r.earned), paid: n(r.paid), owed: Math.max(0, n(r.earned) - n(r.paid)) }));
}

/**
 * Each partner's work in the period: leads referred, how many of those were won, properties
 * submitted, and deals closed with their share (paid / owed). Partners with nothing in the
 * period are left out.
 */
export async function partnerEarnings(desk: Desk | null, period: Pick<Period, "from" | "to">): Promise<PartnerEarning[]> {
  const d = dealDeskFilter(desk, "d");
  const dealWhen = periodSql("d.closed_at", period);
  const leadWhen = periodSql("c.created_at", period);
  const propWhen = periodSql("p.created_at", period);
  const share = "ROUND(d.fee_amount * COALESCE(d.partner_share_pct, 0) / 100)";
  const rows = await db.all<Record<string, unknown>>(
    `SELECT u.id, COALESCE(u.name, u.email, 'Partner') AS name, u.company,
            (SELECT COUNT(*) FROM clients c WHERE c.broker_id = u.id AND c.deleted_at IS NULL AND ${leadWhen.sql}) AS leads,
            (SELECT COUNT(*) FROM clients c WHERE c.broker_id = u.id AND c.deleted_at IS NULL AND c.status = 'won' AND ${leadWhen.sql}) AS won,
            (SELECT COUNT(*) FROM properties p WHERE p.partner_id = u.id AND p.status <> 'draft' AND ${propWhen.sql}) AS properties,
            x.deals, x.fee, x.earned, x.paid
       FROM users u
       LEFT JOIN (
         SELECT d.partner_id, COUNT(*) AS deals, SUM(d.fee_amount) AS fee, SUM(${share}) AS earned,
                SUM(CASE WHEN d.partner_paid = 1 THEN ${share} ELSE 0 END) AS paid
           FROM deals d WHERE d.status = 'closed' AND d.partner_id IS NOT NULL AND ${d.sql} AND ${dealWhen.sql}
          GROUP BY d.partner_id
       ) x ON x.partner_id = u.id
      WHERE ${PARTNER_WHERE}`,
    [...leadWhen.values, ...leadWhen.values, ...propWhen.values, ...d.values, ...dealWhen.values],
  );
  return rows
    .map((r) => ({
      id: String(r.id),
      name: String(r.name),
      company: (r.company as string | null) ?? null,
      leads: n(r.leads),
      won: n(r.won),
      properties: n(r.properties),
      deals: n(r.deals),
      fee: n(r.fee),
      earned: n(r.earned),
      paid: n(r.paid),
      owed: Math.max(0, n(r.earned) - n(r.paid)),
    }))
    .filter((r) => r.leads || r.properties || r.deals)
    .sort((a, b) => b.earned - a.earned || b.deals - a.deals || b.leads - a.leads || a.name.localeCompare(b.name));
}
