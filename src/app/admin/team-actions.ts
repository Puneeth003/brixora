"use server";

import { copyToBin } from "@/lib/bin";

import { revalidatePath } from "next/cache";
import { requireAdminFor } from "@/lib/auth";
import { db, transaction } from "@/lib/db";
import { deskLabel, isDesk, type Desk } from "@/lib/desks";
import { logActivity, SETTINGS_ENTITY_ID } from "@/lib/activity";
import { autoAssignOn, nextAssignee } from "@/lib/assign";
import { MAX_WEIGHT, previewRules, type RulePreview } from "@/lib/assign-rules";
import { allSources } from "@/lib/lead-sources";
import { IN_HOUSE_SQL, isTeamRole, staffName } from "@/lib/teams";
import type { ActionState, AssignmentMatchType, AssignmentStrategy, TeamRole } from "@/lib/types";

// Settings → Teams & assignment (feature: teams & assignment rules). Admin only: every
// action re-checks requireAdminFor("lead_setup"). Changes are logged to the activity log (Settings).

const PAGE = "/admin/settings/teams";
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const toId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const text = (fd: FormData, key: string, max: number) => String(fd.get(key) ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const deskFrom = (v: unknown): Desk | null => (isDesk(v) ? v : null);

const MATCH_TYPES: AssignmentMatchType[] = ["any", "source", "integration"];
const STRATEGIES: AssignmentStrategy[] = ["round_robin", "random", "first", "weighted"];
const MAX_TARGETS = 50;

function refresh() {
  revalidatePath(PAGE);
  revalidatePath("/admin/automations/routing");
  revalidatePath("/admin/workload");
}

async function log(actorId: string, action: string, diff: Record<string, unknown>) {
  await logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action, actorType: "admin", actorId, diff });
}

const isDuplicate = (e: unknown) => (e as { code?: string }).code === "ER_DUP_ENTRY";

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

export async function saveTeam(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(fd.get("id"));
  const name = text(fd, "name", 120);
  const desk = deskFrom(fd.get("desk"));
  const description = text(fd, "description", 500) || null;
  if (name.length < 2) return { ok: false, error: "Give the team a name." };

  try {
    if (id) {
      const changed = await db.update("teams", { name, desk, description }, "id = ?", [id]);
      if (!changed && !(await db.one("SELECT 1 FROM teams WHERE id = ?", [id]))) return { ok: false, error: "That team no longer exists." };
      await log(admin.userId, "team_edited", { team: name, desk, description });
    } else {
      await db.insert("teams", { name, desk, description, created_by: admin.userId });
      await log(admin.userId, "team_created", { team: name, desk });
    }
  } catch (e) {
    if (isDuplicate(e)) return { ok: false, error: `There is already a team called ${name}.` };
    throw e;
  }
  refresh();
  return { ok: true, message: id ? "Team saved." : "Team created." };
}

export async function setTeamActive(teamId: number, active: boolean): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(teamId);
  if (!id) return { ok: false, error: "Unknown team." };
  const changed = await db.update("teams", { is_active: active ? 1 : 0 }, "id = ? AND is_active = ?", [id, active ? 0 : 1]);
  if (changed) await log(admin.userId, active ? "team_on" : "team_off", { team_id: id });
  refresh();
  return { ok: true, message: active ? "Team switched on." : "Team switched off." };
}

export async function deleteTeam(teamId: number): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(teamId);
  if (!id) return { ok: false, error: "Unknown team." };
  const team = await db.one<{ name: string }>("SELECT name FROM teams WHERE id = ?", [id]);
  if (!team) return { ok: true, message: "Team deleted." };
  // Members and rule targets go with it (ON DELETE CASCADE) and come back on restore. Leads keep their agent.
  await copyToBin({
    kind: "team",
    entityId: String(id),
    label: team.name,
    detail: null,
    actorId: admin.userId,
    tables: [
      { table: "teams", where: "id = ?", values: [id] },
      { table: "team_members", where: "team_id = ?", values: [id] },
      { table: "assignment_rule_targets", where: "team_id = ?", values: [id] },
    ],
  });
  await log(admin.userId, "team_binned", { team: team.name });
  refresh();
  return { ok: true, message: `${team.name} moved to the bin.` };
}

export async function addTeamMember(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const teamId = toId(fd.get("team_id"));
  const userId = fd.get("user_id");
  const role = fd.get("role");
  if (!teamId) return { ok: false, error: "Unknown team." };
  if (!isUuid(userId)) return { ok: false, error: "Choose a person to add." };
  if (!isTeamRole(role)) return { ok: false, error: "Choose their role in the team." };

  const [team, user] = await Promise.all([
    db.one<{ name: string }>("SELECT name FROM teams WHERE id = ?", [teamId]),
    db.one<{ id: string; name: string | null; email: string | null }>(`SELECT u.id, u.name, u.email FROM users u WHERE u.id = ? AND ${IN_HOUSE_SQL}`, [userId]),
  ]);
  if (!team) return { ok: false, error: "That team no longer exists." };
  if (!user) return { ok: false, error: "Only active in-house agents and admins can be in a team." };

  try {
    await db.run("INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE role = VALUES(role)", [teamId, user.id, role]);
  } catch (e) {
    // Team deleted in between (foreign key): nothing to add to.
    if ((e as { code?: string }).code === "ER_NO_REFERENCED_ROW_2") return { ok: false, error: "That team no longer exists." };
    throw e;
  }
  await log(admin.userId, "team_member_added", { team: team.name, member: staffName(user), role });
  refresh();
  return { ok: true, message: `Added ${staffName(user)}.` };
}

export async function setTeamMemberRole(teamId: number, userId: string, role: TeamRole): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(teamId);
  if (!id || !isUuid(userId) || !isTeamRole(role)) return { ok: false, error: "Unknown team member." };
  const changed = await db.update("team_members", { role }, "team_id = ? AND user_id = ? AND role <> ?", [id, userId, role]);
  if (changed) await log(admin.userId, "team_member_role", { team_id: id, user_id: userId, role });
  refresh();
  return { ok: true, message: "Role updated." };
}

export async function removeTeamMember(teamId: number, userId: string): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(teamId);
  if (!id || !isUuid(userId)) return { ok: false, error: "Unknown team member." };
  const res = await db.run("DELETE FROM team_members WHERE team_id = ? AND user_id = ?", [id, userId]);
  if (res.affectedRows) await log(admin.userId, "team_member_removed", { team_id: id, user_id: userId });
  refresh();
  return { ok: true, message: "Removed from the team." };
}

// ---------------------------------------------------------------------------
// Assignment rules
// ---------------------------------------------------------------------------

type TargetInput = { type: "user" | "team"; userId?: string | null; teamId?: number | null; weight?: number; teamMode?: "round_robin" | "manager" };

function parseTargets(raw: unknown): TargetInput[] | null {
  try {
    const list = JSON.parse(String(raw ?? "[]"));
    if (!Array.isArray(list)) return null;
    return list.slice(0, MAX_TARGETS).map((t) => ({
      type: t?.type === "team" ? "team" : "user",
      userId: typeof t?.userId === "string" ? t.userId : null,
      teamId: toId(t?.teamId),
      weight: Math.min(MAX_WEIGHT, Math.max(1, Math.round(Number(t?.weight) || 1))),
      teamMode: t?.teamMode === "manager" ? "manager" : "round_robin",
    }));
  } catch {
    return null;
  }
}

export async function saveRule(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(fd.get("id"));
  const name = text(fd, "name", 120);
  const desk = deskFrom(fd.get("desk"));
  const matchType = String(fd.get("match_type") ?? "any") as AssignmentMatchType;
  const strategy = String(fd.get("strategy") ?? "round_robin") as AssignmentStrategy;
  const active = fd.get("is_active") !== "0";
  const targets = parseTargets(fd.get("targets"));

  if (name.length < 2) return { ok: false, error: "Give the rule a name, e.g. “Facebook leads to the Rent team”." };
  if (!MATCH_TYPES.includes(matchType)) return { ok: false, error: "Choose which leads the rule applies to." };
  if (!STRATEGIES.includes(strategy)) return { ok: false, error: "Choose how leads are shared." };
  if (!targets) return { ok: false, error: "The list of people and teams could not be read. Reload and try again." };

  let matchValue: string | null = null;
  if (matchType === "source") {
    matchValue = String(fd.get("match_source") ?? "").trim();
    if (!(await allSources()).some((s) => s.key === matchValue)) return { ok: false, error: "Choose a lead source." };
  } else if (matchType === "integration") {
    const integ = toId(fd.get("match_integration"));
    if (!integ || !(await db.one("SELECT 1 FROM lead_integrations WHERE id = ?", [integ]))) return { ok: false, error: "Choose an integration." };
    matchValue = String(integ);
  }

  // Keep only real, distinct targets: in-house staff and existing teams.
  const userIds = [...new Set(targets.filter((t) => t.type === "user" && isUuid(t.userId)).map((t) => t.userId as string))];
  const teamIds = [...new Set(targets.filter((t) => t.type === "team" && t.teamId).map((t) => t.teamId as number))];
  const [okUsers, okTeams] = await Promise.all([
    userIds.length ? db.all<{ id: string }>(`SELECT u.id FROM users u WHERE u.id IN (${userIds.map(() => "?").join(", ")}) AND ${IN_HOUSE_SQL}`, userIds) : [],
    teamIds.length ? db.all<{ id: number }>(`SELECT id FROM teams WHERE id IN (${teamIds.map(() => "?").join(", ")})`, teamIds) : [],
  ]);
  const goodUser = new Set(okUsers.map((u) => u.id));
  const goodTeam = new Set(okTeams.map((t) => Number(t.id)));
  const seen = new Set<string>();
  const clean = targets.filter((t) => {
    const key = t.type === "user" ? `u:${t.userId}` : `t:${t.teamId}`;
    const ok = t.type === "user" ? goodUser.has(t.userId ?? "") : goodTeam.has(t.teamId ?? 0);
    if (!ok || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!clean.length) return { ok: false, error: "Add at least one person or team to give these leads to." };

  const row = { name, desk, match_type: matchType, match_value: matchValue, strategy, is_active: active ? 1 : 0 };
  const result = await transaction(async (tx) => {
    let ruleId = id;
    if (ruleId) {
      const exists = await tx.one<{ id: number }>("SELECT id FROM assignment_rules WHERE id = ? FOR UPDATE", [ruleId]);
      if (!exists) return null;
      await tx.update("assignment_rules", row, "id = ?", [ruleId]);
      // Keep each surviving team's rotation position; the rest is rebuilt.
      const old = await tx.all<{ team_id: number | null; team_rr_cursor: number }>(
        "SELECT team_id, team_rr_cursor FROM assignment_rule_targets WHERE rule_id = ? AND target_type = 'team'",
        [ruleId],
      );
      await tx.run("DELETE FROM assignment_rule_targets WHERE rule_id = ?", [ruleId]);
      await insertTargets(tx, ruleId, clean, new Map(old.map((o) => [Number(o.team_id), Number(o.team_rr_cursor) || 0])));
    } else {
      const max = await tx.one<{ p: number | null }>("SELECT MAX(priority) AS p FROM assignment_rules");
      const res = await tx.insert("assignment_rules", { ...row, priority: (Number(max?.p) || 0) + 10, created_by: admin.userId });
      ruleId = Number(res.insertId);
      await insertTargets(tx, ruleId, clean, new Map());
    }
    return ruleId;
  });
  if (!result) return { ok: false, error: "That rule no longer exists." };

  await log(admin.userId, id ? "assignment_rule_edited" : "assignment_rule_created", {
    rule: name,
    desk,
    applies_to: matchType === "any" ? "every lead" : `${matchType}: ${matchValue}`,
    strategy,
    targets: clean.length,
  });
  refresh();
  return { ok: true, message: id ? "Rule saved." : "Rule added." };
}

async function insertTargets(tx: typeof db, ruleId: number, targets: TargetInput[], cursors: Map<number, number>) {
  let position = 0;
  for (const t of targets) {
    await tx.insert("assignment_rule_targets", {
      rule_id: ruleId,
      target_type: t.type,
      user_id: t.type === "user" ? t.userId : null,
      team_id: t.type === "team" ? t.teamId : null,
      weight: t.weight ?? 1,
      team_mode: t.type === "team" ? (t.teamMode ?? "round_robin") : "round_robin",
      team_rr_cursor: t.type === "team" ? (cursors.get(t.teamId ?? 0) ?? 0) : 0,
      position: position++,
    });
  }
}

export async function setRuleActive(ruleId: number, active: boolean): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(ruleId);
  if (!id) return { ok: false, error: "Unknown rule." };
  const changed = await db.update("assignment_rules", { is_active: active ? 1 : 0 }, "id = ? AND is_active = ?", [id, active ? 0 : 1]);
  if (changed) await log(admin.userId, active ? "assignment_rule_on" : "assignment_rule_off", { rule_id: id });
  refresh();
  return { ok: true, message: active ? "Rule switched on." : "Rule switched off." };
}

export async function deleteRule(ruleId: number): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(ruleId);
  if (!id) return { ok: false, error: "Unknown rule." };
  const rule = await db.one<{ name: string }>("SELECT name FROM assignment_rules WHERE id = ?", [id]);
  if (!rule) return { ok: true, message: "Rule deleted." };
  await copyToBin({
    kind: "rule",
    entityId: String(id),
    label: rule.name,
    detail: null,
    actorId: admin.userId,
    tables: [
      { table: "assignment_rules", where: "id = ?", values: [id] },
      { table: "assignment_rule_targets", where: "rule_id = ?", values: [id] },
    ],
  });
  await log(admin.userId, "assignment_rule_binned", { rule: rule.name });
  refresh();
  return { ok: true, message: `${rule.name} moved to the bin.` };
}

/** Moves a rule one place up (runs earlier) or down. Renumbers priorities 10, 20, 30… */
export async function moveRule(ruleId: number, direction: "up" | "down"): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = toId(ruleId);
  if (!id || (direction !== "up" && direction !== "down")) return { ok: false, error: "Unknown rule." };
  const moved = await transaction(async (tx) => {
    const rules = await tx.all<{ id: number }>("SELECT id FROM assignment_rules ORDER BY priority, id FOR UPDATE");
    const ids = rules.map((r) => Number(r.id));
    const at = ids.indexOf(id);
    const to = direction === "up" ? at - 1 : at + 1;
    if (at < 0 || to < 0 || to >= ids.length) return false;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    for (let i = 0; i < ids.length; i++) await tx.run("UPDATE assignment_rules SET priority = ? WHERE id = ?", [(i + 1) * 10, ids[i]]);
    return true;
  });
  if (moved) await log(admin.userId, "assignment_rules_reordered", { rule_id: id, direction });
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Preview: who gets the next lead?
// ---------------------------------------------------------------------------

export type NextLeadPreview =
  | { ok: false; error: string }
  | {
      ok: true;
      autoAssign: boolean;
      rules: RulePreview;
      /** No rule named anyone: the desk round-robin's next person (or null: Unassigned queue). */
      fallback: { name: string } | null;
      deskName: string;
    };

export async function previewNextLead(input: { desk: string; source: string; integrationId: string }): Promise<NextLeadPreview> {
  await requireAdminFor("lead_setup");
  const desk = deskFrom(input.desk);
  if (!desk) return { ok: false, error: "Choose a desk." };
  const source = String(input.source ?? "").trim().slice(0, 60);
  const integrationId = toId(input.integrationId);
  try {
    const [autoAssign, rules] = await Promise.all([autoAssignOn(), previewRules({ desk, source, integrationId })]);
    let fallback: { name: string } | null = null;
    if (!rules.pick && !rules.random) {
      const next = await nextAssignee(desk);
      fallback = next ? { name: staffName(next) } : null;
    }
    return { ok: true, autoAssign, rules, fallback, deskName: deskLabel(desk) };
  } catch (err) {
    console.error("[team-actions] preview failed", err);
    return { ok: false, error: "Could not work out the next agent. Try again." };
  }
}
