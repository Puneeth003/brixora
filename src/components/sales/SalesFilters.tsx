"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Dropdown } from "@/components/Dropdown";

// Sales Overview header filters: the period as a pill segment (this week / month /
// quarter / custom range in a styled popover with two DatePickers) and the desk
// (admins only). Both just change the URL; the page reads ?period, ?from, ?to, ?desk.

const PERIODS = [
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "quarter", label: "This quarter" },
];

const DESK_OPTIONS = [
  { value: "all", label: "All desks" },
  { value: "sale", label: "Sale desk" },
  { value: "rent", label: "Rent desk" },
  { value: "buy", label: "Buy desk" },
];

export function SalesFilters({
  period,
  periodLabel,
  fromDay,
  toDay,
  today,
  desk,
  canPickDesk,
}: {
  period: string;
  /** Shown on the Custom pill when a custom range (or another period) is active. */
  periodLabel: string;
  fromDay: string;
  toDay: string;
  /** Today in India, "YYYY-MM-DD" (latest day that can be picked). */
  today: string;
  /** "all" | "sale" | "rent" | "buy" */
  desk: string;
  canPickDesk: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(fromDay);
  const [to, setTo] = useState(toDay);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    // Clicks inside the DatePicker's own pop-up are inside ref too (it renders in place).
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  function go(next: Record<string, string>) {
    const p = new URLSearchParams();
    const merged = { period, from: fromDay, to: toDay, desk, ...next };
    if (merged.period !== "month") p.set("period", merged.period);
    if (merged.period === "custom") {
      p.set("from", merged.from);
      p.set("to", merged.to);
    }
    if (canPickDesk) p.set("desk", merged.desk);
    start(() => router.push(`/admin/sales${p.size ? `?${p}` : ""}`));
  }

  const invalid = !from || !to || from > to;
  const preset = PERIODS.some((p) => p.key === period);

  return (
    <div className={`so-filters ${pending ? "is-pending" : ""}`}>
      {canPickDesk && (
        <Dropdown
          label="Desk"
          variant="field"
          options={DESK_OPTIONS}
          value={desk}
          onChange={(v) => go({ desk: v })}
          className="w-40"
          buttonClassName="rounded-full! py-2! text-[13px] font-semibold"
        />
      )}
      <div ref={ref} className="relative">
        <div className="so-seg-group" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className={`so-seg-btn ${period === p.key ? "is-on" : ""}`} onClick={() => go({ period: p.key })}>
              {p.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setFrom(fromDay);
              setTo(toDay);
              setOpen((o) => !o);
            }}
            aria-expanded={open}
            aria-haspopup="dialog"
            className={`so-seg-btn ${preset ? "" : "is-on"}`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
              <rect x="3.5" y="5" width="17" height="15" rx="2" />
              <path d="M3.5 10h17M8 3v4M16 3v4" />
            </svg>
            {preset ? "Custom" : periodLabel}
          </button>
        </div>
        {open && (
          <div role="dialog" aria-label="Custom date range" className="so-pop">
            <p className="so-pop-title">Custom date range</p>
            <div className="space-y-3">
              <div>
                <label>From</label>
                <DatePicker value={from} onChange={setFrom} max={to || today} placeholder="Start date" />
              </div>
              <div>
                <label>To</label>
                <DatePicker value={to} onChange={setTo} min={from} max={today} placeholder="End date" />
              </div>
            </div>
            <p className="mt-2 text-xs text-[#667085]">Up to a year. Both days are included.</p>
            <div className="so-pop-actions">
              <button type="button" className="so-btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                disabled={invalid || pending}
                className="so-btn so-btn-primary"
                onClick={() => {
                  setOpen(false);
                  go({ period: "custom", from, to });
                }}
              >
                Apply
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
