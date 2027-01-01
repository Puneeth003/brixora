"use client";

import { useEffect, useRef, useState } from "react";
import { pastBroadcastsForAudience, searchBroadcastCustomers, type CustomerHit } from "@/app/admin/broadcast-actions";
import { Dropdown } from "@/components/Dropdown";
import { displayPhone, formatDateTime } from "@/lib/format";

export type PickedCustomer = { id: string; name: string; phone: string };

/** New broadcast → Audience → Choose customers: search leads and tick them one by one. */
export function CustomerPicker({ value, onChange }: { value: PickedCustomer[]; onChange: (v: PickedCustomer[]) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<CustomerHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const chosen = new Set(value.map((v) => v.id));

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const n = ++seq.current;
    const t = setTimeout(() => {
      setBusy(true);
      searchBroadcastCustomers(term)
        .then((r) => n === seq.current && setHits(r))
        .catch(() => n === seq.current && setHits([]))
        .finally(() => n === seq.current && setBusy(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const toggle = (h: PickedCustomer) => onChange(chosen.has(h.id) ? value.filter((v) => v.id !== h.id) : [...value, { id: h.id, name: h.name, phone: h.phone }]);
  const shown = q.trim().length >= 2 ? hits : null;

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="pick-q" className="label">
          Search leads by name or number
        </label>
        <input id="pick-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Divya or 98450" autoComplete="off" className="input" />
      </div>
      {shown && (
        <div className="max-h-72 divide-y divide-[var(--s-border)] overflow-y-auto rounded-2xl border border-[var(--s-border)] bg-white">
          {busy && !shown.length && <p className="p-3 text-sm text-[var(--s-muted)]">Searching…</p>}
          {!busy && !shown.length && <p className="p-3 text-sm text-[var(--s-muted)]">No leads match “{q.trim()}”.</p>}
          {shown.map((h) => {
            const on = chosen.has(h.id);
            return (
              <button key={h.id} type="button" onClick={() => toggle(h)} aria-pressed={on} className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-[var(--s-hover)] ${on ? "bg-[var(--s-brand-soft)]" : ""}`}>
                <span className={`grid size-5 shrink-0 place-items-center rounded-md border text-[11px] font-bold ${on ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--s-border-strong)]"}`} aria-hidden>
                  {on ? "✓" : ""}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{h.name}</span>
                  <span className="block text-xs text-[var(--s-muted)]">
                    {displayPhone(h.phone)} · {h.stage.replace(/_/g, " ")}
                    {h.agent ? ` · ${h.agent}` : ""}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {value.length > 0 ? (
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[var(--s-text-2)]">
              {value.length} chosen
            </p>
            <button type="button" onClick={() => onChange([])} className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-late)]">
              Clear all
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {value.map((v) => (
              <span key={v.id} className="inline-flex items-center gap-1 rounded-full bg-[var(--s-seg)] py-1 pr-1 pl-3 text-xs font-semibold">
                {v.name}
                <button type="button" onClick={() => toggle(v)} aria-label={`Remove ${v.name}`} className="grid size-5 place-items-center rounded-full hover:bg-white">
                  ✕
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-xs text-[var(--s-muted)]">Tick the customers who should get it. You can add more sources above or below too.</p>
      )}
    </div>
  );
}

const WHO = [
  { value: "all", label: "Everyone it went to" },
  { value: "delivered", label: "Only those it was delivered to" },
  { value: "read", label: "Only those who read it" },
  { value: "unread", label: "Only those who didn't read it" },
  { value: "replied", label: "Only those who replied" },
  { value: "not_replied", label: "Only those who didn't reply" },
  { value: "failed", label: "Only the failed ones (send again)" },
];

type Past = Awaited<ReturnType<typeof pastBroadcastsForAudience>>[number];

/** New broadcast → Audience → From a past broadcast. */
export function PastBroadcastPicker({ id, who, onChange }: { id: string; who: string; onChange: (patch: { pastId?: string; pastWho?: string }) => void }) {
  const [list, setList] = useState<Past[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    pastBroadcastsForAudience().then(setList, () => setError(true));
  }, []);
  const b = list?.find((x) => x.id === id);

  if (error) return <p className="text-xs font-bold text-[var(--s-late)]">Couldn&apos;t load past broadcasts. Reload the page.</p>;
  if (list && !list.length) return <p className="text-sm text-[var(--s-muted)]">No broadcasts have been sent yet.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label htmlFor="past-id" className="label">
          Broadcast
        </label>
        <Dropdown
          id="past-id"
          variant="field"
          label="Broadcast"
          searchable
          value={id}
          placeholder={list ? "Choose a past broadcast" : "Loading…"}
          onChange={(v) => onChange({ pastId: v })}
          options={(list ?? []).map((x) => ({ value: x.id, label: x.name, hint: `${formatDateTime(x.at)} · ${x.total} people` }))}
        />
      </div>
      <div>
        <label htmlFor="past-who" className="label">
          Send to
        </label>
        <Dropdown id="past-who" variant="field" label="Send to" value={who} onChange={(v) => onChange({ pastWho: v })} options={WHO} />
      </div>
      {b && (
        <p className="text-xs text-[var(--s-muted)] sm:col-span-2">
          It went to {b.total}: {b.read} read, {b.replied} replied, {b.failed} failed. Names carry over, and lead details (area, budget, agent) fill in for numbers that are leads. Opted-out numbers are left out.
        </p>
      )}
    </div>
  );
}
