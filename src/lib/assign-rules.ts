import "server-only";
import { db } from "./db";
import { deskLabel, type Desk } from "./desks";
import { IN_HOUSE_SQL, staffName } from "./teams";
import type { AssignmentMatchType, AssignmentStrategy, TeamRole } from "./types";

// Assignment rules (feature: teams & assignment rules). assignLead() in assign.ts asks
// ruleAssignee() first; when it returns null the desk round-robin runs as before.
//
// Active rules are walked in priority order (lower first, then id), keeping those for any
// desk or for the lead's desk. A rule matches every lead ('any'), a lead source ('source',
// match_value = lead_sources.source_key) or an integration ('integration', match_value =
// lead_integrations.id). The first matching rule that can name someone wins; a rule whose
// targets are all unavailable (left, deactivated, empty team) passes to the next rule.
//
// Picking a target:
//   round_robin  each target in turn (rr_cursor, bumped atomically)
//   weighted     in turn, in proportion to each target's weight (same cursor, interleaved)
//   random       any target at random
//   first        the first available target in the list (a backup chain)
// A team target names one of its people:
//   round_robin  members and team leads take turns (team_rr_cursor); the manager only when
//                nobody else is available
//   manager      the team's manager (the least loaded, if several); otherwise in turn
// Teams that are switched off, or set to another desk, are skipped.
//
// Only active in-house staff are ever returned (never channel partners or auditors).
// assign.ts does the race-safe claim and logs the activity. Never throws.

export type RuleContext = {
  clientId: string;
  desk: Desk;
  source: string;
  integrationId: number | null;
};

export type RulePick = { userId: string; name: string | null; email: string | null; ruleName: string };

type Agent = { id: string; name: string | null; email: string | null };

type RuleRow = {
  id: number;
  name: string;
  desk: Desk | null;
  match_type: AssignmentMatchType;
  match_value: string | null;
  strategy: AssignmentStrategy;
  rr_cursor: number;
};

type TargetRow = {
  id: number;
  target_type: "user" | "team";
  user_id: string | null;
  team_id: number | null;
  weight: number;
  team_mode: "round_robin" | "manager";
  team_rr_cursor: number;
  u_name: string | null;
  u_email: string | null;
  u_ok: number | null;
  t_name: string | null;
  t_active: number | null;
  t_desk: Desk | null;
};

/** Cursors wrap well below INT UNSIGNED's limit. */
const CURSOR_WRAP = 2_000_000_000;
/** Weights are clamped to 1–100 (settings form enforces the same). */
export const MAX_WEIGHT = 100;

const clampWeight = (w: unknown) => Math.min(MAX_WEIGHT, Math.max(1, Math.round(Number(w) || 1)));

/**
 * Claims the next slot of a cursor atomically and returns it (the value before the bump).
 * UPDATE … LAST_INSERT_ID(expr) reports the new value as the statement's insert id, so two
 * leads arriving together never get the same slot.
 */
async function claimSlot(table: "assignment_rules" | "assignment_rule_targets", column: "rr_cursor" | "team_rr_cursor", id: number, seen: number) {
  try {
    const res = await db.run(
      `UPDATE \`${table}\` SET \`${column}\` = LAST_INSERT_ID(IF(\`${column}\` >= ${CURSOR_WRAP}, 1, \`${column}\` + 1)) WHERE id = ?`,
      [id],
    );
    const next = Number(res.insertId);
    if (res.affectedRows && next > 0) return next - 1;
  } catch (err) {
    console.error("[assign-rules] cursor bump failed", err);
  }
  return seen;
}

/**
 * Smooth weighted rotation: for weights [3, 1] gives A A B A … spread out rather than
 * bunched (A B A A). Returns target indexes; its length is the sum of the weights.
 */
export function weightedSequence(weights: number[]): number[] {
  const w = weights.map(clampWeight);
  const total = w.reduce((s, x) => s + x, 0);
  const current = w.map(() => 0);
  const seq: number[] = [];
  for (let k = 0; k < total; k++) {
    let best = 0;
    for (let i = 0; i < w.length; i++) {
      current[i] += w[i];
      if (current[i] > current[best]) best = i;
    }
    current[best] -= total;
    seq.push(best);
  }
  return seq;
}

function ruleMatches(rule: RuleRow, ctx: Pick<RuleContext, "source" | "integrationId">) {
  if (rule.match_type === "any") return true;
  if (rule.match_type === "source") return Boolean(ctx.source) && ctx.source.trim().toLowerCase() === (rule.match_value ?? "").trim().toLowerCase();
  if (rule.match_type === "integration") return ctx.integrationId != null && Number(rule.match_value) === Number(ctx.integrationId);
  return false;
}

async function activeRules(desk: Desk) {
  return db.all<RuleRow>(
    `SELECT id, name, desk, match_type, match_value, strategy, rr_cursor
       FROM assignment_rules
      WHERE is_active = 1 AND (desk IS NULL OR desk = ?)
      ORDER BY priority, id`,
    [desk],
  );
}

async function ruleTargets(ruleId: number) {
  return db.all<TargetRow>(
    `SELECT t.id, t.target_type, t.user_id, t.team_id, t.weight, t.team_mode, t.team_rr_cursor,
            u.name AS u_name, u.email AS u_email, ${IN_HOUSE_SQL} AS u_ok,
            tm.name AS t_name, tm.is_active AS t_active, tm.desk AS t_desk
       FROM assignment_rule_targets t
       LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN teams tm ON tm.id = t.team_id
      WHERE t.rule_id = ?
      ORDER BY t.position, t.id`,
    [ruleId],
  );
}

type TeamPerson = Agent & { role: TeamRole };

async function teamPeople(teamId: number) {
  return db.all<TeamPerson>(
    `SELECT u.id, u.name, u.email, m.role
       FROM team_members m JOIN users u ON u.id = m.user_id
      WHERE m.team_id = ? AND ${IN_HOUSE_SQL}
      ORDER BY u.name, u.email, u.id`,
    [teamId],
  );
}

/** The manager holding the fewest open leads (ties: name order). */
async function leastLoaded(people: TeamPerson[]): Promise<TeamPerson | null> {
  if (people.length <= 1) return people[0] ?? null;
  const rows = await db.all<{ id: string; n: number }>(
    `SELECT c.assigned_to AS id, COUNT(*) AS n FROM clients c
      WHERE c.assigned_to IN (${people.map(() => "?").join(", ")}) AND c.status NOT IN ('won', 'lost') AND c.deleted_at IS NULL
      GROUP BY c.assigned_to`,
    people.map((p) => p.id),
  );
  const load = (id: string) => Number(rows.find((r) => r.id === id)?.n ?? 0);
  return [...people].sort((a, b) => load(a.id) - load(b.id))[0];
}

type Resolved = { agent: Agent; how: string };

const isUserOk = (t: TargetRow) => t.target_type === "user" && Boolean(t.user_id) && Boolean(Number(t.u_ok));

/** Why a team target can't take this lead, or null when it can try. */
function teamBlocked(t: TargetRow, desk: Desk): string | null {
  if (t.target_type !== "team" || !t.team_id || t.t_name == null) return "team was deleted";
  if (!Number(t.t_active)) return `team ${t.t_name} is switched off`;
  if (t.t_desk && t.t_desk !== desk) return `team ${t.t_name} works the ${deskLabel(t.t_desk)}`;
  return null;
}

/** One target → a person, or null when it has nobody available. */
async function resolveTarget(t: TargetRow, desk: Desk, dryRun: boolean): Promise<Resolved | null> {
  if (t.target_type === "user") {
    return isUserOk(t) ? { agent: { id: t.user_id as string, name: t.u_name, email: t.u_email }, how: "named in the rule" } : null;
  }
  if (teamBlocked(t, desk)) return null;
  const people = await teamPeople(t.team_id as number);
  if (!people.length) return null;
  const managers = people.filter((p) => p.role === "manager");
  if (t.team_mode === "manager" && managers.length) {
    const m = await leastLoaded(managers);
    if (m) return { agent: m, how: `manager of ${t.t_name}` };
  }
  const rotation = people.filter((p) => p.role !== "manager");
  const pool = rotation.length ? rotation : managers;
  const cursor = Number(t.team_rr_cursor) || 0;
  const slot = dryRun || pool.length === 1 ? cursor : await claimSlot("assignment_rule_targets", "team_rr_cursor", t.id, cursor);
  const p = pool[slot % pool.length];
  return { agent: p, how: rotation.length ? `${t.t_name}, in turn` : `${t.t_name} (manager; no members available)` };
}

/** Label of a target for previews. */
function targetLabel(t: TargetRow) {
  if (t.target_type === "team") return `Team ${t.t_name ?? "(deleted)"}`;
  return staffName({ name: t.u_name, email: t.u_email });
}

/** Targets that could take a lead (cheap check; teams may still turn out empty). */
function usable(t: TargetRow, desk: Desk) {
  return t.target_type === "user" ? isUserOk(t) : !teamBlocked(t, desk);
}

/** Tries targets starting at `start`, wrapping around, until one names someone. */
async function walkFrom(targets: TargetRow[], start: number, desk: Desk, dryRun: boolean) {
  for (let k = 0; k < targets.length; k++) {
    const t = targets[(start + k) % targets.length];
    const r = await resolveTarget(t, desk, dryRun);
    if (r) return { ...r, target: t };
  }
  return null;
}

type RuleOutcome = { kind: "pick"; agent: Agent; how: string; target: TargetRow } | { kind: "random"; pool: string[] } | { kind: "empty" };

async function pickFromRule(rule: RuleRow, desk: Desk, dryRun: boolean): Promise<RuleOutcome> {
  const all = await ruleTargets(rule.id);
  const targets = all.filter((t) => usable(t, desk));
  if (!targets.length) return { kind: "empty" };
  const cursor = Number(rule.rr_cursor) || 0;

  let start = 0;
  if (rule.strategy === "random") {
    if (dryRun) return targets.length === 1 ? pickOrEmpty(await walkFrom(targets, 0, desk, true)) : { kind: "random", pool: targets.map(targetLabel) };
    start = Math.floor(Math.random() * targets.length);
  } else if (rule.strategy === "round_robin" || rule.strategy === "weighted") {
    const slot = dryRun || targets.length === 1 ? cursor : await claimSlot("assignment_rules", "rr_cursor", rule.id, cursor);
    if (rule.strategy === "weighted") {
      const seq = weightedSequence(targets.map((t) => t.weight));
      start = seq[slot % seq.length] ?? 0;
    } else {
      start = slot % targets.length;
    }
  }
  return pickOrEmpty(await walkFrom(targets, start, desk, dryRun));
}

function pickOrEmpty(r: { agent: Agent; how: string; target: TargetRow } | null): RuleOutcome {
  return r ? { kind: "pick", ...r } : { kind: "empty" };
}

/** Who the assignment rules give this lead to (moves the rotation cursors), or null. Never throws. */
export async function ruleAssignee(ctx: RuleContext): Promise<RulePick | null> {
  try {
    const rules = await activeRules(ctx.desk);
    for (const rule of rules) {
      if (!ruleMatches(rule, ctx)) continue;
      const out = await pickFromRule(rule, ctx.desk, false);
      if (out.kind === "pick") return { userId: out.agent.id, name: out.agent.name, email: out.agent.email, ruleName: rule.name };
    }
  } catch (err) {
    console.error("[assign-rules] failed", err);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Preview (Settings → Teams & assignment: "Who gets the next lead?")
// ---------------------------------------------------------------------------

export type PreviewStep = { ruleId: number; ruleName: string; outcome: "no_match" | "nobody" | "picked" | "random"; detail: string };

export type RulePreview = {
  steps: PreviewStep[];
  /** The person the rules would pick now, or null (random, or no rule applies). */
  pick: { userId: string; name: string; ruleName: string; how: string } | null;
  /** A random rule matched: one of these. */
  random: { ruleName: string; pool: string[] } | null;
};

function noMatchDetail(rule: RuleRow) {
  if (rule.match_type === "source") return "lead source is different";
  if (rule.match_type === "integration") return "lead did not come from that integration";
  return "does not apply";
}

/** What the rules would do for a lead like this right now, without moving any cursor. */
export async function previewRules(ctx: Omit<RuleContext, "clientId">): Promise<RulePreview> {
  const steps: PreviewStep[] = [];
  const rules = await activeRules(ctx.desk);
  for (const rule of rules) {
    if (!ruleMatches(rule, ctx)) {
      steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "no_match", detail: noMatchDetail(rule) });
      continue;
    }
    const out = await pickFromRule(rule, ctx.desk, true);
    if (out.kind === "pick") {
      const name = staffName(out.agent);
      steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "picked", detail: `${name} (${out.how})` });
      return { steps, pick: { userId: out.agent.id, name, ruleName: rule.name, how: out.how }, random: null };
    }
    if (out.kind === "random") {
      steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "random", detail: `one of ${out.pool.join(", ")}` });
      return { steps, pick: null, random: { ruleName: rule.name, pool: out.pool } };
    }
    steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "nobody", detail: "matches, but nobody in it is available" });
  }
  return { steps, pick: null, random: null };
}
