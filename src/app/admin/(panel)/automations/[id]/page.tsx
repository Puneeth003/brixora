import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireFullAdmin } from "@/lib/auth";
import { loadAutomation } from "@/lib/automations";
import { RECIPES, type Trigger, type Step } from "@/lib/automation-types";
import { stageMap } from "@/lib/lead-stages";
import { mergedStages } from "@/lib/lead-stages-shared";
import { allSources } from "@/lib/lead-sources";
import { allTags } from "@/lib/lead-tags";
import { staffOptions } from "@/lib/crm";
import { db } from "@/lib/db";
import { Builder, type BuilderLookups } from "./Builder";

export const metadata: Metadata = { title: "Automation" };

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export default async function AutomationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireFullAdmin();
  const { id } = await params;
  const sp = await searchParams;

  let initial: { id: string | null; name: string; description: string; trigger: Trigger; steps: Step[]; oncePerLead: boolean; enabled: boolean };
  if (id === "new") {
    const recipe = RECIPES.find((r) => r.key === sp.recipe);
    initial = recipe
      ? { id: null, name: recipe.name, description: recipe.description, trigger: recipe.trigger, steps: recipe.steps(), oncePerLead: true, enabled: false }
      : { id: null, name: "", description: "", trigger: { type: "lead_created", config: {} }, steps: [], oncePerLead: true, enabled: false };
  } else {
    if (!isUuid(id)) notFound();
    const a = await loadAutomation(id);
    if (!a) notFound();
    initial = { id: a.id, name: a.name, description: a.description ?? "", trigger: a.trigger, steps: a.stepList, oncePerLead: a.once_per_lead, enabled: a.enabled };
  }

  const [stages, sources, tags, staff, broadcasts] = await Promise.all([
    stageMap(),
    allSources(),
    allTags(),
    staffOptions(),
    db.all<{ id: string; name: string }>("SELECT id, name FROM broadcasts ORDER BY created_at DESC LIMIT 60"),
  ]);
  const lookups: BuilderLookups = {
    stages: mergedStages(stages).map((s) => ({ value: s.key, label: s.label, color: s.color })),
    sources: sources.map((s) => ({ value: s.key, label: s.label })),
    tags: tags.filter((t) => t.isActive).map((t) => ({ value: String(t.id), label: t.label, color: t.color })),
    broadcasts: broadcasts.map((b) => ({ value: b.id, label: b.name })),
    staff: staff.filter((u) => u.agent_type !== "broker").map((u) => ({ value: u.id, label: `${u.name ?? u.email ?? "Unnamed"}${u.role === "admin" ? " (admin)" : ""}` })),
  };

  // Keyed so opening another automation, a recipe or a blank one starts fresh: Next keeps
  // the same component between /automations/[id] pages, and the builder's state with it.
  const key = initial.id ?? `new-${typeof sp.recipe === "string" ? sp.recipe : "blank"}-${String(sp.n ?? "")}`;
  return <Builder key={key} initial={initial} lookups={lookups} />;
}
