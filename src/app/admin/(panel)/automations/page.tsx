import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { parseAutomation, type AutomationRow } from "@/lib/automations";
import { MESSAGE_STEPS, RECIPES, flatten, journeyChannels, sendMode } from "@/lib/automation-types";
import { PageHeader } from "@/components/admin/ui";
import { AutomationList, type ListItem } from "./AutomationList";
import { AutomationTabs } from "./AutomationTabs";
import { pendingDraftCount } from "@/lib/lead-matches";

export const metadata: Metadata = { title: "Automations" };

export default async function AutomationsPage() {
  const staff = await requireFullAdmin();
  const [rows, waiting, failed, matches] = await Promise.all([
    db.all<AutomationRow>("SELECT * FROM automations ORDER BY enabled DESC, updated_at DESC"),
    db.all<{ automation_id: string; n: number }>("SELECT automation_id, COUNT(*) AS n FROM automation_runs WHERE status IN ('waiting', 'running') GROUP BY automation_id"),
    db.all<{ automation_id: string; n: number }>(
      "SELECT automation_id, COUNT(*) AS n FROM automation_runs WHERE (status = 'failed' OR error IS NOT NULL) AND created_at > UTC_TIMESTAMP(3) - INTERVAL 7 DAY GROUP BY automation_id",
    ),
    pendingDraftCount(staff).catch(() => 0),
  ]);
  const inFlight = new Map(waiting.map((w) => [w.automation_id, Number(w.n)]));
  const problems = new Map(failed.map((w) => [w.automation_id, Number(w.n)]));
  const items: ListItem[] = rows.map((r) => {
    const a = parseAutomation(r);
    return {
      id: a.id,
      name: a.name,
      description: a.description,
      enabled: a.enabled,
      trigger: a.trigger.type,
      steps: a.stepList.length,
      icons: a.stepList.slice(0, 6).map((s) => s.type),
      channels: journeyChannels(a.stepList),
      review: flatten(a.stepList).some((s) => MESSAGE_STEPS.includes(s.type) && sendMode(s.config) === "review"),
      scheduled: flatten(a.stepList).some((s) => MESSAGE_STEPS.includes(s.type) && sendMode(s.config) === "schedule"),
      runs: a.runs_total,
      lastRun: a.last_run_at,
      inFlight: inFlight.get(a.id) ?? 0,
      problems: problems.get(a.id) ?? 0,
    };
  });

  return (
    <>
      <AutomationTabs active="journeys" matches={matches} />
      <PageHeader
        title="Automations"
        count={items.length}
        description="Journeys that run by themselves: when something happens to a lead, send WhatsApp, wait, check, assign, tag and remind, like Make.com or Zapier."
        actions={
          <Link href="/admin/automations/new" className="btn-primary">
            + New automation
          </Link>
        }
      />
      <AutomationList items={items} recipes={RECIPES.map((r) => ({ key: r.key, name: r.name, description: r.description, trigger: r.trigger.type, channels: journeyChannels(r.steps()) }))} />
    </>
  );
}
