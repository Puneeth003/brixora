"use server";

import { revalidatePath } from "next/cache";
import { requireFullAdmin, requireStaff } from "@/lib/auth";
import { db, transaction } from "@/lib/db";
import { isDesk, deskLabel, type Desk } from "@/lib/desks";
import { logActivity, SETTINGS_ENTITY_ID } from "@/lib/activity";
import { autoAssignOn, nextAssignee } from "@/lib/assign";
import { MAX_WEIGHT, previewRules, type RulePreview } from "@/lib/assign-rules";
import { claimOffer } from "@/lib/lead-routing";
import { leadContext, sampleContext } from "@/lib/routing";
import { cleanConditions, type ClaimFallback, type Distribution, type PropertyCategory, type ReassignTo } from "@/lib/routing-types";
import { IN_HOUSE_SQL, staffName } from "@/lib/teams";
import { parseIstInput } from "@/lib/time";
import type { ActionState, AssignmentStrategy, ClientType, ListingType } from "@/lib/types";

// Automations → Lead routing (second version): rules with conditions and hand-out modes,
// the "who gets the next lead" preview, staff availability and caps, Facebook form
// categories, and taking an offered lead. Rules, availability and forms: real admins only
// (requireFullAdmin). Taking an offer: any staff member it was offered to.

const PAGE = "/admin/automations/routing";
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const toId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const text = (fd: FormData, key: string, max: number) => String(fd.get(key) ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const intIn = (v: unknown, min: number, max: number) => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Math.round(Number(s));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
};

const STRATEGIES: AssignmentStrategy[] = ["round_robin", "random", "first", "weighted"];
const DISTRIBUTIONS: Distribution[] = ["single", "claim", "shared"];
const FALLBACKS: ClaimFallback[] = ["in_turn", "user", "unassigned"];
const REASSIGN: ReassignTo[] = ["next", "manager", "user"];
const MAX_TARGETS = 50;

function refresh() {
  revalidatePath(PAGE);
  revalidatePath("/admin/settings/teams");
  revalidatePath("/admin/workload");
}

async function log(actorId: string, action: string, diff: Record<string, unknown>) {
  await logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action, actorType: "admin", actorId, diff });
}

async function inHouse(id: unknown) {
  if (!isUuid(id)) return null;
  return db.one<{ id: string; name: string | null; email: string | null }>(`SELECT u.id, u.name, u.email FROM users u WHERE u.id = ? AND ${IN_HOUSE_SQL}`, [id]);
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

type TargetInput = { type: "user" | "team" | "everyone"; userId: string | null; teamId: number | null; weight: number; teamMode: "round_robin" | "manager" };

function parseTargets(raw: unknown): TargetInput[] | null {
  try {
    const list = JSON.parse(String(raw ?? "[]"));
    if (!Array.isArray(list)) return null;
    return list.slice(0, MAX_TARGETS).map((t) => ({
      type: t?.type === "team" ? "team" : t?.type === "everyone" ? "everyone" : "user",
      userId: typeof t?.userId === "string" ? t.userId : null,
      teamId: toId(t?.teamId),
      weight: Math.min(MAX_WEIGHT, Math.max(1, Math.round(Number(t?.weight) || 1))),
      teamMode: t?.teamMode === "manager" ? "manager" : "round_robin",
    }));
  } catch {
    return null;
  }
}

export async function saveRoutingRule(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const id = toId(fd.get("id"));
  const name = text(fd, "name", 120);
  const deskRaw = fd.get("desk");
  const desk: Desk | null = isDesk(deskRaw) ? deskRaw : null;
  const strategy = String(fd.get("strategy") ?? "round_robin") as AssignmentStrategy;
  const distribution = String(fd.get("distribution") ?? "single") as Distribution;
  const claimFallback = String(fd.get("claim_fallback") ?? "in_turn") as ClaimFallback;
  const reassignTo = String(fd.get("reassign_to") ?? "next") as ReassignTo;
  const conditions = cleanConditions(String(fd.get("conditions") ?? "[]"));
  const targets = parseTargets(fd.get("targets"));

  if (name.length < 2) return { ok: false, error: "Give the rule a name, e.g. “Facebook rentals to the Rent team”." };
  if (!STRATEGIES.includes(strategy)) return { ok: false, error: "Choose the order people get leads in." };
  if (!DISTRIBUTIONS.includes(distribution)) return { ok: false, error: "Choose how the lead is handed out." };
  if (!FALLBACKS.includes(claimFallback) || !REASSIGN.includes(reassignTo)) return { ok: false, error: "Some options could not be read. Reload and try again." };
  if (!targets) return { ok: false, error: "The list of people and teams could not be read. Reload and try again." };

  const claimMinutes = intIn(fd.get("claim_minutes"), 1, 1440) ?? 10;
  let claimFallbackUser: string | null = null;
  if (distribution === "claim" && claimFallback === "user") {
    const u = await inHouse(fd.get("claim_fallback_user_id"));
    if (!u) return { ok: false, error: "Choose who gets the lead when nobody takes it." };
    claimFallbackUser = u.id;
  }
  const reassignOn = fd.get("reassign_on") === "1";
  const reassignMinutes = reassignOn ? intIn(fd.get("reassign_minutes"), 5, 10080) : null;
  if (reassignOn && !reassignMinutes) return { ok: false, error: "Say after how many minutes an uncontacted lead moves on." };
  let reassignUser: string | null = null;
  if (reassignOn && reassignTo === "user") {
    const u = await inHouse(fd.get("reassign_user_id"));
    if (!u) return { ok: false, error: "Choose who gets leads that weren't contacted in time." };
    reassignUser = u.id;
  }
  const reassignMax = intIn(fd.get("reassign_max"), 1, 10) ?? 2;

  // Keep only real, distinct targets: in-house staff, existing teams / departments, one "everyone".
  const userIds = [...new Set(targets.filter((t) => t.type === "user" && isUuid(t.userId)).map((t) => t.userId as string))];
  const teamIds = [...new Set(targets.filter((t) => t.type === "team" && t.teamId).map((t) => t.teamId as number))];
  const [okUsers, okTeams] = await Promise.all([
    userIds.length ? db.all<{ id: string }>(`SELECT u.id FROM users u WHERE u.id IN (?) AND ${IN_HOUSE_SQL}`, [userIds]) : [],
    teamIds.length ? db.all<{ id: number }>("SELECT id FROM teams WHERE id IN (?)", [teamIds]) : [],
  ]);
  const goodUser = new Set(okUsers.map((u) => u.id));
  const goodTeam = new Set(okTeams.map((t) => Number(t.id)));
  const seen = new Set<string>();
  const clean = targets.filter((t) => {
    const key = t.type === "user" ? `u:${t.userId}` : t.type === "team" ? `t:${t.teamId}` : "everyone";
    const ok = t.type === "user" ? goodUser.has(t.userId ?? "") : t.type === "team" ? goodTeam.has(t.teamId ?? 0) : true;
    if (!ok || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!clean.length) return { ok: false, error: "Add at least one person, team, department or “Everyone” to give these leads to." };

  const row = {
    name,
    desk,
    // Old-style matches become conditions in the editor, so saved rules match on conditions only.
    match_type: "any",
    match_value: null,
    conditions: conditions.length ? conditions : null,
    strategy,
    distribution,
    claim_minutes: claimMinutes,
    claim_fallback: claimFallback,
    claim_fallback_user_id: claimFallbackUser,
    only_on_duty: fd.get("only_on_duty") === "0" ? 0 : 1,
    respect_caps: fd.get("respect_caps") === "0" ? 0 : 1,
    reassign_minutes: reassignMinutes,
    reassign_to: reassignTo,
    reassign_user_id: reassignUser,
    reassign_max: reassignMax,
    is_active: fd.get("is_active") === "0" ? 0 : 1,
  };

  const saved = await transaction(async (tx) => {
    let ruleId = id;
    if (ruleId) {
      if (!(await tx.one("SELECT id FROM assignment_rules WHERE id = ? FOR UPDATE", [ruleId]))) return null;
      await tx.update("assignment_rules", row, "id = ?", [ruleId]);
      const old = await tx.all<{ team_id: number | null; team_rr_cursor: number }>("SELECT team_id, team_rr_cursor FROM assignment_rule_targets WHERE rule_id = ? AND target_type = 'team'", [ruleId]);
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
  if (!saved) return { ok: false, error: "That rule no longer exists." };

  await log(admin.userId, id ? "assignment_rule_edited" : "assignment_rule_created", {
    rule: name,
    desk,
    conditions: conditions.length,
    distribution,
    strategy,
    targets: clean.length,
    reassign_minutes: reassignMinutes,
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
      weight: t.weight,
      team_mode: t.type === "team" ? t.teamMode : "round_robin",
      team_rr_cursor: t.type === "team" ? (cursors.get(t.teamId ?? 0) ?? 0) : 0,
      position: position++,
    });
  }
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export type RoutingPreview =
  | { ok: false; error: string }
  | { ok: true; autoAssign: boolean; rules: RulePreview; fallback: { name: string } | null; deskName: string; leadName: string | null };

/** What routing would do for an existing lead (leadId) or a made-up one, without changing anything. */
export async function previewRouting(input: { leadId?: string; desk?: string; clientType?: string; category?: string; source?: string; integrationId?: string; formId?: string }): Promise<RoutingPreview> {
  await requireFullAdmin();
  try {
    let ctx;
    let leadName: string | null = null;
    if (input.leadId) {
      if (!isUuid(input.leadId)) return { ok: false, error: "Choose a lead." };
      const c = await db.one<{ name: string; desk: Desk | null; type: ClientType; listing_type: ListingType | null }>("SELECT name, desk, type, listing_type FROM clients WHERE id = ?", [input.leadId]);
      if (!c) return { ok: false, error: "That lead no longer exists." };
      leadName = c.name;
      const desk: Desk = c.desk ?? (c.listing_type === "rent" || c.type === "tenant" || c.type === "landlord" ? "rent" : c.type === "seller" ? "sale" : "buy");
      ctx = await leadContext(input.leadId, desk);
    } else {
      if (!isDesk(input.desk)) return { ok: false, error: "Choose a desk." };
      const types: ClientType[] = ["buyer", "tenant", "seller", "landlord", "investor"];
      const cats: PropertyCategory[] = ["residential", "commercial", "plot"];
      ctx = sampleContext({
        desk: input.desk,
        clientType: types.includes(input.clientType as ClientType) ? (input.clientType as ClientType) : null,
        category: cats.includes(input.category as PropertyCategory) ? (input.category as PropertyCategory) : null,
        source: String(input.source ?? "").slice(0, 60),
        integrationId: toId(input.integrationId),
        formId: input.formId ? String(input.formId).slice(0, 64) : null,
      });
    }
    if (!ctx) return { ok: false, error: "Couldn't read that lead." };
    const [autoAssign, rules] = await Promise.all([autoAssignOn(), previewRules(ctx)]);
    let fallback: { name: string } | null = null;
    if (!rules.pick && !rules.random && !rules.offer) {
      const next = await nextAssignee(ctx.desk);
      fallback = next ? { name: staffName(next) } : null;
    }
    return { ok: true, autoAssign, rules, fallback, deskName: deskLabel(ctx.desk), leadName };
  } catch (err) {
    console.error("[routing-actions] preview failed", err);
    return { ok: false, error: "Could not work out the routing. Try again." };
  }
}

// ---------------------------------------------------------------------------
// Availability and caps
// ---------------------------------------------------------------------------

export async function saveAvailability(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const user = await inHouse(fd.get("user_id"));
  if (!user) return { ok: false, error: "Choose an active staff member." };
  const days = fd
    .getAll("work_days")
    .map(String)
    .filter((d) => /^[1-7]$/.test(d));
  const hhmm = (k: string) => {
    const v = String(fd.get(k) ?? "").trim();
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null;
  };
  const start = hhmm("work_start");
  const end = hhmm("work_end");
  if ((start && !end) || (!start && end)) return { ok: false, error: "Give both a start and an end time, or leave both empty for any time." };
  const awayFrom = parseIstInput(fd.get("away_from"));
  const awayUntil = parseIstInput(fd.get("away_until"));
  if (awayFrom && awayUntil && awayUntil <= awayFrom) return { ok: false, error: "Leave must end after it starts." };
  const row = {
    accepts_leads: fd.get("accepts_leads") === "0" ? 0 : 1,
    work_days: [...new Set(days)].sort().join(","),
    work_start: start,
    work_end: end,
    away_from: awayFrom,
    away_until: awayUntil,
    away_note: awayFrom || awayUntil ? text(fd, "away_note", 200) || null : null,
    daily_cap: intIn(fd.get("daily_cap"), 1, 1000),
    open_cap: intIn(fd.get("open_cap"), 1, 10000),
  };
  await db.run(
    `INSERT INTO staff_availability (user_id, accepts_leads, work_days, work_start, work_end, away_from, away_until, away_note, daily_cap, open_cap)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE accepts_leads = VALUES(accepts_leads), work_days = VALUES(work_days), work_start = VALUES(work_start), work_end = VALUES(work_end),
       away_from = VALUES(away_from), away_until = VALUES(away_until), away_note = VALUES(away_note), daily_cap = VALUES(daily_cap), open_cap = VALUES(open_cap)`,
    [user.id, row.accepts_leads, row.work_days, row.work_start, row.work_end, row.away_from, row.away_until, row.away_note, row.daily_cap, row.open_cap],
  );
  await log(admin.userId, "staff_availability_saved", { member: staffName(user), ...row, away_from: awayFrom?.toISOString() ?? null, away_until: awayUntil?.toISOString() ?? null });
  refresh();
  return { ok: true, message: `Saved for ${staffName(user)}.` };
}

// ---------------------------------------------------------------------------
// Facebook / Instagram forms
// ---------------------------------------------------------------------------

export async function saveFormProfile(input: { id: number; category: string; listingType: string; clientType: string }): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const id = toId(input.id);
  if (!id) return { ok: false, error: "Unknown form." };
  const category = ["residential", "commercial", "plot"].includes(input.category) ? input.category : null;
  const listing = ["sale", "rent"].includes(input.listingType) ? input.listingType : null;
  const type = ["buyer", "tenant", "seller", "landlord", "investor"].includes(input.clientType) ? input.clientType : null;
  const changed = await db.update("lead_form_profiles", { category, listing_type: listing, client_type: type }, "id = ?", [id]);
  if (!changed && !(await db.one("SELECT 1 AS x FROM lead_form_profiles WHERE id = ?", [id]))) return { ok: false, error: "That form no longer exists." };
  await log(admin.userId, "lead_form_profile_saved", { form_profile_id: id, category, listing_type: listing, client_type: type });
  refresh();
  return { ok: true, message: "Saved. New leads from this form use it." };
}

// ---------------------------------------------------------------------------
// Taking an offered lead
// ---------------------------------------------------------------------------

export async function takeOffer(offerId: string): Promise<ActionState & { clientId?: string }> {
  const staff = await requireStaff();
  if (!isUuid(offerId)) return { ok: false, error: "Unknown offer." };
  const res = await claimOffer(offerId, staff.userId);
  revalidatePath("/admin/claims");
  revalidatePath("/admin/clients");
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, message: "It's yours. Call them now.", clientId: res.clientId };
}
