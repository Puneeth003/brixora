"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Dropdown, type DropdownOption } from "@/components/Dropdown";
import { DatePicker } from "@/components/DatePicker";
import { IconCalendar, IconColumns, IconList, IconSearch } from "./icons";

// Luca's filter bar for the Leads list: search with icon, compact filter selects
// (Brixora's Dropdown, restyled), the "added" date range (Brixora's DatePicker), Reset
// and, under it, the Table / Board switch. Every change goes to the URL (the server filters), the
// page goes back to 1; the search waits until typing pauses.

export type FilterValues = { q: string; type: string; agent: string; source: string; temp: string; tag: string; flag: string; from: string; to: string };
export type FilterSelect = { key: Exclude<keyof FilterValues, "q" | "from" | "to">; label: string; options: DropdownOption[]; searchable?: boolean };

export function FilterBar({
  values,
  selects,
  /** Query string of what the filters don't change (tab, view, rows per page). */
  keep,
  view,
  listHref,
  boardHref,
}: {
  values: FilterValues;
  selects: FilterSelect[];
  keep: Record<string, string>;
  view: "list" | "board";
  listHref: string;
  boardHref: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(values.q);
  const [seenQ, setSeenQ] = useState(values.q);
  if (seenQ !== values.q) {
    setSeenQ(values.q);
    setQ(values.q);
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function go(next: Partial<FilterValues>) {
    const merged = { ...values, ...next };
    const p = new URLSearchParams(keep);
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const qs = p.toString();
    start(() => router.push(`/admin/clients${qs ? `?${qs}` : ""}`, { scroll: false }));
  }

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const onSearch = (v: string) => {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (v.trim() !== values.q) go({ q: v.trim() });
    }, 450);
  };

  const any = Object.values(values).some(Boolean);

  return (
    <>
      <div className="crm-filterbar" aria-busy={pending}>
        <form
          role="search"
          className="crm-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (timer.current) clearTimeout(timer.current);
            go({ q: q.trim() });
          }}
        >
          <span className="crm-search-icon">
            <IconSearch />
          </span>
          <input type="text" value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Search name, phone, email, locality…" aria-label="Search leads" maxLength={60} />
        </form>
        {selects.map((s) => (
          <div key={s.key} className={`crm-fb-dd${values[s.key] ? " on" : ""}`}>
            <Dropdown
              label={s.label}
              value={values[s.key]}
              onChange={(v) => go({ [s.key]: v })}
              options={s.options}
              searchable={s.searchable}
              searchPlaceholder={`Search ${s.label.toLowerCase()}…`}
            />
          </div>
        ))}
        <div className="crm-date" title="Date added">
          <DatePicker value={values.from} onChange={(v) => go({ from: v })} max={values.to || undefined} placeholder="Added from" />
          <span className="crm-date-sep" aria-hidden>
            →
          </span>
          <DatePicker value={values.to} onChange={(v) => go({ to: v })} min={values.from || undefined} placeholder="to" />
          <IconCalendar />
        </div>
        <button
          type="button"
          className="crm-fb-btn dark"
          disabled={!any}
          onClick={() => {
            setQ("");
            go({ q: "", type: "", agent: "", source: "", temp: "", tag: "", flag: "", from: "", to: "" });
          }}
        >
          Reset
        </button>
      </div>
      <nav aria-label="View" className="crm-view-toggle">
        <Link href={listHref} scroll={false} aria-current={view === "list" ? "page" : undefined} className={`crm-view-btn${view === "list" ? " active" : ""}`}>
          <IconList />
          Table
        </Link>
        <Link href={boardHref} scroll={false} aria-current={view === "board" ? "page" : undefined} className={`crm-view-btn${view === "board" ? " active" : ""}`}>
          <IconColumns />
          Board
        </Link>
      </nav>
    </>
  );
}
