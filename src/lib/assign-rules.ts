import "server-only";
import { db } from "./db";
import { deskLabel, type Desk } from "./desks";
import { IN_HOUSE_SQL, staffName } from "./teams";
import { availabilityFor, availableNow, conditionsHold, type Availability, type LeadContext } from "./routing";
import { cleanConditions, type ClaimFallback, type Distribution, type ReassignTo, type RuleCondition } from "./routing-types";
import type { AssignmentMatchType, AssignmentStrategy, TeamRole } from "./types";

// Assignment rules (Automations → Lead routing). assignLead() in assign.ts asks routeByRules()
// first; when it returns null the desk round-robin runs.
//
// Active rules are walked in priority order (lower first, then id), keeping those for any
// desk or the lead's desk. A rule applies when its old-style match (every lead / a source /
// an integration) and every one of its conditions hold (lead type, category, area, budget,
// Facebook form, day and time… see routing.ts). The first rule that can name someone wins;
// a rule whose people are all unavailable passes to the next rule.
//
// Who is in a rule: people, teams, departments (their own people plus everyone in their
// teams) and "everyone" (every in-house agent on the lead's desk). With only_on_duty, people
// outside their working hours are skipped; people switched off or on leave always are; with
// respect_caps, people at their daily / open-lead cap too (staff_availability).
//
// How the lead is handed out (distribution):
//   single  one person. The strategy picks the target: round_robin (in turn), weighted (in
//           turn by share), random, first (first available; the rest are backups). A team or
//           department target then names one of its people: members and team leads take turns
//           (team_rr_cursor), the manager only when nobody else is available; or, with
//           team_mode 'manager', its manager (the least loaded, if several).
//   claim   everyone available in the rule is offered the lead at once; the first to take it
//           owns it (lead-offers.ts). Nobody in claim_minutes → claim_fallback.
//   shared  one main owner picked as for "single", and every other available person in the
//           rule becomes a co-owner (client_owners).
//
// Only active in-house staff are ever returned (never channel partners or auditors).
// assign.ts does the race-safe claim and logs the activity. Never throws.

export type Agent = { id: string; name: string | null; email: string | null };

export type RuleMeta = {
  id: number;
  name: string;
  distribution: Distribution;
  claimMinutes: number;
  claimFallback: ClaimFallback;
  claimFallbackUserId: string | null;
  reassignMinutes: number | null;
  reassignTo: ReassignTo;
  reassignUserId: string | null;
  reassignMax: number;
};

export type RuleDecision =
  | { kind: "assign"; rule: RuleMeta; agent: Agent; how: string; coOwners: Agent[] }
  | { kind: "offer"; rule: RuleMeta; recipients: Agent[] };

type RuleRow = {
  id: number;
  name: string;
  desk: Desk | null;
  match_type: AssignmentMatchType;
  match_value: string | null;
  conditions: unknown;
  strategy: AssignmentStrategy;
  distribution: Distribution;
  claim_minutes: number;
  claim_fallback: ClaimFallback;
  claim_fallback_user_id: string | null;
  only_on_duty: number | boolean;
  respect_caps: number | boolean;
  reassign_minutes: number | null;
  reassign_to: ReassignTo;
  reassign_user_id: string | null;
  reassign_max: number;
  rr_cursor: number;
};

type TargetRow = {
  id: number;
  target_type: "user" | "team" | "everyone";
  user_id: string | null;
  team_id: number | null;
  weight: number;
  team_mode: "round_robin" | "manager";
  team_rr_cursor: number;
  u_name: string | null;
  u_email: string | null;
  u_ok: number | null;
  t_name: string | null;
  t_kind: "department" | "team" | null;
  t_active: number | null;
  t_desk: Desk | null;
};

type Person = Agent & { role: TeamRole };

/** A target's people after the availability checks. */
type Group = { target: TargetRow; rotation: Person[]; managers: Person[]; label: string };

/** Cursors wrap well below INT UNSIGNED's limit. */
const CURSOR_WRAP = 2_000_000_000;
/** Weights are clamped to 1–100 (settings form enforces the same). */
export const MAX_WEIGHT = 100;
/** Most co-owners / claim recipients per lead. */
const MAX_GROUP = 60;

const clampWeight = (w: unknown) => Math.min(MAX_WEIGHT, Math.max(1, Math.round(Number(w) || 1)));

function meta(r: RuleRow): RuleMeta {
  return {
    id: Number(r.id),
    name: r.name,
    distribution: r.distribution ?? "single",
    claimMinutes: Math.max(1, Number(r.claim_minutes) || 10),
    claimFallback: r.claim_fallback ?? "in_turn",
    claimFallbackUserId: r.claim_fallback_user_id,
    reassignMinutes: r.reassign_minutes ? Number(r.reassign_minutes) : null,
    reassignTo: r.reassign_to ?? "next",
    reassignUserId: r.reassign_user_id,
    reassignMax: Number(r.reassign_max ?? 2),
  };
}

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

function legacyMatch(rule: RuleRow, ctx: LeadContext) {
  if (rule.match_type === "any") return true;
  if (rule.match_type === "source") return Boolean(ctx.source) && ctx.source === (rule.match_value ?? "").trim().toLowerCase();
  if (rule.match_type === "integration") return ctx.integrationId != null && Number(rule.match_value) === Number(ctx.integrationId);
  return false;
}

/** Why the rule doesn't apply to this lead, or null when it does. */
function notApplying(rule: RuleRow, conditions: RuleCondition[], ctx: LeadContext): string | null {
  if (!legacyMatch(rule, ctx)) return rule.match_type === "source" ? "lead source is different" : "lead did not come from that integration";
  return conditionsHold(conditions, ctx);
}

async function activeRules(desk: Desk) {
  return db.all<RuleRow>(
    `SELECT id, name, desk, match_type, match_value, conditions, strategy, distribution, claim_minutes, claim_fallback, claim_fallback_user_id,
            only_on_duty, respect_caps, reassign_minutes, reassign_to, reassign_user_id, reassign_max, rr_cursor
       FROM assignment_rules
      WHERE is_active = 1 AND (desk IS NULL OR desk = ?)
      ORDER BY priority, id`,
    [desk],
  );
}

export async function ruleById(id: number) {
  const r = await db.one<RuleRow>(
    `SELECT id, name, desk, match_type, match_value, conditions, strategy, distribution, claim_minutes, claim_fallback, claim_fallback_user_id,
            only_on_duty, respect_caps, reassign_minutes, reassign_to, reassign_user_id, reassign_max, rr_cursor
       FROM assignment_rules WHERE id = ?`,
    [id],
  );
  return r;
}

async function ruleTargets(ruleId: number) {
  return db.all<TargetRow>(
    `SELECT t.id, t.target_type, t.user_id, t.team_id, t.weight, t.team_mode, t.team_rr_cursor,
            u.name AS u_name, u.email AS u_email, ${IN_HOUSE_SQL} AS u_ok,
            tm.name AS t_name, tm.kind AS t_kind, tm.is_active AS t_active, tm.desk AS t_desk
       FROM assignment_rule_targets t
       LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN teams tm ON tm.id = t.team_id
      WHERE t.rule_id = ?
      ORDER BY t.position, t.id`,
    [ruleId],
  );
}

/** A team's people, or a department's: its own people plus everyone in its active teams. */
async function teamPeople(teamId: number, kind: "department" | "team"): Promise<{ rotation: Person[]; managers: Person[] }> {
  const rows = await db.all<Person & { team_id: number }>(
    kind === "department"
      ? `SELECT u.id, u.name, u.email, m.role, m.team_id
           FROM team_members m JOIN users u ON u.id = m.user_id JOIN teams t ON t.id = m.team_id
          WHERE (m.team_id = ? OR (t.parent_id = ? AND t.is_active = 1)) AND ${IN_HOUSE_SQL}
          ORDER BY u.name, u.email, u.id`
      : `SELECT u.id, u.name, u.email, m.role, m.team_id
           FROM team_members m JOIN users u ON u.id = m.user_id
          WHERE m.team_id = ? AND ${IN_HOUSE_SQL}
          ORDER BY u.name, u.email, u.id`,
    kind === "department" ? [teamId, teamId] : [teamId],
  );
  // The unit's own managers lead it; everyone else (in a department: all its teams' people) takes turns.
  const managers: Person[] = [];
  const rotation: Person[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (Number(r.team_id) === Number(teamId) && r.role === "manager") {
      if (!managers.some((m) => m.id === r.id)) managers.push({ id: r.id, name: r.name, email: r.email, role: r.role });
    }
  }
  for (const r of rows) {
    if (seen.has(r.id) || managers.some((m) => m.id === r.id)) continue;
    seen.add(r.id);
    rotation.push({ id: r.id, name: r.name, email: r.email, role: r.role });
  }
  return { rotation, managers };
}

/** Every in-house agent who works the lead's desk (or every desk). */
async function everyone(desk: Desk): Promise<Person[]> {
  const rows = await db.all<Agent>(
    `SELECT u.id, u.name, u.email FROM users u
      WHERE ${IN_HOUSE_SQL} AND u.role = 'agent' AND (u.desk IN (?) OR u.desk IS NULL)
      ORDER BY u.name, u.email, u.id`,
    [desk === "rent" ? ["rent"] : ["sale", "buy"]],
  );
  return rows.map((r) => ({ ...r, role: "member" as TeamRole }));
}

/** Why a team target can't take this lead, or null when it can try. */
function teamBlocked(t: TargetRow, desk: Desk): string | null {
  if (t.target_type !== "team") return null;
  const what = t.t_kind === "department" ? "department" : "team";
  if (!t.team_id || t.t_name == null) return `${what} was deleted`;
  if (!Number(t.t_active)) return `${what} ${t.t_name} is switched off`;
  if (t.t_desk && t.t_desk !== desk) return `${what} ${t.t_name} works the ${deskLabel(t.t_desk)}`;
  return null;
}

function targetLabel(t: TargetRow) {
  if (t.target_type === "everyone") return "Everyone on the desk";
  if (t.target_type === "team") return `${t.t_kind === "department" ? "Department" : "Team"} ${t.t_name ?? "(deleted)"}`;
  return staffName({ name: t.u_name, email: t.u_email });
}

type Checks = { onDuty: boolean; caps: boolean; exclude: Set<string> };

/** Each usable target with its available people. */
async function loadGroups(rule: RuleRow, desk: Desk, checks: Checks, now: Date): Promise<{ groups: Group[]; avail: Map<string, Availability> }> {
  const targets = await ruleTargets(rule.id);
  const raw: { target: TargetRow; rotation: Person[]; managers: Person[] }[] = [];
  for (const t of targets) {
    if (t.target_type === "user") {
      if (t.user_id && Number(t.u_ok)) raw.push({ target: t, rotation: [{ id: t.user_id, name: t.u_name, email: t.u_email, role: "member" }], managers: [] });
    } else if (t.target_type === "everyone") {
      raw.push({ target: t, rotation: await everyone(desk), managers: [] });
    } else if (!teamBlocked(t, desk)) {
      raw.push({ target: t, ...(await teamPeople(t.team_id as number, t.t_kind === "department" ? "department" : "team")) });
    }
  }
  const ids = raw.flatMap((g) => [...g.rotation, ...g.managers].map((p) => p.id));
  const avail = await availabilityFor(ids, now);
  const keep = (list: Person[]) => availableNow(list, avail, checks).filter((p) => !checks.exclude.has(p.id));
  const groups = raw
    .map((g) => ({ target: g.target, rotation: keep(g.rotation), managers: keep(g.managers), label: targetLabel(g.target) }))
    .filter((g) => g.rotation.length || g.managers.length);
  return { groups, avail };
}

/** The manager holding the fewest open leads (ties: name order). */
async function leastLoaded(people: Person[]): Promise<Person | null> {
  if (people.length <= 1) return people[0] ?? null;
  const rows = await db.all<{ id: string; n: number }>(
    `SELECT c.assigned_to AS id, COUNT(*) AS n FROM clients c
      WHERE c.assigned_to IN (?) AND c.status NOT IN ('won', 'lost') AND c.deleted_at IS NULL
      GROUP BY c.assigned_to`,
    [people.map((p) => p.id)],
  );
  const load = (id: string) => Number(rows.find((r) => r.id === id)?.n ?? 0);
  return [...people].sort((a, b) => load(a.id) - load(b.id))[0];
}

/** One group → a person. */
async function pickInGroup(g: Group, dryRun: boolean): Promise<{ agent: Agent; how: string } | null> {
  const t = g.target;
  if (t.target_type === "user") return g.rotation[0] ? { agent: g.rotation[0], how: "named in the rule" } : null;
  if (t.target_type === "team" && t.team_mode === "manager" && g.managers.length) {
    const m = await leastLoaded(g.managers);
    if (m) return { agent: m, how: `manager of ${t.t_name}` };
  }
  const pool = g.rotation.length ? g.rotation : g.managers;
  if (!pool.length) return null;
  if (t.target_type === "everyone") {
    // Fewest open leads first, so "everyone" spreads the work.
    const p = await leastLoaded(pool);
    return p ? { agent: p, how: "everyone on the desk, least busy" } : null;
  }
  const cursor = Number(t.team_rr_cursor) || 0;
  const slot = dryRun || pool.length === 1 ? cursor : await claimSlot("assignment_rule_targets", "team_rr_cursor", t.id, cursor);
  const p = pool[slot % pool.length];
  return { agent: p, how: g.rotation.length ? `${t.t_name}, in turn` : `${t.t_name} (manager; nobody else available)` };
}

type Single = { agent: Agent; how: string; group: Group } | { random: string[] } | null;

/** The "single" pick: the strategy chooses the group, the group names a person. */
async function pickSingle(rule: RuleRow, groups: Group[], dryRun: boolean): Promise<Single> {
  if (!groups.length) return null;
  const cursor = Number(rule.rr_cursor) || 0;
  let start = 0;
  if (rule.strategy === "random") {
    if (dryRun && groups.length > 1) return { random: groups.map((g) => g.label) };
    start = Math.floor(Math.random() * groups.length);
  } else if (rule.strategy === "round_robin" || rule.strategy === "weighted") {
    const slot = dryRun || groups.length === 1 ? cursor : await claimSlot("assignment_rules", "rr_cursor", rule.id, cursor);
    if (rule.strategy === "weighted") {
      const seq = weightedSequence(groups.map((g) => g.target.weight));
      start = seq[slot % seq.length] ?? 0;
    } else {
      start = slot % groups.length;
    }
  }
  for (let k = 0; k < groups.length; k++) {
    const g = groups[(start + k) % groups.length];
    const r = await pickInGroup(g, dryRun);
    if (r) return { ...r, group: g };
  }
  return null;
}

/** Everyone available in the rule (claim recipients, co-owners). */
function everybody(groups: Group[]): Agent[] {
  const out: Agent[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    const list = g.target.target_type === "team" && g.target.team_mode === "manager" && g.managers.length ? g.managers : g.rotation.length ? g.rotation : g.managers;
    for (const p of list) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push({ id: p.id, name: p.name, email: p.email });
      if (out.length >= MAX_GROUP) return out;
    }
  }
  return out;
}

const checksFor = (rule: RuleRow, exclude: Set<string> = new Set()): Checks => ({ onDuty: Boolean(Number(rule.only_on_duty)), caps: Boolean(Number(rule.respect_caps)), exclude });

/** What one rule does with a lead it applies to (moves cursors unless dryRun). */
async function decide(rule: RuleRow, ctx: LeadContext, dryRun: boolean): Promise<RuleDecision | { kind: "random"; pool: string[] } | null> {
  const { groups } = await loadGroups(rule, ctx.desk, checksFor(rule), ctx.now);
  if (!groups.length) return null;
  const m = meta(rule);
  if (m.distribution === "claim") {
    const recipients = everybody(groups);
    return recipients.length ? { kind: "offer", rule: m, recipients } : null;
  }
  const one = await pickSingle(rule, groups, dryRun);
  if (!one) return null;
  if ("random" in one) return { kind: "random", pool: one.random };
  const coOwners = m.distribution === "shared" ? everybody(groups).filter((a) => a.id !== one.agent.id) : [];
  return { kind: "assign", rule: m, agent: one.agent, how: one.how, coOwners };
}

/** What the rules do with this lead (moves the rotation cursors), or null. Never throws. */
export async function routeByRules(ctx: LeadContext): Promise<RuleDecision | null> {
  try {
    for (const rule of await activeRules(ctx.desk)) {
      if (notApplying(rule, cleanConditions(rule.conditions), ctx)) continue;
      const out = await decide(rule, ctx, false);
      if (out && out.kind !== "random") return out;
    }
  } catch (err) {
    console.error("[assign-rules] failed", err);
  }
  return null;
}

/**
 * The next person in a rule for a lead being moved on (not contacted in time, or an offer
 * nobody took): as for "single", skipping `exclude`. Ignores working hours when nobody on
 * duty is left, so the lead still goes somewhere.
 */
export async function nextInRule(ruleId: number, desk: Desk, exclude: string[]): Promise<{ agent: Agent; how: string } | null> {
  try {
    const rule = await ruleById(ruleId);
    if (!rule) return null;
    const ex = new Set(exclude);
    let { groups } = await loadGroups(rule, desk, checksFor(rule, ex), new Date());
    if (!groups.length && Number(rule.only_on_duty)) ({ groups } = await loadGroups(rule, desk, { onDuty: false, caps: Boolean(Number(rule.respect_caps)), exclude: ex }, new Date()));
    const one = await pickSingle(rule, groups, false);
    return one && !("random" in one) ? { agent: one.agent, how: one.how } : null;
  } catch (err) {
    console.error("[assign-rules] next in rule failed", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Preview (Automations → Lead routing: "Who gets the next lead?")
// ---------------------------------------------------------------------------

export type PreviewStep = { ruleId: number; ruleName: string; outcome: "no_match" | "nobody" | "picked" | "random" | "offer"; detail: string };

export type RulePreview = {
  steps: PreviewStep[];
  /** The person the rules would pick now, or null (random, offer, or no rule applies). */
  pick: { userId: string; name: string; ruleName: string; how: string; coOwners: string[] } | null;
  /** A random rule matched: one of these. */
  random: { ruleName: string; pool: string[] } | null;
  /** A claim rule matched: offered to these. */
  offer: { ruleName: string; recipients: string[]; minutes: number } | null;
};

/** What the rules would do for this lead right now, without moving any cursor. */
export async function previewRules(ctx: LeadContext): Promise<RulePreview> {
  const steps: PreviewStep[] = [];
  const empty = { pick: null, random: null, offer: null };
  for (const rule of await activeRules(ctx.desk)) {
    const why = notApplying(rule, cleanConditions(rule.conditions), ctx);
    if (why) {
      steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "no_match", detail: why });
      continue;
    }
    const out = await decide(rule, ctx, true);
    if (!out) {
      steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "nobody", detail: "applies, but nobody in it is available (off duty, on leave or at their cap)" });
      continue;
    }
    if (out.kind === "random") {
      steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "random", detail: `one of ${out.pool.join(", ")}` });
      return { steps, ...empty, random: { ruleName: rule.name, pool: out.pool } };
    }
    if (out.kind === "offer") {
      const names = out.recipients.map(staffName);
      steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "offer", detail: `offered to ${names.length} at once: ${names.join(", ")}` });
      return { steps, ...empty, offer: { ruleName: rule.name, recipients: names, minutes: out.rule.claimMinutes } };
    }
    const name = staffName(out.agent);
    const co = out.coOwners.map(staffName);
    steps.push({ ruleId: rule.id, ruleName: rule.name, outcome: "picked", detail: `${name} (${out.how})${co.length ? `, shared with ${co.join(", ")}` : ""}` });
    return { steps, ...empty, pick: { userId: out.agent.id, name, ruleName: rule.name, how: out.how, coOwners: co } };
  }
  return { steps, ...empty };
}
