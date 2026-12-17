import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { autoAssignOn } from "@/lib/assign";
import { db } from "@/lib/db";
import { deskLabel, type Desk } from "@/lib/desks";
import { allSources, sourceLabel } from "@/lib/lead-sources";
import { IN_HOUSE_SQL, inHouseStaff, listTeams, staffName } from "@/lib/teams";
import type { AssignmentMatchType, AssignmentStrategy } from "@/lib/types";
import { pendingDraftCount } from "@/lib/lead-matches";
import { PageHeader } from "@/components/admin/ui";
import { LeadAssignmentSettings } from "@/components/admin/LeadAssignmentSettings";
import { RulesManager, type RuleView } from "../../settings/teams/RulesManager";
import { NextLeadPreview } from "../../settings/teams/NextLeadPreview";
import { AutomationTabs } from "../AutomationTabs";

export const metadata: Metadata = { title: "Lead routing" };

// Automations → Lead routing: who gets each new lead. The auto-assign switch, the assignment
// rules (by desk, source, integration; to people or teams) and a "who gets the next lead"
// preview. Teams themselves are set up in Settings → Teams. Admin only.
export default async function LeadRoutingPage() {
  const admin = await requireAdmin();
  await connection();

  const [teams, staff, sources, autoOn, integrations, ruleRows, targetRows, matches] = await Promise.all([
    listTeams(),
    inHouseStaff(),
    allSources(),
    autoAssignOn(),
    db.all<{ id: number; name: string; type: string; is_active: number }>("SELECT id, name, type, is_active FROM lead_integrations ORDER BY name, id"),
    db.all<{ id: number; name: string; desk: Desk | null; match_type: AssignmentMatchType; match_value: string | null; strategy: AssignmentStrategy; is_active: number }>(
      "SELECT id, name, desk, match_type, match_value, strategy, is_active FROM assignment_rules ORDER BY priority, id",
    ),
    db.all<{
      rule_id: number;
      target_type: "user" | "team";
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
    pendingDraftCount(admin).catch(() => 0),
  ]);

  const integrationName = (id: string | null) => {
    const i = integrations.find((x) => String(x.id) === id);
    return i ? i.name : "a deleted integration";
  };

  const rules: RuleView[] = ruleRows.map((r) => {
    const targets = targetRows
      .filter((t) => Number(t.rule_id) === Number(r.id))
      .map((t) => {
        if (t.target_type === "team") {
          const team = teams.find((x) => x.id === Number(t.team_id));
          const available = team ? team.members.filter((m) => m.active).length : 0;
          let note: string | null = null;
          if (!team) note = "Team deleted";
          else if (!team.isActive) note = "Team switched off";
          else if (r.desk && team.desk && team.desk !== r.desk) note = `Team works the ${deskLabel(team.desk)}`;
          else if (!available) note = "No one in this team yet";
          return {
            type: "team" as const,
            userId: null,
            teamId: Number(t.team_id),
            label: team ? team.name : "Deleted team",
            weight: Number(t.weight) || 1,
            teamMode: t.team_mode,
            note,
          };
        }
        return {
          type: "user" as const,
          userId: t.user_id,
          teamId: null,
          label: staffName({ name: t.u_name, email: t.u_email }),
          weight: Number(t.weight) || 1,
          teamMode: "round_robin" as const,
          note: Number(t.u_ok) ? null : "Not active: skipped",
        };
      });
    const matchLabel =
      r.match_type === "source"
        ? `Source: ${sourceLabel(sources, r.match_value)}`
        : r.match_type === "integration"
          ? `Integration: ${integrationName(r.match_value)}`
          : "Every lead";
    return {
      id: Number(r.id),
      name: r.name,
      desk: r.desk,
      matchType: r.match_type,
      matchValue: r.match_value,
      matchLabel,
      strategy: r.strategy,
      isActive: Boolean(Number(r.is_active)),
      targets,
    };
  });

  const staffOptions = staff.map((s) => ({ id: s.id, label: `${staffName(s)}${s.role === "admin" ? " (admin)" : ""}`, desk: s.desk }));
  const teamOptions = teams.map((t) => ({ id: t.id, label: t.name, desk: t.desk, isActive: t.isActive, size: t.members.filter((m) => m.active).length }));
  const sourceOptions = sources.map((s) => ({ value: s.key, label: s.isActive ? s.label : `${s.label} (hidden)` }));
  const integrationOptions = integrations.map((i) => ({
    value: String(i.id),
    label: `${i.name} · ${i.type === "fb_lead_ads" ? "Facebook / Instagram" : "Webhook"}${Number(i.is_active) ? "" : " (off)"}`,
  }));

  return (
    <>
      <AutomationTabs active="routing" matches={matches} />
      <PageHeader title="Lead routing" description="Decide who gets each new lead: automatic assignment, rules by desk and source, and who is next in line." />
      <div className="space-y-6">
        <LeadAssignmentSettings />

        <section className="card p-6 sm:p-7">
          <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">How a new lead finds its agent</h2>
          <ol className="mt-3 space-y-2 text-sm text-[var(--s-text-2)]">
            <li className="flex gap-3">
              <Step n={1} />
              <span>
                The <strong>assignment rules</strong> below are checked from the top. The first rule that fits the lead&apos;s desk and source, and has someone available,
                decides the agent.
              </span>
            </li>
            <li className="flex gap-3">
              <Step n={2} />
              <span>
                If no rule decides, the lead goes round-robin to the agents on its desk (whoever has the fewest open leads). If nobody is on that desk, it waits in
                Unassigned.
              </span>
            </li>
            <li className="flex gap-3">
              <Step n={3} />
              <span>
                After that, <Link href="/admin/automations" className="font-bold underline">Journeys</Link> can still reassign it (the Assign lead step).
              </span>
            </li>
          </ol>
          {!autoOn && (
            <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-800">
              Automatic assignment is switched off (above), so these rules are not used right now.
            </p>
          )}
        </section>

        <RulesManager rules={rules} staff={staffOptions} teams={teamOptions} sources={sourceOptions} integrations={integrationOptions} />

        <NextLeadPreview sources={sourceOptions} integrations={integrationOptions} />

        <p className="text-sm text-[var(--s-muted)]">
          Rules can send leads to a team. Teams, managers and team leads are set up in{" "}
          <Link href="/admin/settings/teams" className="font-bold underline">
            Settings → Teams
          </Link>
          .
        </p>
      </div>
    </>
  );
}

function Step({ n }: { n: number }) {
  return (
    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--s-brand-soft)] text-xs font-extrabold text-[var(--brand)]" aria-hidden>
      {n}
    </span>
  );
}
