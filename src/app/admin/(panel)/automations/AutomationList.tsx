"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { deleteAutomation, duplicateAutomation, setAutomationEnabled } from "@/app/admin/automation-actions";
import { stepMeta, triggerMeta, type Channel, type StepType, type TriggerType } from "@/lib/automation-types";
import { ChannelIcons } from "@/components/admin/ChannelIcon";
import { formatDateTime } from "@/lib/format";

export type ListItem = {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  trigger: TriggerType;
  steps: number;
  icons: StepType[];
  /** WhatsApp / email / webhook / CRM: every channel its steps use. */
  channels: Channel[];
  /** Has a message set to "Review first" / "Schedule". */
  review: boolean;
  scheduled: boolean;
  runs: number;
  lastRun: string | null;
  inFlight: number;
  problems: number;
};

type RecipeCard = { key: string; name: string; description: string; trigger: TriggerType; channels: Channel[] };

export function AutomationList({ items, recipes }: { items: ListItem[]; recipes: RecipeCard[] }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = (it: ListItem) =>
    start(async () => {
      setError(null);
      const r = await setAutomationEnabled(it.id, !it.enabled);
      if (!r.ok) setError(`${it.name}: ${r.error}`);
      router.refresh();
    });
  const duplicate = (it: ListItem) =>
    start(async () => {
      const r = await duplicateAutomation(it.id);
      if (r.ok) router.push(`/admin/automations/${r.id}`);
      else setError(r.error);
    });
  const remove = async (it: ListItem) => {
    const ok = await confirm({
      title: `Delete “${it.name}”?`,
      message: it.inFlight ? `${it.inFlight} lead${it.inFlight === 1 ? " is" : "s are"} part-way through it; their journey stops.` : "Its run history is deleted too.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const r = await deleteAutomation(it.id);
      if (!r.ok) setError(r.error);
      router.refresh();
    });
  };

  return (
    <div className="space-y-8">
      {dialog}
      {error && <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 ring-1 ring-red-200">{error}</p>}

      {items.length > 0 && (
        <div className="grid gap-3">
          {items.map((it) => {
            const t = triggerMeta(it.trigger);
            return (
              <div key={it.id} className={`flex flex-wrap items-center gap-4 rounded-3xl bg-white p-5 ring-1 ring-[var(--s-border)] ${pending ? "opacity-80" : ""}`}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={it.enabled}
                  aria-label={it.enabled ? "Switch off" : "Switch on"}
                  onClick={() => toggle(it)}
                  className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${it.enabled ? "bg-emerald-500" : "bg-[var(--s-border-strong)]"}`}
                >
                  <span className={`size-5 rounded-full bg-white shadow transition-transform ${it.enabled ? "translate-x-5" : ""}`} />
                </button>
                <Link href={`/admin/automations/${it.id}`} className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-base font-extrabold text-[var(--s-text)]">
                    <ChannelIcons channels={it.channels} />
                    {it.name}
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${it.enabled ? "bg-emerald-50 text-emerald-700" : "bg-[var(--s-seg)] text-[var(--s-muted)]"}`}>{it.enabled ? "On" : "Off"}</span>
                    {it.review && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">Review first</span>}
                    {it.scheduled && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-800">Scheduled sends</span>}
                    {it.problems > 0 && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700">{it.problems} with errors this week</span>}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-[var(--s-muted)]">
                    <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 font-semibold text-[var(--s-text-2)]">
                      {t.icon} {t.label}
                    </span>
                    <span aria-hidden>→</span>
                    {it.icons.map((s, i) => (
                      <span key={i} title={stepMeta(s).label} className="grid size-6 place-items-center rounded-lg text-xs" style={{ background: `color-mix(in srgb, ${stepMeta(s).color} 14%, white)` }}>
                        {stepMeta(s).icon}
                      </span>
                    ))}
                    <span>
                      {it.steps} step{it.steps === 1 ? "" : "s"}
                    </span>
                  </p>
                </Link>
                <div className="text-right text-xs text-[var(--s-muted)]">
                  <p>
                    <b className="text-[var(--s-text)]">{it.runs}</b> run{it.runs === 1 ? "" : "s"}
                    {it.inFlight > 0 && <> · {it.inFlight} in progress</>}
                  </p>
                  <p>{it.lastRun ? `Last ${formatDateTime(it.lastRun)}` : "Not run yet"}</p>
                </div>
                <div className="flex gap-1.5">
                  <Link href={`/admin/automations/${it.id}/runs`} className="btn-secondary px-3 text-xs">
                    History
                  </Link>
                  <button type="button" onClick={() => duplicate(it)} className="btn-secondary px-3 text-xs">
                    Duplicate
                  </button>
                  <button type="button" onClick={() => remove(it)} className="btn-ghost px-3 text-xs text-red-600">
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <section>
        <h2 className="mb-1 text-lg font-extrabold">{items.length ? "Start from a recipe" : "Start with a recipe, or build your own"}</h2>
        <p className="mb-4 text-sm text-[var(--s-muted)]">Ready-made journeys you can change step by step. Nothing runs until you switch it on.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Link href="/admin/automations/new" className="grid place-items-center rounded-3xl border-2 border-dashed border-[var(--s-border-strong)] p-5 text-center hover:border-[var(--brand)]">
            <span>
              <span className="block text-2xl">＋</span>
              <span className="block font-extrabold">Blank automation</span>
              <span className="block text-sm text-[var(--s-muted)]">Pick a trigger and drag in steps</span>
            </span>
          </Link>
          {recipes.map((r) => (
            <Link key={r.key} href={`/admin/automations/new?recipe=${r.key}`} className="rounded-3xl bg-white p-5 ring-1 ring-[var(--s-border)] transition hover:ring-[var(--brand)]">
              <p className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--s-muted)]">
                <span>
                  {triggerMeta(r.trigger).icon} {triggerMeta(r.trigger).label}
                </span>
                <ChannelIcons channels={r.channels} size="sm" />
              </p>
              <p className="mt-1 font-extrabold">{r.name}</p>
              <p className="mt-1 text-sm text-[var(--s-muted)]">{r.description}</p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
