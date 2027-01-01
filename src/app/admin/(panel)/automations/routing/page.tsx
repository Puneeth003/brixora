import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { autoAssignOn } from "@/lib/assign";
import { db } from "@/lib/db";
import { DESKS, deskLabel, type Desk } from "@/lib/desks";
import { allSources } from "@/lib/lead-sources";
import { IN_HOUSE_SQL, inHouseStaff, listTeams, staffName } from "@/lib/teams";
import { PROPERTY_TYPES } from "@/lib/constants";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { availabilityFor, istMidnight } from "@/lib/routing";
import { BHK_VALUES, PLATFORMS, PROPERTY_CATEGORIES, WEEKDAYS, cleanConditions, type ClaimFallback, type Distribution, type ReassignTo, type RuleCondition } from "@/lib/routing-types";
import { istInputValue } from "@/lib/time";
import type { AssignmentMatchType, AssignmentStrategy } from "@/lib/types";
import { pendingDraftCount } from "@/lib/lead-matches";
import { PageHeader, Tabs } from "@/components/admin/ui";
import { LeadAssignmentSettings } from "@/components/admin/LeadAssignmentSettings";
import { AutomationTabs } from "../AutomationTabs";
import { RoutingRules } from "./RoutingRules";
import { RoutingPreview } from "./RoutingPreview";
import { StaffAvailability } from "./StaffAvailability";
import { FormProfiles } from "./FormProfiles";
import type { AvailabilityView, ConditionChoices, CustomFieldPick, FormProfileView, RuleView, TargetView, UnitPick } from "./view-types";

export const metadata: Metadata = { title: "Lead routing" };

// Automations → Lead routing: who gets each new lead. Tabs:
//   Rules               the auto-assign switch and the routing rules (conditions; people, teams,
//                       departments or everyone; one person / offer to all / shared; not-contacted timer)
//   Test routing        who a real or made-up lead would go to right now
//   Availability & caps working days and hours, leave, lead caps per person
//   Facebook forms      what kind of lead each Facebook / Instagram form brings
// Teams and departments themselves are set up in Settings → Teams. Admin only.

const TABS = ["rules", "test", "availability", "forms"] as const;
type Tab = (typeof TABS)[number];

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const shortDate = (v: unknown) =>
  v ? new Date(v as string).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : null;

export default async function LeadRoutingPage({ searchParams }: Props) {
  const admin = await requireAdmin();
  await connection();
  const sp = await searchParams;
  const tab: Tab = TABS.includes(sp.tab as Tab) ? (sp.tab as Tab) : "rules";

  const [teams, staff, sources, autoOn, integrations, forms, matches, ruleCount] = await Promise.all([
    listTeams(),
    inHouseStaff(),
    allSources(),
    autoAssignOn(),
    db.all<{ id: number; name: string; type: string; is_active: number }>("SELECT id, name, type, is_active FROM lead_integrations ORDER BY name, id"),
    db
      .all<{
        id: number;
        form_id: string;
        form_name: string | null;
        category: string | null;
        listing_type: string | null;
        client_type: string | null;
        leads_count: number;
        last_seen_at: string | null;
        i_name: string | null;
      }>(
        `SELECT f.id, f.form_id, f.form_name, f.category, f.listing_type, f.client_type, f.leads_count, f.last_seen_at, i.name AS i_name
           FROM lead_form_profiles f LEFT JOIN lead_integrations i ON i.id = f.integration_id
          ORDER BY f.last_seen_at DESC, f.id DESC`,
      )
      .catch(() => []),
    pendingDraftCount(admin).catch(() => 0),
    db.count("SELECT COUNT(*) AS n FROM assignment_rules").catch(() => 0),
  ]);

  const sourceOptions = sources.map((s) => ({ value: s.key, label: s.isActive ? s.label : `${s.label} (hidden)` }));
  const integrationOptions = integrations.map((i) => ({
    value: String(i.id),
    label: `${i.name} · ${i.type === "fb_lead_ads" ? "Facebook / Instagram" : "Webhook"}${Number(i.is_active) ? "" : " (off)"}`,
  }));
  const formOptions = forms.map((f) => ({ value: f.form_id, label: f.form_name || `Form ${f.form_id}`, hint: f.i_name ?? undefined }));

  const tabs = [
    { key: "rules", label: "Rules", href: "/admin/automations/routing", count: ruleCount },
    { key: "test", label: "Test routing", href: "/admin/automations/routing?tab=test" },
    { key: "availability", label: "Availability & caps", href: "/admin/automations/routing?tab=availability" },
    { key: "forms", label: "Facebook forms", href: "/admin/automations/routing?tab=forms", count: forms.length },
  ];

  let body: React.ReactNode;
  if (tab === "test") {
    const leads = await db.all<{ id: string; name: string; desk: Desk | null; source: string | null; created_at: string }>(
      "SELECT id, name, desk, source, created_at FROM clients WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 200",
    );
    const srcLabel = (k: string | null) => sources.find((s) => s.key === k)?.label ?? k ?? "";
    body = (
      <RoutingPreview
        leads={leads.map((l) => ({ value: l.id, label: l.name, hint: [l.desk ? deskLabel(l.desk) : null, srcLabel(l.source), shortDate(l.created_at)].filter(Boolean).join(" · ") }))}
        sources={sourceOptions}
        integrations={integrationOptions}
        forms={formOptions}
      />
    );
  } else if (tab === "availability") {
    body = <StaffAvailability people={await availabilityView(staff)} />;
  } else if (tab === "forms") {
    const view: FormProfileView[] = forms.map((f) => ({
      id: Number(f.id),
      formId: f.form_id,
      formName: f.form_name,
      integration: f.i_name ?? "Deleted integration",
      category: f.category ?? "",
      listingType: f.listing_type ?? "",
      clientType: f.client_type ?? "",
      leads: Number(f.leads_count) || 0,
      lastSeen: shortDate(f.last_seen_at),
    }));
    body = <FormProfiles forms={view} />;
  } else {
    const [rules, tags, customFields] = await Promise.all([
      loadRules(teams),
      db.all<{ id: number; label: string }>("SELECT id, label FROM lead_tags WHERE is_active = 1 ORDER BY position, label").catch(() => []),
      db
        .all<{ field_key: string; label: string; options_json: unknown }>("SELECT field_key, label, options_json FROM lead_custom_fields WHERE is_active = 1 ORDER BY position, label")
        .catch(() => []),
    ]);
    const choices: ConditionChoices = {
      options: {
        desk: DESKS.map((d) => ({ value: d.value, label: d.label })),
        client_type: CLIENT_TYPES.map((t) => ({ value: t.value, label: t.label })),
        listing_type: [
          { value: "sale", label: "Buy / sell" },
          { value: "rent", label: "Rent" },
        ],
        category: PROPERTY_CATEGORIES,
        property_type: PROPERTY_TYPES.map((t) => ({ value: t.value, label: t.label })),
        bedrooms: BHK_VALUES,
        tag: tags.map((t) => ({ value: String(t.id), label: t.label })),
        source: sourceOptions,
        integration: integrationOptions,
        fb_form: formOptions,
        platform: PLATFORMS,
        weekday: WEEKDAYS,
      },
      customFields: customFields.map(
        (f): CustomFieldPick => ({
          key: f.field_key,
          label: f.label,
          options: Array.isArray(f.options_json) ? f.options_json.map(String) : [],
        }),
      ),
    };
    const parentName = (id: number | null) => teams.find((t) => t.id === id)?.name ?? null;
    const units: UnitPick[] = teams.map((t) => ({
      id: t.id,
      label: t.name,
      kind: t.kind,
      parentLabel: parentName(t.parentId),
      desk: t.desk,
      isActive: t.isActive,
      size: t.kind === "department" ? deptSize(teams, t.id) : t.members.filter((m) => m.active).length,
    }));
    const staffOptions = staff.map((s) => ({ id: s.id, label: `${staffName(s)}${s.role === "admin" ? " (admin)" : ""}`, desk: s.desk }));
    body = (
      <div className="space-y-6">
        <LeadAssignmentSettings />
        <section className="card p-6 sm:p-7">
          <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">How a new lead finds its agent</h2>
          <ol className="mt-3 space-y-2 text-sm text-[var(--s-text-2)]">
            <li className="flex gap-3">
              <Step n={1} />
              <span>
                The <strong>rules</strong> below are checked from the top. The first rule whose conditions all fit the lead (type, category, area, budget, Facebook form,
                campaign, time…) and that has someone available decides.
              </span>
            </li>
            <li className="flex gap-3">
              <Step n={2} />
              <span>
                A rule gives the lead to one person, offers it to everyone in the rule (first to take it gets it), or shares it between them. People on leave, off duty
                or at their cap are skipped (Availability &amp; caps tab).
              </span>
            </li>
            <li className="flex gap-3">
              <Step n={3} />
              <span>
                If no rule decides, the lead goes round-robin to the agents on its desk. If a rule has a not-contacted timer, the lead moves on when nobody calls or
                messages in time. <Link href="/admin/automations" className="font-bold underline">Journeys</Link> can still reassign it later.
              </span>
            </li>
          </ol>
          {!autoOn && (
            <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-800">
              Automatic assignment is switched off (above), so these rules are not used right now.
            </p>
          )}
        </section>
        <RoutingRules rules={rules} staff={staffOptions} units={units} choices={choices} />
      </div>
    );
  }

  return (
    <>
      <AutomationTabs active="routing" matches={matches} />
      <PageHeader title="Lead routing" description="Decide who gets each new lead: rules by lead type, category, area, source and Facebook form, to people, teams or departments." />
      <Tabs tabs={tabs} active={tab} />
      {body}
      <p className="mt-6 text-sm text-[var(--s-muted)]">
        Departments, teams, managers and team leads are set up in{" "}
        <Link href="/admin/settings/teams" className="font-bold underline">
          Settings → Teams
        </Link>
        .
      </p>
    </>
  );
}

function deptSize(teams: Awaited<ReturnType<typeof listTeams>>, id: number) {
  const ids = new Set<string>();
  for (const t of teams) {
    if (t.id === id || (t.parentId === id && t.isActive)) for (const m of t.members) if (m.active) ids.add(m.userId);
  }
  return ids.size;
}

async function loadRules(teams: Awaited<ReturnType<typeof listTeams>>): Promise<RuleView[]> {
  const [ruleRows, targetRows] = await Promise.all([
    db.all<{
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
      only_on_duty: number;
      respect_caps: number;
      reassign_minutes: number | null;
      reassign_to: ReassignTo;
      reassign_user_id: string | null;
      reassign_max: number;
      is_active: number;
    }>(
      `SELECT id, name, desk, match_type, match_value, conditions, strategy, distribution, claim_minutes, claim_fallback, claim_fallback_user_id,
              only_on_duty, respect_caps, reassign_minutes, reassign_to, reassign_user_id, reassign_max, is_active
         FROM assignment_rules ORDER BY priority, id`,
    ),
    db.all<{
      rule_id: number;
      target_type: "user" | "team" | "everyone";
      user_id: string | null;
      team_id: number | null;
      weight: number;
      team_mode: "round_robin" | "manager";
      u_name: string | null;
      u_email: string | null;
      u_ok: number | null;
    }>(
      `SELECT t.rule_id, t.target_type, t.user_id, t.team_id, t.weight, t.team_mode, u.name AS u_name, u.email AS u_email, ${IN_HOUSE_SQL} AS u_ok
         FROM assignment_rule_targets t LEFT JOIN users u ON u.id = t.user_id
        ORDER BY t.rule_id, t.position, t.id`,
    ),
  ]);

  return ruleRows.map((r) => {
    // Rules saved before conditions existed match on one source or integration: show that as a condition.
    const conditions: RuleCondition[] = cleanConditions(r.conditions);
    if (r.match_type === "source" && r.match_value) conditions.unshift({ field: "source", op: "in", values: [r.match_value] });
    if (r.match_type === "integration" && r.match_value) conditions.unshift({ field: "integration", op: "in", values: [r.match_value] });

    const targets: TargetView[] = targetRows
      .filter((t) => Number(t.rule_id) === Number(r.id))
      .map((t): TargetView => {
        const base = { weight: Number(t.weight) || 1, teamMode: t.team_mode, userId: null, teamId: null, unitKind: null };
        if (t.target_type === "everyone") return { ...base, type: "everyone", label: "Everyone", note: null };
        if (t.target_type === "team") {
          const team = teams.find((x) => x.id === Number(t.team_id));
          const size = team ? (team.kind === "department" ? deptSize(teams, team.id) : team.members.filter((m) => m.active).length) : 0;
          let note: string | null = null;
          if (!team) note = "Deleted";
          else if (!team.isActive) note = "Switched off";
          else if (r.desk && team.desk && team.desk !== r.desk) note = `Works the ${deskLabel(team.desk)}`;
          else if (!size) note = "No one in it yet";
          return { ...base, type: "team", teamId: Number(t.team_id), unitKind: team?.kind ?? "team", label: team ? team.name : "Deleted team", note };
        }
        return {
          ...base,
          type: "user",
          userId: t.user_id,
          label: staffName({ name: t.u_name, email: t.u_email }),
          teamMode: "round_robin",
          note: Number(t.u_ok) ? null : "Not active: skipped",
        };
      });

    return {
      id: Number(r.id),
      name: r.name,
      desk: r.desk,
      isActive: Boolean(Number(r.is_active)),
      conditions,
      strategy: r.strategy,
      distribution: r.distribution ?? "single",
      claimMinutes: Number(r.claim_minutes) || 10,
      claimFallback: r.claim_fallback ?? "in_turn",
      claimFallbackUserId: r.claim_fallback_user_id,
      onlyOnDuty: Boolean(Number(r.only_on_duty ?? 1)),
      respectCaps: Boolean(Number(r.respect_caps ?? 1)),
      reassignMinutes: r.reassign_minutes ? Number(r.reassign_minutes) : null,
      reassignTo: r.reassign_to ?? "next",
      reassignUserId: r.reassign_user_id,
      reassignMax: Number(r.reassign_max) || 2,
      targets,
    };
  });
}

async function availabilityView(staff: Awaited<ReturnType<typeof inHouseStaff>>): Promise<AvailabilityView[]> {
  const ids = staff.map((s) => s.id);
  if (!ids.length) return [];
  const [rows, avail, today, open] = await Promise.all([
    db
      .all<{
        user_id: string;
        accepts_leads: number;
        work_days: string;
        work_start: string | null;
        work_end: string | null;
        away_from: string | null;
        away_until: string | null;
        away_note: string | null;
        daily_cap: number | null;
        open_cap: number | null;
      }>("SELECT * FROM staff_availability WHERE user_id IN (?)", [ids])
      .catch(() => []),
    availabilityFor(ids),
    db
      .all<{ user_id: string; n: number }>("SELECT user_id, COUNT(*) AS n FROM lead_routing_log WHERE user_id IN (?) AND created_at >= ? AND how <> 'shared' GROUP BY user_id", [
        ids,
        istMidnight(),
      ])
      .catch(() => []),
    db
      .all<{ user_id: string; n: number }>(
        "SELECT assigned_to AS user_id, COUNT(*) AS n FROM clients WHERE assigned_to IN (?) AND status NOT IN ('won', 'lost') AND deleted_at IS NULL GROUP BY assigned_to",
        [ids],
      )
      .catch(() => []),
  ]);
  return staff.map((s) => {
    const r = rows.find((x) => x.user_id === s.id);
    const a = avail.get(s.id);
    const status: AvailabilityView["status"] = a?.blocked
      ? a.blocked.startsWith("not taking")
        ? "paused"
        : "away"
      : a?.capped
        ? "capped"
        : a?.offDuty
          ? "off_duty"
          : "available";
    return {
      userId: s.id,
      name: `${staffName(s)}${s.role === "admin" ? " (admin)" : ""}`,
      desk: s.desk,
      role: s.role,
      status,
      today: Number(today.find((x) => x.user_id === s.id)?.n ?? 0),
      open: Number(open.find((x) => x.user_id === s.id)?.n ?? 0),
      saved: r
        ? {
            acceptsLeads: Boolean(Number(r.accepts_leads)),
            workDays: String(r.work_days ?? "")
              .split(",")
              .map((d) => d.trim())
              .filter(Boolean),
            workStart: r.work_start,
            workEnd: r.work_end,
            awayFrom: r.away_from ? istInputValue(iso(r.away_from)) : null,
            awayUntil: r.away_until ? istInputValue(iso(r.away_until)) : null,
            awayNote: r.away_note,
            dailyCap: r.daily_cap == null ? null : Number(r.daily_cap),
            openCap: r.open_cap == null ? null : Number(r.open_cap),
          }
        : null,
    };
  });
}

function Step({ n }: { n: number }) {
  return (
    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--s-brand-soft)] text-xs font-extrabold text-[var(--brand)]" aria-hidden>
      {n}
    </span>
  );
}
