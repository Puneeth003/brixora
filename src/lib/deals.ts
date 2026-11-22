import "server-only";
import { db, likeEscape } from "./db";
import { dealDeskFilter, type Desk } from "./desks";
import { isDealStatus, shareOf } from "./deal-constants";
import type { Deal, DealStatus, FeeStatus } from "./types";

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

const COMMISSION_SQL = `COUNT(*) AS deals, COALESCE(SUM(d.fee_amount), 0) AS fee, COALESCE(SUM(d.fee_received), 0) AS received,
  COALESCE(SUM(ROUND(d.fee_amount * COALESCE(d.agent_share_pct, 0) / 100)), 0) AS agent_share,
  COALESCE(SUM(CASE WHEN d.partner_id IS NOT NULL AND d.partner_paid = 0 THEN ROUND(d.fee_amount * COALESCE(d.partner_share_pct, 0) / 100) ELSE 0 END), 0) AS partner_owed`;

const num = (r: Record<string, unknown>, k: string) => Number(r[k]) || 0;

/** Deals closed on or after `since`, grouped by desk and by agent, plus the overall total. */
export async function commissionReport(since: Date) {
  type Raw = Record<string, unknown> & { k: string | null; label: string | null };
  const [byDesk, byAgent, total, owedNow] = await Promise.all([
    db.all<Raw>(`SELECT d.desk AS k, d.desk AS label, ${COMMISSION_SQL} FROM deals d WHERE d.status = 'closed' AND d.closed_at >= ? GROUP BY d.desk`, [since]),
    db.all<Raw>(
      `SELECT d.agent_id AS k, COALESCE(u.name, u.email) AS label, ${COMMISSION_SQL}
         FROM deals d LEFT JOIN users u ON u.id = d.agent_id
        WHERE d.status = 'closed' AND d.closed_at >= ?
        GROUP BY d.agent_id, label ORDER BY fee DESC`,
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
