"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { DatePicker } from "@/components/DatePicker";
import { PERIODS, type PeriodKey } from "@/lib/deal-period";

/**
 * Period for the Deals money view: a preset reopens the page at once; "Custom dates" shows
 * two date pickers and an Apply button. Other query params (tab, search) are kept; the
 * page number resets.
 */
export function PeriodPicker({ value, from, to, today }: { value: PeriodKey; from: string; to: string; today: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const [period, setPeriod] = useState<PeriodKey>(value);
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);

  const go = (next: PeriodKey, range?: { from: string; to: string }) => {
    const q = new URLSearchParams(sp.toString());
    q.delete("page");
    q.delete("from");
    q.delete("to");
    if (next === "month") q.delete("period");
    else q.set("period", next);
    if (range?.from) q.set("from", range.from);
    if (range?.to) q.set("to", range.to);
    const s = q.toString();
    start(() => router.push(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };

  return (
    <div className={`flex flex-wrap items-center gap-2 transition-opacity ${pending ? "opacity-60" : ""}`} aria-busy={pending}>
      <Dropdown
        label="Period"
        variant="field"
        value={period}
        onChange={(v) => {
          const next = v as PeriodKey;
          setPeriod(next);
          if (next !== "custom") go(next);
        }}
        options={PERIODS.map((p) => ({ value: p.value, label: p.label }))}
        className="w-auto min-w-44"
      />
      {period === "custom" && (
        <>
          <DatePicker value={f} onChange={setF} max={t || today} placeholder="From" className="w-40" />
          <span className="text-sm font-bold text-[var(--s-muted)]">to</span>
          <DatePicker value={t} onChange={setT} min={f || undefined} max={today} placeholder="To" className="w-40" />
          <button type="button" className="btn-primary px-4" disabled={!f && !t} onClick={() => go("custom", { from: f, to: t })}>
            Apply
          </button>
        </>
      )}
    </div>
  );
}
