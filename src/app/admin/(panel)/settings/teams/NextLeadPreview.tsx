"use client";

import { useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { previewNextLead, type NextLeadPreview as Preview } from "@/app/admin/team-actions";
import { DESKS } from "@/lib/desks";

// Settings → Teams & assignment: "Who gets the next lead?" Runs the rules for a pretend lead
// without moving any rotation, so it can be tried as often as you like.

type Option = { value: string; label: string };

const STEP_TONE = {
  no_match: "text-[var(--s-muted)]",
  nobody: "text-amber-700",
  picked: "text-[var(--brand)]",
  random: "text-[var(--brand)]",
} as const;
const STEP_ICON = { no_match: "–", nobody: "!", picked: "✓", random: "✓" } as const;

export function NextLeadPreview({ sources, integrations }: { sources: Option[]; integrations: Option[] }) {
  const [desk, setDesk] = useState<string>("buy");
  const [source, setSource] = useState<string>(sources.find((s) => s.value === "website")?.value ?? sources[0]?.value ?? "");
  const [integrationId, setIntegrationId] = useState("");
  const [result, setResult] = useState<Preview | null>(null);
  const [pending, start] = useTransition();

  function test() {
    start(async () => setResult(await previewNextLead({ desk, source, integrationId })));
  }

  return (
    <section className="card p-6 sm:p-7">
      <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">Who gets the next lead?</h2>
      <p className="mt-1 text-sm text-[var(--s-muted)]">Try a pretend lead to see which rule picks it up and who it goes to. Nothing is assigned and no turn is used up.</p>

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Dropdown label="Desk" value={desk} onChange={setDesk} options={DESKS.map((d) => ({ value: d.value, label: d.label }))} />
        <Dropdown label="Source" value={source} onChange={setSource} options={sources} searchable={sources.length > 8} />
        <Dropdown label="Integration" value={integrationId} onChange={setIntegrationId} options={[{ value: "", label: "None" }, ...integrations]} />
      </div>
      <div className="mt-4">
        <button type="button" className="btn-primary" onClick={test} disabled={pending}>
          {pending ? "Checking…" : "Test"}
        </button>
      </div>

      {result && !result.ok && <p className="mt-4 text-sm font-bold text-[var(--s-late)]">{result.error}</p>}
      {result?.ok && (
        <div className="mt-5 space-y-3" aria-live="polite">
          <div className="rounded-2xl bg-[var(--s-brand-soft)] px-4 py-3">
            <p className="text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">Next lead goes to</p>
            <p className="mt-0.5 text-lg font-extrabold text-[var(--s-text)]">
              {result.rules.pick
                ? result.rules.pick.name
                : result.rules.random
                  ? `One of ${result.rules.random.pool.join(", ")} (random)`
                  : result.fallback
                    ? result.fallback.name
                    : "Nobody: it waits in Unassigned"}
            </p>
            <p className="text-sm text-[var(--s-text-2)]">
              {result.rules.pick
                ? `By the rule “${result.rules.pick.ruleName}” (${result.rules.pick.how}).`
                : result.rules.random
                  ? `By the rule “${result.rules.random.ruleName}”.`
                  : result.fallback
                    ? `No rule decides, so the ${result.deskName} round-robin does.`
                    : `No rule decides and nobody is set to the ${result.deskName}.`}
            </p>
            {!result.autoAssign && <p className="mt-2 text-sm font-semibold text-amber-800">Automatic assignment is off, so in practice the lead would wait in Unassigned.</p>}
          </div>
          {result.rules.steps.length > 0 && (
            <ol className="space-y-1.5 text-sm">
              {result.rules.steps.map((s) => (
                <li key={s.ruleId} className="flex gap-2">
                  <span className={`w-4 shrink-0 text-center font-extrabold ${STEP_TONE[s.outcome]}`} aria-hidden>
                    {STEP_ICON[s.outcome]}
                  </span>
                  <span>
                    <span className="font-bold text-[var(--s-text)]">{s.ruleName}</span>
                    <span className="text-[var(--s-muted)]">: {s.detail}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
