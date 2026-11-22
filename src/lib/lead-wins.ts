import "server-only";
import { db } from "./db";
import { stageChangeDeskFilter, type Desk, type SqlFilter } from "./desks";
import { LOST_STAGE, WON_STAGE } from "./lead-stages-shared";

// Won / lost counts, worked out the same way on every page (Dashboard, Reports, Workload,
// Activity, Sales dashboard): from the stage history (client_stage_changes, written by a
// trigger on every clients.status change, migration 014), never from clients.updated_at.
//  * The won / lost stage keys are fixed ('won', 'lost'), so renaming the stage keeps counting.
//  * A lead counts once per period, however often it moved in and out of the stage.
//  * Leads in Trash don't count. A lead deleted forever keeps its history row (client_id
//    NULL), so its win still counts in views not limited to particular agents' leads.
//
// Queries use `sc` for client_stage_changes and `c` for clients (LEFT JOIN: NULL once the
// lead is gone). Extra filters passed in must cope with c being NULL.

/** FROM clause: stage history with the lead, when it still exists. */
export const STAGE_CHANGES_FROM = "client_stage_changes sc LEFT JOIN clients c ON c.id = sc.client_id";

/** One key per lead: the client, or the history row itself once the lead was deleted forever. */
export const CHANGED_LEAD = "COALESCE(sc.client_id, CONCAT('#', sc.id))";

/** The agent a win or loss belongs to: the lead's agent, or whoever moved it once the lead is gone. */
export const CHANGE_AGENT = "CASE WHEN c.id IS NULL THEN sc.changed_by ELSE c.assigned_to END";

/** Not in Trash (also true for a lead deleted forever, whose c columns are all NULL). */
const LIVE = "c.deleted_at IS NULL";

export type ClosedOpts = {
  /** Inclusive. */
  from: Date;
  /** Exclusive; open-ended when missing. */
  to?: Date;
  /** Desk being viewed (null = all); "sale" covers sale + buy, like clientDeskFilter. */
  desk?: Desk | null;
  /** Extra filter on c / sc, e.g. clientScope(staff). Must cope with c being NULL. */
  where?: SqlFilter;
};

/** WHERE (with its values) for stage changes into `stage` in the period. */
export function closedWhere(stage: typeof WON_STAGE | typeof LOST_STAGE, opts: ClosedOpts): SqlFilter {
  const desk = stageChangeDeskFilter(opts.desk ?? null);
  const parts = [LIVE, desk.sql, "sc.to_stage = ?", "sc.changed_at >= ?"];
  const values: unknown[] = [...desk.values, stage, opts.from];
  if (opts.to) {
    parts.push("sc.changed_at < ?");
    values.push(opts.to);
  }
  if (opts.where) {
    parts.push(`(${opts.where.sql})`);
    values.push(...opts.where.values);
  }
  return { sql: parts.join(" AND "), values };
}

/** Leads moved to `stage` in the period. */
export function countClosed(stage: typeof WON_STAGE | typeof LOST_STAGE, opts: ClosedOpts) {
  const w = closedWhere(stage, opts);
  return db.count(`SELECT COUNT(DISTINCT ${CHANGED_LEAD}) FROM ${STAGE_CHANGES_FROM} WHERE ${w.sql}`, w.values);
}

/** Leads won in the period. */
export const countWon = (opts: ClosedOpts) => countClosed(WON_STAGE, opts);

/**
 * Leads moved to `stage` in the period, per value of `by` (a trusted SQL expression over
 * sc / c, e.g. CHANGE_AGENT or "sc.changed_by"). NULL groups come back under "".
 */
export async function closedBy(stage: typeof WON_STAGE | typeof LOST_STAGE, by: string, opts: ClosedOpts): Promise<Map<string, number>> {
  const w = closedWhere(stage, opts);
  const rows = await db.all<{ k: string | null; n: number }>(
    `SELECT ${by} AS k, COUNT(DISTINCT ${CHANGED_LEAD}) AS n FROM ${STAGE_CHANGES_FROM} WHERE ${w.sql} GROUP BY k`,
    w.values,
  );
  return new Map(rows.map((r) => [r.k ?? "", Number(r.n) || 0]));
}

/** Leads won in the period, per agent (CHANGE_AGENT). */
export const wonByAgent = (opts: ClosedOpts) => closedBy(WON_STAGE, CHANGE_AGENT, opts);
