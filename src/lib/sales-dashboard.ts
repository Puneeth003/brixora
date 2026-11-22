import "server-only";
import type { Staff } from "./auth";
import { clientScope } from "./crm";
import { db } from "./db";
import { clientDeskExpr, clientDeskFilter, dealDeskFilter, stageChangeDeskFilter, type Desk, type SqlFilter } from "./desks";
import { allSources, sourceLabel } from "./lead-sources";
import { findStage, openStages, slaOverHours, stageMap, stagesForLeadView, type LeadStage } from "./lead-stages";
import { CHANGE_AGENT, CHANGED_LEAD, STAGE_CHANGES_FROM } from "./lead-wins";
import { teamScopeSql } from "./team-scope";

// Leads → Sales dashboard (feature: sales dashboard). Every number is limited to what
// the viewer may see: admins everything, team managers / TLs their team, agents their
// own leads (clientScope), and to the desk being viewed (clientDeskFilter; the Sale view
// is the whole sale side, sale + buy desks, for leads, wins and deals alike). Leads in
// Trash never count; a lead deleted forever keeps its wins (stage history, lead-wins.ts)
// in the admin view. Periods are India-time days; "to" is exclusive.
//
// Sources: clients.created_at (new leads), clients.first_contact_at (contacted, time to
// first contact), client_stage_changes (funnel, won / lost), lead_visits (site visits
// done), deals (closed, fee), clients.deal_value (pipeline value), lead_stages.sla_hours +
// clients.stage_changed_at (SLA), clients.temperature / is_hot (hot leads).

const IST = 5.5 * 60 * 60 * 1000;
const DAY = 86_400_000;
/** Longest custom range, in days. */
export const MAX_RANGE_DAYS = 366;

// ---------------------------------------------------------------------------
// Period
// ---------------------------------------------------------------------------

export const SALES_PERIODS = [
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "quarter", label: "This quarter" },
  { key: "custom", label: "Custom" },
] as const;

export type SalesPeriodKey = (typeof SALES_PERIODS)[number]["key"];

export type SalesPeriod = {
  key: SalesPeriodKey;
  label: string;
  /** UTC ms, inclusive. */
  from: number;
  /** UTC ms, exclusive (never past now). */
  to: number;
  /** The period of the same length just before, for the change arrows. */
  prevFrom: number;
  prevTo: number;
  /** India-time days "YYYY-MM-DD" (to inclusive), for the custom range picker. */
  fromDay: string;
  toDay: string;
  /** Trend chart buckets. */
  bucket: "day" | "week";
};

/** Real UTC ms → "YYYY-MM-DD" in India. */
export function istDayKey(ms: number) {
  return new Date(ms + IST).toISOString().slice(0, 10);
}

/** Real UTC ms of midnight (India) on the day containing `ms`. */
function istMidnight(ms: number) {
  const shifted = ms + IST;
  return shifted - (((shifted % DAY) + DAY) % DAY) - IST;
}

/** "YYYY-MM-DD" (India) → UTC ms of that midnight, or null. */
function dayStart(day: string | undefined) {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00+05:30`);
  return Number.isFinite(ms) && istDayKey(ms) === day ? ms : null;
}

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

const rangeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

/** The period asked for in the query string (?period=…&from=…&to=…), default this month. */
export function resolvePeriod(sp: Record<string, string | string[] | undefined>, now: number): SalesPeriod {
  const today = istMidnight(now);
  const nowIst = new Date(now + IST);
  const y = nowIst.getUTCFullYear();
  const m0 = nowIst.getUTCMonth();
  const monthStart = (yy: number, mm0: number) => Date.UTC(yy, mm0, 1) - IST;

  const raw = str(sp.period);
  let key: SalesPeriodKey = SALES_PERIODS.some((p) => p.key === raw) ? (raw as SalesPeriodKey) : "month";
  let from: number;
  let to = now;

  switch (key) {
    case "today":
      from = today;
      break;
    case "week": {
      const weekday = (new Date(today + IST).getUTCDay() + 6) % 7; // Monday = 0
      from = today - weekday * DAY;
      break;
    }
    case "last_month":
      from = monthStart(y, m0 - 1);
      to = monthStart(y, m0);
      break;
    case "quarter":
      from = monthStart(y, m0 - (m0 % 3));
      break;
    case "custom": {
      const a = dayStart(str(sp.from));
      const b = dayStart(str(sp.to));
      if (a === null || b === null || a > b || a > now) {
        key = "month";
        from = monthStart(y, m0);
        break;
      }
      from = Math.max(a, b - (MAX_RANGE_DAYS - 1) * DAY);
      to = Math.min(b + DAY, now);
      break;
    }
    default:
      from = monthStart(y, m0);
  }

  const length = Math.max(to - from, 60_000);
  const days = Math.ceil(length / DAY);
  const fromDay = istDayKey(from);
  const toDay = istDayKey(to - 1);
  const label =
    key === "custom"
      ? fromDay === toDay
        ? rangeFmt.format(new Date(from))
        : `${rangeFmt.format(new Date(from))} – ${rangeFmt.format(new Date(to - 1))}`
      : SALES_PERIODS.find((p) => p.key === key)!.label;
  return { key, label, from, to, prevFrom: from - length, prevTo: from, fromDay, toDay, bucket: days > 62 ? "week" : "day" };
}

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

/**
 * The staff ids whose deals and leaderboard rows this viewer sees: null = everyone
 * (admins); otherwise themselves plus the people they lead (same rule as team-scope.ts).
 */
async function visibleUserIds(staff: Staff): Promise<string[] | null> {
  if (staff.role === "admin") return null;
  const team = teamScopeSql(staff);
  if (!team) return [staff.userId];
  // teamScopeSql filters alias c on c.assigned_to: present users that way to reuse it.
  const rows = await db.all<{ id: string }>(
    `SELECT c.assigned_to AS id FROM (SELECT id AS assigned_to FROM users WHERE role IN ('admin', 'agent')) c WHERE ${team.sql}`,
    team.values,
  );
  return [...new Set([staff.userId, ...rows.map((r) => r.id)])];
}

function inList(column: string, ids: string[] | null): SqlFilter {
  if (ids === null) return { sql: "1 = 1", values: [] };
  if (!ids.length) return { sql: "1 = 0", values: [] };
  return { sql: `${column} IN (?)`, values: [ids] };
}

/**
 * lead: clients (alias c) in scope and on the desk; scope: in scope only (stage changes
 * use stageDesk on sc.desk instead); deal: deals (alias d) on the desk by visible agents.
 */
type Filters = { lead: SqlFilter; scope: SqlFilter; deal: SqlFilter; stageDesk: SqlFilter };

/** WHERE for clients (alias c): scope + desk. */
function leadWhere(staff: Staff, desk: Desk | null): SqlFilter {
  const scope = clientScope(staff);
  const onDesk = clientDeskFilter(desk, "c");
  return { sql: `${scope.sql} AND ${onDesk.sql}`, values: [...scope.values, ...onDesk.values] };
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export type PeriodNumbers = {
  newLeads: number;
  /** Leads first contacted in the period (any age). */
  contacted: number;
  /** Of the new leads, how many have been contacted. */
  newContacted: number;
  /** Seconds from arrival to first contact, average over the new leads contacted. */
  avgFirstContactSec: number | null;
  visitsDone: number;
  won: number;
  lost: number;
  dealsClosed: number;
  dealValue: number;
  feeEarned: number;
  feeReceived: number;
};

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v) || 0);
const nOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

async function periodNumbers(f: Filters, from: Date, to: Date): Promise<PeriodNumbers> {
  const { lead, scope, deal, stageDesk } = f;
  const [arrivals, contacted, visits, closed, deals] = await Promise.all([
    db.one<{ n: number; contacted: number; avg_sec: number | null }>(
      `SELECT COUNT(*) AS n, SUM(c.first_contact_at IS NOT NULL) AS contacted,
              AVG(CASE WHEN c.first_contact_at >= c.created_at THEN TIMESTAMPDIFF(SECOND, c.created_at, c.first_contact_at) END) AS avg_sec
         FROM clients c WHERE ${lead.sql} AND c.created_at >= ? AND c.created_at < ?`,
      [...lead.values, from, to],
    ),
    db.count(`SELECT COUNT(*) FROM clients c WHERE ${lead.sql} AND c.first_contact_at >= ? AND c.first_contact_at < ?`, [...lead.values, from, to]),
    db.count(
      `SELECT COUNT(*) FROM lead_visits v JOIN clients c ON c.id = v.client_id
        WHERE ${lead.sql} AND v.status = 'done' AND v.scheduled_at >= ? AND v.scheduled_at < ?`,
      [...lead.values, from, to],
    ),
    db.one<{ won: number; lost: number }>(
      `SELECT COUNT(DISTINCT CASE WHEN sc.to_stage = 'won' THEN ${CHANGED_LEAD} END) AS won,
              COUNT(DISTINCT CASE WHEN sc.to_stage = 'lost' THEN ${CHANGED_LEAD} END) AS lost
         FROM ${STAGE_CHANGES_FROM}
        WHERE ${scope.sql} AND ${stageDesk.sql} AND sc.to_stage IN ('won', 'lost') AND sc.changed_at >= ? AND sc.changed_at < ?`,
      [...scope.values, ...stageDesk.values, from, to],
    ),
    db.one<{ n: number; value: number; fee: number; received: number }>(
      `SELECT COUNT(*) AS n, SUM(d.deal_value) AS value, SUM(d.fee_amount) AS fee, SUM(d.fee_received) AS received
         FROM deals d WHERE ${deal.sql} AND d.status = 'closed' AND d.closed_at >= ? AND d.closed_at < ?`,
      [...deal.values, from, to],
    ),
  ]);
  return {
    newLeads: n(arrivals?.n),
    newContacted: n(arrivals?.contacted),
    avgFirstContactSec: nOrNull(arrivals?.avg_sec),
    contacted,
    visitsDone: visits,
    won: n(closed?.won),
    lost: n(closed?.lost),
    dealsClosed: n(deals?.n),
    dealValue: n(deals?.value),
    feeEarned: n(deals?.fee),
    feeReceived: n(deals?.received),
  };
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export type FunnelStep = { key: string; label: string; color: string; reached: number; here: number };
export type SourceRow = { key: string; label: string; leads: number; contacted: number; won: number; lost: number; open: number; avgFirstContactSec: number | null };
export type AgentRow = {
  id: string | null;
  name: string;
  desk: Desk | null;
  leads: number;
  contacted: number;
  avgFirstContactSec: number | null;
  visits: number;
  won: number;
  deals: number;
  fee: number;
  open: number;
  overdue: number;
};
export type SlaRow = {
  id: string;
  name: string;
  stage: LeadStage | undefined;
  status: string;
  desk: Desk;
  stageChangedAt: string;
  overHours: number;
  agent: string | null;
};
export type HotRow = {
  id: string;
  name: string;
  stage: LeadStage | undefined;
  status: string;
  desk: Desk;
  temperature: string | null;
  isHot: boolean;
  aboutToConvert: boolean;
  dealValue: number | null;
  listingType: "sale" | "rent" | null;
  nextFollowUp: string | null;
  agent: string | null;
};
export type TrendPoint = { key: string; label: string; newLeads: number; contacted: number; won: number };
/** Open leads now in one stage (Leads by Stage, pipeline view). */
export type StageBar = { key: string; label: string; color: string; count: number };
/** Open leads by temperature right now ("hot" includes leads flagged hot). */
export type TemperatureMix = { hot: number; warm: number; cold: number; unset: number; total: number };
export type RecentLead = {
  id: string;
  name: string;
  phone: string | null;
  source: string;
  stage: LeadStage | undefined;
  status: string;
  desk: Desk;
  temperature: "hot" | "warm" | "cold" | null;
  dealValue: number | null;
  listingType: "sale" | "rent" | null;
  agent: string | null;
  createdAt: string;
};

export type SalesDashboard = {
  current: PeriodNumbers;
  previous: PeriodNumbers;
  pipeline: { open: number; value: number; valued: number; notContacted: number; overdue: number; dealsInProgress: number; expectedFee: number };
  funnel: { steps: FunnelStep[]; cohort: number; lost: number };
  sources: SourceRow[];
  agents: AgentRow[];
  sla: { rows: SlaRow[]; total: number };
  hot: { rows: HotRow[]; total: number };
  trend: TrendPoint[];
  stages: StageBar[];
  temperature: TemperatureMix;
  recent: RecentLead[];
};

type Row = Record<string, unknown>;

export async function loadSalesDashboard(staff: Staff, desk: Desk | null, period: SalesPeriod, now: number): Promise<SalesDashboard> {
  const lead = leadWhere(staff, desk);
  const scope = clientScope(staff);
  const users = await visibleUserIds(staff);
  const dealDesk = dealDeskFilter(desk, "d");
  const dealWho = inList("d.agent_id", users);
  const deal: SqlFilter = { sql: `${dealDesk.sql} AND ${dealWho.sql}`, values: [...dealDesk.values, ...dealWho.values] };
  // Stage changes count on the desk they happened on (sc.desk; Sale = sale + buy), with the viewer's scope.
  const stageDesk = stageChangeDeskFilter(desk);
  const f: Filters = { lead, scope, deal, stageDesk };

  const from = new Date(period.from);
  const to = new Date(period.to);
  const nowDate = new Date(now);

  const [current, previous, pipeline, funnel, sources, agents, sla, hot, trend, stages, temperature, recent] = await Promise.all([
    periodNumbers(f, from, to),
    periodNumbers(f, new Date(period.prevFrom), new Date(period.prevTo)),
    loadPipeline(lead, deal, nowDate),
    loadFunnel(lead, desk, from, to),
    loadSources(lead, from, to),
    loadAgents(staff, users, f, desk, from, to, nowDate),
    loadSla(lead, nowDate, now),
    loadHot(lead),
    loadTrend(f, period),
    loadStageBars(lead, desk),
    loadTemperature(lead),
    loadRecent(lead),
  ]);
  return { current, previous, pipeline, funnel, sources, agents, sla, hot, trend, stages, temperature, recent };
}

async function loadPipeline(lead: SqlFilter, deal: SqlFilter, now: Date) {
  const [open, deals] = await Promise.all([
    db.one<Row>(
      `SELECT COUNT(*) AS open, SUM(COALESCE(c.deal_value, 0)) AS value, SUM(c.deal_value IS NOT NULL AND c.deal_value > 0) AS valued,
              SUM(c.first_contact_at IS NULL) AS not_contacted, SUM(c.next_follow_up < ?) AS overdue
         FROM clients c WHERE ${lead.sql} AND c.status NOT IN ('won', 'lost')`,
      [now, ...lead.values],
    ),
    db.one<Row>(`SELECT COUNT(*) AS n, SUM(d.fee_amount) AS fee FROM deals d WHERE ${deal.sql} AND d.status = 'in_progress'`, deal.values),
  ]);
  return {
    open: n(open?.open),
    value: n(open?.value),
    valued: n(open?.valued),
    notContacted: n(open?.not_contacted),
    overdue: n(open?.overdue),
    dealsInProgress: n(deals?.n),
    expectedFee: n(deals?.fee),
  };
}

/**
 * Of the leads that arrived in the period, how far each got: the furthest open stage it
 * has ever been in (from its stage history and current stage), won counting as past them
 * all. A lead that was lost counts up to where it got before.
 */
async function loadFunnel(lead: SqlFilter, desk: Desk | null, from: Date, to: Date) {
  const stages = await stagesForLeadView(desk);
  const open = openStages(stages);
  const won = stages.find((s) => s.kind === "won");
  const index = new Map(open.map((s, i) => [s.key, i]));
  const wonIndex = open.length;

  const rows = await db.all<{ status: string; reached: string | null }>(
    `SELECT c.status, GROUP_CONCAT(DISTINCT sc.to_stage) AS reached
       FROM clients c LEFT JOIN client_stage_changes sc ON sc.client_id = c.id
      WHERE ${lead.sql} AND c.created_at >= ? AND c.created_at < ?
      GROUP BY c.id, c.status LIMIT 50000`,
    [...lead.values, from, to],
  );

  const reachedAt = new Array(wonIndex + 1).fill(0) as number[];
  const hereAt = new Array(wonIndex + 1).fill(0) as number[];
  let lost = 0;
  for (const r of rows) {
    const keys = new Set([r.status, ...(r.reached ? r.reached.split(",") : [])]);
    let furthest = 0;
    for (const k of keys) {
      const i = k === "won" ? wonIndex : index.get(k);
      if (i !== undefined && i > furthest) furthest = i;
    }
    for (let i = 0; i <= furthest; i++) reachedAt[i]++;
    if (r.status === "lost") lost++;
    else {
      const here = r.status === "won" ? wonIndex : index.get(r.status);
      if (here !== undefined) hereAt[here]++;
    }
  }

  const steps: FunnelStep[] = [
    ...open.map((s, i) => ({ key: s.key, label: s.label, color: s.color, reached: reachedAt[i], here: hereAt[i] })),
    { key: "won", label: won?.label ?? "Won", color: won?.color ?? "#10b981", reached: reachedAt[wonIndex], here: hereAt[wonIndex] },
  ];
  return { steps, cohort: rows.length, lost };
}

async function loadSources(lead: SqlFilter, from: Date, to: Date): Promise<SourceRow[]> {
  const [sources, rows] = await Promise.all([
    allSources(),
    db.all<Row>(
      `SELECT c.source, COUNT(*) AS leads, SUM(c.first_contact_at IS NOT NULL) AS contacted,
              SUM(c.status = 'won') AS won, SUM(c.status = 'lost') AS lost,
              AVG(CASE WHEN c.first_contact_at >= c.created_at THEN TIMESTAMPDIFF(SECOND, c.created_at, c.first_contact_at) END) AS avg_sec
         FROM clients c WHERE ${lead.sql} AND c.created_at >= ? AND c.created_at < ?
        GROUP BY c.source`,
      [...lead.values, from, to],
    ),
  ]);
  return rows
    .map((r) => {
      const leads = n(r.leads);
      const won = n(r.won);
      const lost = n(r.lost);
      return {
        key: String(r.source),
        label: sourceLabel(sources, String(r.source)),
        leads,
        contacted: n(r.contacted),
        won,
        lost,
        open: leads - won - lost,
        avgFirstContactSec: nOrNull(r.avg_sec),
      };
    })
    .sort((a, b) => b.leads - a.leads || b.won - a.won || a.label.localeCompare(b.label));
}

async function loadAgents(
  staff: Staff,
  users: string[] | null,
  f: Filters,
  desk: Desk | null,
  from: Date,
  to: Date,
  now: Date,
): Promise<AgentRow[]> {
  const { lead, scope, deal, stageDesk } = f;
  const who = inList("u.id", users);
  const [people, arrivals, contacted, visits, won, deals, open] = await Promise.all([
    db.all<{ id: string; name: string | null; email: string | null; desk: Desk | null; role: string }>(
      `SELECT u.id, u.name, u.email, u.desk, u.role FROM users u
        WHERE u.role IN ('admin', 'agent') AND u.is_active = 1 AND (u.agent_type IS NULL OR u.agent_type <> 'broker') AND ${who.sql}`,
      who.values,
    ),
    db.all<Row>(
      `SELECT c.assigned_to AS k, COUNT(*) AS leads,
              AVG(CASE WHEN c.first_contact_at >= c.created_at THEN TIMESTAMPDIFF(SECOND, c.created_at, c.first_contact_at) END) AS avg_sec
         FROM clients c WHERE ${lead.sql} AND c.created_at >= ? AND c.created_at < ? GROUP BY c.assigned_to`,
      [...lead.values, from, to],
    ),
    db.all<Row>(
      `SELECT c.assigned_to AS k, COUNT(*) AS n FROM clients c
        WHERE ${lead.sql} AND c.first_contact_at >= ? AND c.first_contact_at < ? GROUP BY c.assigned_to`,
      [...lead.values, from, to],
    ),
    db.all<Row>(
      `SELECT COALESCE(v.assigned_to, c.assigned_to) AS k, COUNT(*) AS n
         FROM lead_visits v JOIN clients c ON c.id = v.client_id
        WHERE ${lead.sql} AND v.status = 'done' AND v.scheduled_at >= ? AND v.scheduled_at < ?
        GROUP BY COALESCE(v.assigned_to, c.assigned_to)`,
      [...lead.values, from, to],
    ),
    db.all<Row>(
      `SELECT ${CHANGE_AGENT} AS k, COUNT(DISTINCT ${CHANGED_LEAD}) AS n
         FROM ${STAGE_CHANGES_FROM}
        WHERE ${scope.sql} AND ${stageDesk.sql} AND sc.to_stage = 'won' AND sc.changed_at >= ? AND sc.changed_at < ?
        GROUP BY k`,
      [...scope.values, ...stageDesk.values, from, to],
    ),
    db.all<Row>(
      `SELECT d.agent_id AS k, COUNT(*) AS n, SUM(d.fee_amount) AS fee
         FROM deals d WHERE ${deal.sql} AND d.status = 'closed' AND d.closed_at >= ? AND d.closed_at < ?
        GROUP BY d.agent_id`,
      [...deal.values, from, to],
    ),
    db.all<Row>(
      `SELECT c.assigned_to AS k, COUNT(*) AS open, SUM(c.next_follow_up < ?) AS overdue
         FROM clients c WHERE ${lead.sql} AND c.status NOT IN ('won', 'lost') GROUP BY c.assigned_to`,
      [now, ...lead.values],
    ),
  ]);

  const key = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const index = <T>(rows: Row[], pick: (r: Row) => T) => new Map(rows.map((r) => [key(r.k), pick(r)]));
  const arrivalsBy = index(arrivals, (r) => ({ leads: n(r.leads), avg: nOrNull(r.avg_sec) }));
  const contactedBy = index(contacted, (r) => n(r.n));
  const visitsBy = index(visits, (r) => n(r.n));
  const wonBy = index(won, (r) => n(r.n));
  const dealsBy = index(deals, (r) => ({ n: n(r.n), fee: n(r.fee) }));
  const openBy = index(open, (r) => ({ open: n(r.open), overdue: n(r.overdue) }));

  const row = (id: string | null, name: string, userDesk: Desk | null): AgentRow => {
    const k = id ?? "";
    return {
      id,
      name,
      desk: userDesk,
      leads: arrivalsBy.get(k)?.leads ?? 0,
      avgFirstContactSec: arrivalsBy.get(k)?.avg ?? null,
      contacted: contactedBy.get(k) ?? 0,
      visits: visitsBy.get(k) ?? 0,
      won: wonBy.get(k) ?? 0,
      deals: dealsBy.get(k)?.n ?? 0,
      fee: dealsBy.get(k)?.fee ?? 0,
      open: openBy.get(k)?.open ?? 0,
      overdue: openBy.get(k)?.overdue ?? 0,
    };
  };
  const busy = (r: AgentRow) => r.leads + r.contacted + r.visits + r.won + r.deals + r.open > 0;

  const adminIds = new Set(people.filter((u) => u.role === "admin").map((u) => u.id));
  const rows = people
    .map((u) => row(u.id, u.name || u.email || "Unnamed", u.desk))
    // Admins who don't work leads, and agents of another desk, only show up with numbers here.
    .filter((r) => (r.id && adminIds.has(r.id) ? busy(r) : !desk || !r.desk || r.desk === desk || busy(r)));
  // Admins also see the leads nobody has picked up yet.
  if (staff.role === "admin") {
    const none = row(null, "Unassigned", null);
    if (busy(none)) rows.push(none);
  }
  return rows.sort(
    (a, b) =>
      Number(a.id === null) - Number(b.id === null) ||
      b.fee - a.fee ||
      b.deals - a.deals ||
      b.won - a.won ||
      b.visits - a.visits ||
      b.contacted - a.contacted ||
      b.leads - a.leads ||
      a.name.localeCompare(b.name),
  );
}

async function loadSla(lead: SqlFilter, nowDate: Date, now: number) {
  const deskExpr = clientDeskExpr("c");
  const join = `JOIN lead_stages ls ON ls.desk = ${deskExpr} AND ls.stage_key = c.status AND ls.kind = 'open' AND ls.sla_hours IS NOT NULL AND ls.sla_hours > 0`;
  const where = `${lead.sql} AND c.stage_changed_at < DATE_SUB(?, INTERVAL ls.sla_hours HOUR)`;
  const [map, rows, total] = await Promise.all([
    stageMap(),
    db.all<{ id: string; name: string; status: string; desk: Desk; stage_changed_at: string; agent: string | null }>(
      `SELECT c.id, c.name, c.status, ${deskExpr} AS desk, c.stage_changed_at, COALESCE(u.name, u.email) AS agent
         FROM clients c ${join} LEFT JOIN users u ON u.id = c.assigned_to
        WHERE ${where}
        ORDER BY DATE_ADD(c.stage_changed_at, INTERVAL ls.sla_hours HOUR) ASC LIMIT 8`,
      [...lead.values, nowDate],
    ),
    db.count(`SELECT COUNT(*) FROM clients c ${join} WHERE ${where}`, [...lead.values, nowDate]),
  ]);
  return {
    total,
    rows: rows.map((r) => {
      const stage = findStage(map[r.desk] ?? [], r.status);
      return {
        id: r.id,
        name: r.name,
        stage,
        status: r.status,
        desk: r.desk,
        stageChangedAt: r.stage_changed_at,
        overHours: slaOverHours(stage, r.stage_changed_at, now),
        agent: r.agent,
      };
    }),
  };
}

async function loadHot(lead: SqlFilter) {
  const deskExpr = clientDeskExpr("c");
  const where = `${lead.sql} AND c.status NOT IN ('won', 'lost') AND (c.is_hot = 1 OR c.temperature = 'hot')`;
  const [map, rows, total] = await Promise.all([
    stageMap(),
    db.all<{
      id: string;
      name: string;
      status: string;
      desk: Desk;
      temperature: string | null;
      is_hot: boolean;
      about_to_convert: boolean;
      deal_value: number | null;
      listing_type: "sale" | "rent" | null;
      next_follow_up: string | null;
      agent: string | null;
    }>(
      `SELECT c.id, c.name, c.status, ${deskExpr} AS desk, c.temperature, c.is_hot, c.about_to_convert, c.deal_value,
              c.listing_type, c.next_follow_up, COALESCE(u.name, u.email) AS agent
         FROM clients c LEFT JOIN users u ON u.id = c.assigned_to
        WHERE ${where}
        ORDER BY c.about_to_convert DESC, c.is_hot DESC, c.deal_value IS NULL, c.deal_value DESC, c.updated_at DESC LIMIT 8`,
      lead.values,
    ),
    db.count(`SELECT COUNT(*) FROM clients c WHERE ${where}`, lead.values),
  ]);
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name,
      stage: findStage(map[r.desk] ?? [], r.status),
      status: r.status,
      desk: r.desk,
      temperature: r.temperature,
      isHot: Boolean(r.is_hot),
      aboutToConvert: Boolean(r.about_to_convert),
      dealValue: r.deal_value === null ? null : Number(r.deal_value),
      listingType: r.listing_type,
      nextFollowUp: r.next_follow_up,
      agent: r.agent,
    })),
  };
}

const dayLabelFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });

/** New leads, first contacts and wins per India-time day (or week, Monday first). */
async function loadTrend(f: Filters, period: SalesPeriod): Promise<TrendPoint[]> {
  const { lead, scope, stageDesk } = f;
  const from = new Date(period.from);
  const to = new Date(period.to);
  const istDay = (col: string) => `DATE_FORMAT(DATE_ADD(${col}, INTERVAL 330 MINUTE), '%Y-%m-%d')`;
  const [arrivals, contacts, wins] = await Promise.all([
    db.all<{ d: string; n: number }>(
      `SELECT ${istDay("c.created_at")} AS d, COUNT(*) AS n FROM clients c
        WHERE ${lead.sql} AND c.created_at >= ? AND c.created_at < ? GROUP BY d`,
      [...lead.values, from, to],
    ),
    db.all<{ d: string; n: number }>(
      `SELECT ${istDay("c.first_contact_at")} AS d, COUNT(*) AS n FROM clients c
        WHERE ${lead.sql} AND c.first_contact_at >= ? AND c.first_contact_at < ? GROUP BY d`,
      [...lead.values, from, to],
    ),
    db.all<{ d: string; n: number }>(
      `SELECT ${istDay("sc.changed_at")} AS d, COUNT(DISTINCT ${CHANGED_LEAD}) AS n
         FROM ${STAGE_CHANGES_FROM}
        WHERE ${scope.sql} AND ${stageDesk.sql} AND sc.to_stage = 'won' AND sc.changed_at >= ? AND sc.changed_at < ? GROUP BY d`,
      [...scope.values, ...stageDesk.values, from, to],
    ),
  ]);

  // Buckets: every day (or every Monday-started week) in the period, India time.
  const firstDay = Date.parse(`${period.fromDay}T00:00:00Z`);
  const lastDay = Date.parse(`${period.toDay}T00:00:00Z`);
  const bucketOf = (dayKey: string) => {
    if (period.bucket === "day") return dayKey;
    const t = Date.parse(`${dayKey}T00:00:00Z`);
    const monday = t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
    return new Date(Math.max(monday, firstDay)).toISOString().slice(0, 10);
  };
  const points = new Map<string, TrendPoint>();
  for (let t = firstDay; t <= lastDay; t += DAY) {
    const k = bucketOf(new Date(t).toISOString().slice(0, 10));
    if (!points.has(k)) {
      const label = period.bucket === "day" ? dayLabelFmt.format(new Date(t)) : `Week of ${dayLabelFmt.format(new Date(Date.parse(`${k}T00:00:00Z`)))}`;
      points.set(k, { key: k, label, newLeads: 0, contacted: 0, won: 0 });
    }
  }
  const add = (rows: { d: string; n: number }[], field: "newLeads" | "contacted" | "won") => {
    for (const r of rows) {
      const p = points.get(bucketOf(String(r.d)));
      if (p) p[field] += n(r.n);
    }
  };
  add(arrivals, "newLeads");
  add(contacts, "contacted");
  add(wins, "won");
  return [...points.values()];
}

// ---------------------------------------------------------------------------
// Overview panels: Leads by Stage, Lead Temperature, Recent leads
// ---------------------------------------------------------------------------

/** Open leads now, by current stage, in the desk's stage order (unknown keys last). */
async function loadStageBars(lead: SqlFilter, desk: Desk | null): Promise<StageBar[]> {
  const [stages, rows] = await Promise.all([
    stagesForLeadView(desk),
    db.all<{ status: string; n: number }>(
      `SELECT c.status, COUNT(*) AS n FROM clients c WHERE ${lead.sql} AND c.status NOT IN ('won', 'lost') GROUP BY c.status`,
      lead.values,
    ),
  ]);
  const counts = new Map(rows.map((r) => [String(r.status), n(r.n)]));
  const bars: StageBar[] = openStages(stages).map((s) => {
    const count = counts.get(s.key) ?? 0;
    counts.delete(s.key);
    return { key: s.key, label: s.label, color: s.color, count };
  });
  const other = [...counts.values()].reduce((a, b) => a + b, 0);
  if (other > 0) bars.push({ key: "__other", label: "Other", color: "#94a3b8", count: other });
  return bars;
}

async function loadTemperature(lead: SqlFilter): Promise<TemperatureMix> {
  const r = await db.one<Row>(
    `SELECT COUNT(*) AS total,
            SUM(c.is_hot = 1 OR c.temperature = 'hot') AS hot,
            SUM(c.is_hot = 0 AND c.temperature = 'warm') AS warm,
            SUM(c.is_hot = 0 AND c.temperature = 'cold') AS cold
       FROM clients c WHERE ${lead.sql} AND c.status NOT IN ('won', 'lost')`,
    lead.values,
  );
  const total = n(r?.total);
  const hot = n(r?.hot);
  const warm = n(r?.warm);
  const cold = n(r?.cold);
  return { hot, warm, cold, unset: Math.max(0, total - hot - warm - cold), total };
}

/** The newest leads in view (any period), newest first. */
async function loadRecent(lead: SqlFilter): Promise<RecentLead[]> {
  const deskExpr = clientDeskExpr("c");
  const [map, sources, rows] = await Promise.all([
    stageMap(),
    allSources(),
    db.all<{
      id: string;
      name: string;
      phone: string | null;
      source: string;
      status: string;
      desk: Desk;
      temperature: "hot" | "warm" | "cold" | null;
      is_hot: boolean;
      deal_value: number | null;
      listing_type: "sale" | "rent" | null;
      agent: string | null;
      created_at: string;
    }>(
      `SELECT c.id, c.name, c.phone, c.source, c.status, ${deskExpr} AS desk, c.temperature, c.is_hot, c.deal_value,
              c.listing_type, COALESCE(u.name, u.email) AS agent, c.created_at
         FROM clients c LEFT JOIN users u ON u.id = c.assigned_to
        WHERE ${lead.sql}
        ORDER BY c.created_at DESC LIMIT 12`,
      lead.values,
    ),
  ]);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    source: sourceLabel(sources, String(r.source)),
    stage: findStage(map[r.desk] ?? [], r.status),
    status: r.status,
    desk: r.desk,
    temperature: r.is_hot ? "hot" : r.temperature,
    dealValue: r.deal_value === null ? null : Number(r.deal_value),
    listingType: r.listing_type,
    agent: r.agent,
    createdAt: String(r.created_at),
  }));
}
