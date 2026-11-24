import "server-only";
import type { Staff } from "./auth";
import { clientScope } from "./crm";
import { CLIENT_TYPES } from "./crm-constants";
import { clientDeskFilter, type Desk } from "./desks";
import { likeEscape } from "./db";
import { normalizeIndianPhone } from "./format";
import { stagesForView, type LeadStage } from "./lead-stages";
import { allSources } from "./lead-sources";
import { allTags } from "./lead-tags";
import { LEAD_FLAGS, isTemperature } from "./lead-tags-shared";
import { endOfTodayIst } from "./time";

// The Clients list's filters as one WHERE clause (alias `c`), shared by the list, the
// board, bulk "select all matching" and the CSV export, so they always agree.
// Filters: search, agent (admins), type, source, temperature, tag and flag. The export
// (feature: bulk / CSV) reads the same search params through clientListQuery.

export type ClientListParams = {
  /** "open" | "due" | "all" | a stage key. */
  tab: string;
  q: string;
  /** Admins only: a user id, "none" (unassigned) or "". */
  agent: string;
  type: string;
  /** lead_sources key or "". */
  source: string;
  /** "hot" | "warm" | "cold" | "none" (not set) | "". */
  temp: string;
  /** lead_tags id (as text) or "". */
  tag: string;
  /** LEAD_FLAGS param: "hot" | "converting" | "highlighted" | "". */
  flag: string;
  /** Added on or after this day (YYYY-MM-DD, India time) or "". */
  from: string;
  /** Added on or before this day (YYYY-MM-DD, India time) or "". */
  to: string;
  view: "list" | "board";
  /** Admins: "sale" | "rent" from the sidebar's Sale leads / Rent leads links, or "" (follow the switch). */
  desk: "" | "sale" | "rent" | "all";
};

export type ClientListQuery = {
  params: ClientListParams;
  /** The stages for the tabs: the desk's, or every desk's merged by key. */
  stages: LeadStage[];
  /** WHERE fragments to AND together, alias c (scope and desk included). */
  where: string[];
  values: unknown[];
  /** The same without the tab (Open / Follow-ups due / a stage): the board shows every stage. */
  boardWhere: string[];
  boardValues: unknown[];
  /** True when any filter other than the tab and view is set. */
  filtered: boolean;
};

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
/** A real calendar day as YYYY-MM-DD, else "". */
const day = (v: string | string[] | undefined) => {
  const s = str(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00+05:30`).getTime()) ? s : "";
};

/** Reads the list's search params and builds the WHERE clause for this staff member and desk. */
export async function clientListQuery(staff: Staff, desk: Desk | null, sp: Record<string, string | string[] | undefined>): Promise<ClientListQuery> {
  // The desk being viewed (an agent's own desk); every desk merged when none.
  const stages = await stagesForView(desk);
  const [sources, tags] = await Promise.all([allSources(), allTags()]);
  const tabKeys = ["open", "due", "all", ...stages.map((s) => s.key)];
  const agent = staff.role === "admin" ? str(sp.agent) : "";
  const params: ClientListParams = {
    tab: tabKeys.includes(str(sp.tab)) ? str(sp.tab) : "open",
    q: str(sp.q).trim().slice(0, 60),
    agent: agent === "none" || /^[0-9a-f-]{36}$/i.test(agent) ? agent : "",
    type: CLIENT_TYPES.some((t) => t.value === sp.type) ? str(sp.type) : "",
    source: sources.some((s) => s.key === sp.source) ? str(sp.source) : "",
    temp: isTemperature(sp.temp) || sp.temp === "none" ? str(sp.temp) : "",
    tag: tags.some((t) => String(t.id) === sp.tag) ? str(sp.tag) : "",
    flag: LEAD_FLAGS.some((f) => f.param === sp.flag) ? str(sp.flag) : "",
    from: day(sp.from),
    to: day(sp.to),
    view: sp.view === "board" ? "board" : "list",
    desk: sp.desk === "sale" || sp.desk === "rent" || sp.desk === "all" ? sp.desk : "",
  };

  // Agents already see only their own (and their team's) clients; the desk narrows the
  // view for admins only, so an agent's own lead on another desk never disappears.
  const scope = clientScope(staff);
  const onDesk = clientDeskFilter(staff.role === "admin" ? desk : null, "c");
  const where = [scope.sql, onDesk.sql];
  const values: unknown[] = [...scope.values, ...onDesk.values];

  if (params.q) {
    const like = `%${likeEscape(params.q)}%`;
    const phone = normalizeIndianPhone(params.q);
    where.push("(c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR c.localities LIKE ?)");
    values.push(like, phone ? `%${phone}%` : like, like, like);
  }
  if (params.agent === "none") where.push("c.assigned_to IS NULL");
  else if (params.agent) {
    where.push("c.assigned_to = ?");
    values.push(params.agent);
  }
  if (params.type) {
    where.push("c.type = ?");
    values.push(params.type);
  }
  if (params.source) {
    where.push("c.source = ?");
    values.push(params.source);
  }
  if (params.temp === "none") where.push("c.temperature IS NULL");
  else if (params.temp) {
    where.push("c.temperature = ?");
    values.push(params.temp);
  }
  if (params.tag) {
    where.push("EXISTS (SELECT 1 FROM client_tags ct WHERE ct.client_id = c.id AND ct.tag_id = ?)");
    values.push(Number(params.tag));
  }
  const flag = LEAD_FLAGS.find((f) => f.param === params.flag);
  // Column names come from the constant list, never from the request.
  if (flag) where.push(`c.${flag.key} = 1`);
  // Date added, by India days (feature: Leads filter bar date range).
  if (params.from) {
    where.push("c.created_at >= ?");
    values.push(new Date(`${params.from}T00:00:00+05:30`));
  }
  if (params.to) {
    where.push("c.created_at < ?");
    values.push(new Date(new Date(`${params.to}T00:00:00+05:30`).getTime() + 86_400_000));
  }

  // The board shows every stage; the list narrows by the tab.
  const boardWhere = [...where];
  const boardValues = [...values];
  if (params.tab === "open") where.push("c.status NOT IN ('won', 'lost')");
  else if (params.tab === "due") {
    // Due = before midnight tonight, India time (overdue + the rest of today), as on the Dashboard and Workload.
    where.push("c.status NOT IN ('won', 'lost')", "c.next_follow_up < ?");
    values.push(endOfTodayIst());
  } else if (params.tab !== "all") {
    where.push("c.status = ?");
    values.push(params.tab);
  }
  const filtered = Boolean(params.q || params.agent || params.type || params.source || params.temp || params.tag || params.flag || params.from || params.to);
  return { params, stages, where, values, boardWhere, boardValues, filtered };
}

/** The list's search params as a query string (for tab links, export, board toggle). */
export function clientListSearch(p: ClientListParams, extra: Record<string, string> = {}) {
  const out = new URLSearchParams({
    ...(p.tab !== "open" ? { tab: p.tab } : {}),
    ...(p.q ? { q: p.q } : {}),
    ...(p.agent ? { agent: p.agent } : {}),
    ...(p.type ? { type: p.type } : {}),
    ...(p.source ? { source: p.source } : {}),
    ...(p.temp ? { temp: p.temp } : {}),
    ...(p.tag ? { tag: p.tag } : {}),
    ...(p.flag ? { flag: p.flag } : {}),
    ...(p.from ? { from: p.from } : {}),
    ...(p.to ? { to: p.to } : {}),
    ...(p.view === "board" ? { view: "board" } : {}),
    ...(p.desk ? { desk: p.desk } : {}),
    ...extra,
  });
  return out.toString();
}
