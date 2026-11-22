import type { Metadata } from "next";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientDeskExpr, DESKS, deskLabel, isDesk, type Desk } from "@/lib/desks";
import { stagesFor } from "@/lib/lead-stages";
import { allFieldDefs } from "@/lib/lead-fields";
import { Tabs } from "@/components/admin/ui";
import { SettingsFrame } from "../SettingsNav";
import { StagesEditor, type StageCounts } from "./StagesEditor";
import { FieldsEditor, type FieldRowView } from "./FieldsEditor";

export const metadata: Metadata = { title: "Lead stages & fields" };

// Settings → Lead stages & fields (admins). Stages: each desk's pipeline (add, rename,
// recolour, reorder, time limit, delete with a move of its leads). New / Won / Lost are
// fixed system stages: renameable, never deleted. Fields: custom lead fields per desk.

export default async function LeadStagesSettingsPage({ searchParams }: PageProps<"/admin/settings/lead-stages">) {
  await requireAdmin();
  await connection();
  const sp = await searchParams;
  const tab = sp.tab === "fields" ? "fields" : "stages";
  const deskParam = Array.isArray(sp.desk) ? sp.desk[0] : sp.desk;
  const desk: Desk = isDesk(deskParam) ? deskParam : "sale";

  const tabs = (
    <Tabs
      active={tab}
      tabs={[
        { key: "stages", label: "Stages", href: `/admin/settings/lead-stages?desk=${desk}` },
        { key: "fields", label: "Fields", href: `/admin/settings/lead-stages?tab=fields&desk=${desk}` },
      ]}
    />
  );

  return (
    <SettingsFrame
      active="lead-stages"
      title="Lead stages & fields"
      description="Each desk's pipeline: stages, colours, order and time limits, plus the extra fields you keep on a lead."
    >
      <div>
        {tabs}
        {tab === "stages" ? <StagesTab desk={desk} /> : <FieldsTab desk={isDesk(deskParam) ? deskParam : null} />}
      </div>
    </SettingsFrame>
  );
}

async function StagesTab({ desk }: { desk: Desk }) {
  const deskExpr = clientDeskExpr("c");
  const [stages, rows] = await Promise.all([
    stagesFor(desk),
    // Live leads per stage on this desk, and how many are over the stage's time limit.
    db
      .all<{ status: string; n: number; over: number }>(
        `SELECT c.status, COUNT(*) AS n,
                SUM(CASE WHEN ls.kind = 'open' AND ls.sla_hours IS NOT NULL
                          AND c.stage_changed_at < UTC_TIMESTAMP(3) - INTERVAL ls.sla_hours HOUR THEN 1 ELSE 0 END) AS over
           FROM clients c
           LEFT JOIN lead_stages ls ON ls.desk = ${deskExpr} AND ls.stage_key = c.status
          WHERE c.deleted_at IS NULL AND ${deskExpr} = ?
          GROUP BY c.status`,
        [desk],
      )
      .catch((err) => {
        console.error("[lead-stages] counts failed", err);
        return [];
      }),
  ]);
  const counts: StageCounts = Object.fromEntries(rows.map((r) => [r.status, { n: Number(r.n) || 0, over: Number(r.over) || 0 }]));
  const known = new Set(stages.map((s) => s.key));
  const orphans = rows.filter((r) => !known.has(r.status));
  const deskName = DESKS.find((d) => d.value === desk)!.short;

  return (
    <div className="space-y-5">
      <Tabs
        active={desk}
        tabs={DESKS.map((d) => ({ key: d.value, label: d.label, href: `/admin/settings/lead-stages?desk=${d.value}` }))}
        end={<p className="text-xs text-[var(--s-muted)]">{DESKS.find((d) => d.value === desk)!.description}</p>}
      />
      {orphans.length > 0 && (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          {orphans.reduce((a, r) => a + Number(r.n), 0)} lead(s) on the {deskLabel(desk).toLowerCase()} sit in a stage this desk doesn&apos;t have (
          {orphans.map((r) => r.status).join(", ")}), usually after a desk change. They show the stage&apos;s key until someone picks a stage on the lead page.
        </p>
      )}
      <StagesEditor key={`${desk}:${stages.map((s) => `${s.id}.${s.position}`).join(",")}`} desk={desk} deskName={deskName} stages={stages} counts={counts} />
      <section className="rounded-2xl bg-[var(--s-bg)] p-5 text-sm text-[var(--s-text-2)]">
        <h3 className="font-extrabold text-[var(--s-text)]">How stages work</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>New leads start in the entry stage. Logging a first call moves them to Contacted and a site visit to Site visit, when the desk has those stages.</li>
          <li>A time limit flags leads that stay in a stage too long: they show “Over time in stage” on the lead, the leads list and the dashboard.</li>
          <li>Won and Lost close the lead. Rename them to suit the desk (e.g. “Rented out”), but they always mean won and lost in deals and reports.</li>
        </ul>
      </section>
    </div>
  );
}

async function FieldsTab({ desk }: { desk: Desk | null }) {
  const defs = await allFieldDefs();
  // Leads with a value per field (keys are [a-z0-9_], safe in a JSON path).
  const safe = defs.filter((f) => /^[a-z][a-z0-9_]*$/.test(f.field_key));
  const used: Record<string, number> = {};
  if (safe.length) {
    const row = await db
      .one<Record<string, number>>(
        `SELECT ${safe.map((_, i) => `SUM(JSON_CONTAINS_PATH(c.custom_json, 'one', ?)) AS f${i}`).join(", ")}
           FROM clients c WHERE c.deleted_at IS NULL AND c.custom_json IS NOT NULL`,
        safe.map((f) => `$.${f.field_key}`),
      )
      .catch((err) => {
        console.error("[lead-fields] usage failed", err);
        return null;
      });
    safe.forEach((f, i) => (used[f.field_key] = Number(row?.[`f${i}`]) || 0));
  }
  const fields: FieldRowView[] = defs.map((f) => ({
    id: f.id,
    desk: f.desk,
    field_key: f.field_key,
    label: f.label,
    field_type: f.field_type,
    options_json: f.options_json,
    is_required: f.is_required,
    show_in_list: f.show_in_list,
    is_active: f.is_active,
    used: used[f.field_key] ?? 0,
  }));
  return <FieldsEditor key={fields.map((f) => f.id).join(",")} fields={fields} initialFilter={desk ?? "all"} />;
}
