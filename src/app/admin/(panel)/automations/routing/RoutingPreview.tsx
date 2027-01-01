"use client";

import { useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { previewRouting, type RoutingPreview as Preview } from "@/app/admin/routing-actions";
import { DESKS } from "@/lib/desks";
import { PROPERTY_CATEGORIES } from "@/lib/routing-types";
import type { LeadPick, Option } from "./view-types";

// Automations → Lead routing → Test routing: runs the rules for a real lead or a made-up one
// without assigning anything or using up anyone's turn.

const STEP_TONE = {
  no_match: "text-[var(--s-muted)]",
  nobody: "text-amber-700",
  picked: "text-[var(--brand)]",
  random: "text-[var(--brand)]",
  offer: "text-[var(--brand)]",
} as const;
const STEP_ICON = { no_match: "–", nobody: "!", picked: "✓", random: "✓", offer: "✓" } as const;

const CLIENT_TYPES = [
  { value: "", label: "Any client type" },
  { value: "buyer", label: "Buyer" },
  { value: "tenant", label: "Tenant" },
  { value: "seller", label: "Seller" },
  { value: "landlord", label: "Landlord" },
  { value: "investor", label: "Investor" },
];

export function RoutingPreview({ leads, sources, integrations, forms }: { leads: LeadPick[]; sources: Option[]; integrations: Option[]; forms: Option[] }) {
  const [mode, setMode] = useState<"lead" | "sample">(leads.length ? "lead" : "sample");
  const [leadId, setLeadId] = useState("");
  const [desk, setDesk] = useState("rent");
  const [clientType, setClientType] = useState("");
  const [category, setCategory] = useState("residential");
  const [source, setSource] = useState(sources.find((s) => s.value === "facebook")?.value ?? sources[0]?.value ?? "");
  const [integrationId, setIntegrationId] = useState("");
  const [formId, setFormId] = useState("");
  const [result, setResult] = useState<Preview | null>(null);
  const [pending, start] = useTransition();

  function test() {
    start(async () =>
      setResult(await (mode === "lead" ? previewRouting({ leadId }) : previewRouting({ desk, clientType, category, source, integrationId, formId }))),
    );
  }

  return (
    <section className="card p-6 sm:p-7">
      <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">Who would get this lead?</h2>
      <p className="mt-1 text-sm text-[var(--s-muted)]">
        See which rule picks a lead up and who it goes to right now (working hours, leave and caps included). Nothing is assigned and no turn is used up.
      </p>

      <div className="mt-4 inline-flex gap-0.5 rounded-2xl bg-[var(--s-seg)] p-1">
        {(
          [
            ["lead", "A recent lead"],
            ["sample", "A made-up lead"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={mode === k}
            onClick={() => {
              setMode(k);
              setResult(null);
            }}
            className={`rounded-xl px-3.5 py-1.5 text-sm font-bold ${mode === k ? "bg-white text-[var(--s-text)] shadow-sm" : "text-[var(--s-muted)]"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "lead" ? (
        <div className="mt-4 max-w-xl">
          {leads.length ? (
            <Dropdown label="Lead" value={leadId} onChange={setLeadId} placeholder="Choose a lead" searchable searchPlaceholder="Search by name…" options={leads} />
          ) : (
            <p className="text-sm text-[var(--s-muted)]">No leads yet.</p>
          )}
        </div>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Dropdown label="Desk" value={desk} onChange={setDesk} options={DESKS.map((d) => ({ value: d.value, label: d.label }))} />
          <Dropdown label="Client type" value={clientType} onChange={setClientType} options={CLIENT_TYPES} />
          <Dropdown label="Category" value={category} onChange={setCategory} options={[{ value: "", label: "Not known" }, ...PROPERTY_CATEGORIES]} />
          <Dropdown label="Source" value={source} onChange={setSource} options={sources} searchable={sources.length > 8} />
          <Dropdown label="Integration" value={integrationId} onChange={setIntegrationId} options={[{ value: "", label: "None" }, ...integrations]} />
          <Dropdown label="Facebook form" value={formId} onChange={setFormId} options={[{ value: "", label: "None" }, ...forms]} searchable={forms.length > 8} />
        </div>
      )}

      <div className="mt-4">
        <button type="button" className="btn-primary" onClick={test} disabled={pending || (mode === "lead" && !leadId)}>
          {pending ? "Checking…" : "Test"}
        </button>
      </div>

      {result && !result.ok && <p className="mt-4 text-sm font-bold text-[var(--s-late)]">{result.error}</p>}
      {result?.ok && (
        <div className="mt-5 space-y-3" aria-live="polite">
          <div className="rounded-2xl bg-[var(--s-brand-soft)] px-4 py-3">
            <p className="text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">{result.leadName ? `${result.leadName} would go to` : "The lead goes to"}</p>
            <p className="mt-0.5 text-lg font-extrabold text-[var(--s-text)]">
              {result.rules.pick
                ? result.rules.pick.name
                : result.rules.offer
                  ? `Offered to ${result.rules.offer.recipients.length} ${result.rules.offer.recipients.length === 1 ? "person" : "people"}: first to take it`
                  : result.rules.random
                    ? `One of ${result.rules.random.pool.join(", ")} (random)`
                    : result.fallback
                      ? result.fallback.name
                      : "Nobody: it waits in Unassigned"}
            </p>
            <p className="text-sm text-[var(--s-text-2)]">
              {result.rules.pick
                ? `By the rule “${result.rules.pick.ruleName}” (${result.rules.pick.how}).`
                : result.rules.offer
                  ? `By the rule “${result.rules.offer.ruleName}”: ${result.rules.offer.recipients.join(", ")}. Open for ${result.rules.offer.minutes} min.`
                  : result.rules.random
                    ? `By the rule “${result.rules.random.ruleName}”.`
                    : result.fallback
                      ? `No rule decides, so the ${result.deskName} round-robin does.`
                      : `No rule decides and nobody available is set to the ${result.deskName}.`}
            </p>
            {result.rules.pick && result.rules.pick.coOwners.length > 0 && (
              <p className="mt-1 text-sm text-[var(--s-text-2)]">Shared with: {result.rules.pick.coOwners.join(", ")}</p>
            )}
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
