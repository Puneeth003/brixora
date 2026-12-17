"use client";

import { useState } from "react";
import { Dropdown } from "@/components/Dropdown";
import { DatePicker } from "@/components/DatePicker";
import type { ClientAudience } from "@/lib/broadcast";
import { formatPrice } from "@/lib/format";

// Broadcasts → New → CRM leads: every way to narrow the leads a broadcast goes to.
// Ready-made segments up top set several filters at once; below them the filters are
// grouped as who they are, when they came in, what they want and what they asked about.

export type Option = { value: string; label: string };
export type ListingOption = Option & { hint: string; live: boolean; leads: number };

export type LeadFilterState = {
  types: string[];
  statuses: string[];
  sources: string[];
  desks: string[];
  /** "any", a number of days, or "range" (receivedFrom / receivedTo). */
  received: string;
  receivedFrom: string;
  receivedTo: string;
  propertyIds: string[];
  enquiredLocalities: string[];
  /** As typed: "50L", "1.5 cr", "15k", "15000". */
  budgetMin: string;
  budgetMax: string;
  localities: string[];
  propertyTypes: string[];
  bedrooms: string[];
  temperatures: string[];
  agents: string[];
  tags: string[];
  /** "any", "never" or a number of days. */
  contact: string;
  followUp: string;
  openOnly: boolean;
  matchProperty: string;
};

export const EMPTY_LEAD_FILTERS: LeadFilterState = {
  types: [],
  statuses: [],
  sources: [],
  desks: [],
  received: "any",
  receivedFrom: "",
  receivedTo: "",
  propertyIds: [],
  enquiredLocalities: [],
  budgetMin: "",
  budgetMax: "",
  localities: [],
  propertyTypes: [],
  bedrooms: [],
  temperatures: [],
  agents: [],
  tags: [],
  contact: "any",
  followUp: "any",
  openOnly: false,
  matchProperty: "",
};

/** "50L" → 5000000, "1.5 cr" → 15000000, "15k" → 15000, "15,000" → 15000. Null when empty or unclear. */
export function parseMoney(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/[₹,\s]/g, "");
  if (!s) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)(cr|crore|crores|l|lac|lakh|lakhs|k|thousand)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  const mult = unit.startsWith("c") ? 1_00_00_000 : unit.startsWith("l") ? 1_00_000 : unit.startsWith("k") || unit === "thousand" ? 1_000 : 1;
  const v = Math.round(n * mult);
  return v > 0 ? v : null;
}

/** The filters as the server's audience spec. */
export function leadFiltersToSpec(f: LeadFilterState): ClientAudience {
  const days = Number(f.received);
  const contactDays = Number(f.contact);
  return {
    types: f.types,
    statuses: f.statuses,
    sources: f.sources,
    desks: f.desks,
    receivedDays: f.received !== "range" && days > 0 ? days : null,
    receivedFrom: f.received === "range" ? f.receivedFrom || null : null,
    receivedTo: f.received === "range" ? f.receivedTo || null : null,
    propertyIds: f.propertyIds,
    enquiredLocalities: f.enquiredLocalities,
    budgetMin: parseMoney(f.budgetMin),
    budgetMax: parseMoney(f.budgetMax),
    localities: f.localities,
    propertyTypes: f.propertyTypes,
    bedrooms: f.bedrooms.map(Number),
    temperatures: f.temperatures,
    agents: f.agents,
    tags: f.tags,
    contact: f.contact === "never" ? "never" : contactDays > 0 ? contactDays : null,
    followUp: f.followUp === "overdue" || f.followUp === "week" || f.followUp === "none" ? f.followUp : null,
    openOnly: f.openOnly,
    matchPropertyId: f.matchProperty || null,
  };
}

/** How many filters are set (for the "· 3 filters" badge). */
export function activeFilterCount(f: LeadFilterState) {
  const lists = [f.types, f.statuses, f.sources, f.desks, f.propertyIds, f.enquiredLocalities, f.localities, f.propertyTypes, f.bedrooms, f.temperatures, f.agents, f.tags];
  return (
    lists.filter((l) => l.length).length +
    (f.received !== "any" ? 1 : 0) +
    (f.budgetMin || f.budgetMax ? 1 : 0) +
    (f.contact !== "any" ? 1 : 0) +
    (f.followUp !== "any" ? 1 : 0) +
    (f.openOnly ? 1 : 0) +
    (f.matchProperty ? 1 : 0)
  );
}

const RECEIVED = [
  { value: "any", label: "Any time" },
  { value: "1", label: "Today (last 24 hours)" },
  { value: "7", label: "Last 7 days" },
  { value: "15", label: "Last 15 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 3 months" },
  { value: "180", label: "Last 6 months" },
  { value: "365", label: "Last 12 months" },
  { value: "range", label: "Between two dates…" },
];
const CONTACT = [
  { value: "any", label: "Any" },
  { value: "never", label: "Never contacted" },
  { value: "7", label: "Not contacted in 7 days" },
  { value: "30", label: "Not contacted in 30 days" },
  { value: "90", label: "Not contacted in 90 days" },
];
const FOLLOW_UP = [
  { value: "any", label: "Any" },
  { value: "overdue", label: "Follow-up overdue" },
  { value: "week", label: "Due in the next 7 days" },
  { value: "none", label: "No follow-up set" },
];
const DESKS = [
  { value: "sale", label: "Sale (sellers & buyers)" },
  { value: "rent", label: "Rent (landlords & tenants)" },
];
const TEMPS = [
  { value: "hot", label: "🔥 Hot" },
  { value: "warm", label: "Warm" },
  { value: "cold", label: "Cold" },
];
const BHK = [
  { value: "1", label: "1 BHK" },
  { value: "2", label: "2 BHK" },
  { value: "3", label: "3 BHK" },
  { value: "4", label: "4+ BHK" },
];
// Budget shortcuts per side (₹): sale in lakhs and crores, rent per month.
const SALE_BUDGETS: [string, string, string][] = [
  ["Under ₹50 L", "", "50L"],
  ["₹50 L – 1 Cr", "50L", "1cr"],
  ["₹1 – 2 Cr", "1cr", "2cr"],
  ["Above ₹2 Cr", "2cr", ""],
];
const RENT_BUDGETS: [string, string, string][] = [
  ["Under ₹15k", "", "15k"],
  ["₹15k – 30k", "15k", "30k"],
  ["₹30k – 60k", "30k", "60k"],
  ["Above ₹60k", "60k", ""],
];

export function Chips({ label, options, value, onChange }: { label: string; options: Option[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!options.length) return null;
  return (
    <div>
      <p className="mb-1.5 text-xs font-bold text-[var(--s-muted)]">
        {label} <span className="font-medium">{value.length ? `· ${value.length} chosen` : "· any"}</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                on
                  ? "border-[var(--brand)] bg-[var(--s-brand-soft)] text-[var(--brand)]"
                  : "border-[var(--s-border-strong)] bg-white text-[var(--s-text-2)] hover:border-[#c3c9c5] hover:bg-[var(--s-hover)]"
              }`}
            >
              {on && (
                <svg viewBox="0 0 20 20" className="size-3" fill="currentColor" aria-hidden>
                  <path d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z" />
                </svg>
              )}
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-2xl bg-[var(--s-hover)] p-4">
      <legend className="sr-only">{title}</legend>
      <div>
        <p className="text-xs font-extrabold tracking-wide text-[var(--s-text)] uppercase">{title}</p>
        {hint && <p className="text-xs text-[var(--s-muted)]">{hint}</p>}
      </div>
      {children}
    </fieldset>
  );
}

/** Chosen items as removable pills (listings, localities). */
function Picked({ items, onRemove }: { items: { value: string; label: string }[]; onRemove: (value: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((it) => (
        <li key={it.value} className="inline-flex max-w-full items-center gap-1 rounded-full bg-white py-1 pr-1 pl-3 text-xs font-bold text-[var(--s-text)] shadow-[var(--s-field-shadow)]">
          <span className="truncate">{it.label}</span>
          <button
            type="button"
            onClick={() => onRemove(it.value)}
            aria-label={`Remove ${it.label}`}
            className="grid size-6 shrink-0 place-items-center rounded-full text-[var(--s-muted)] hover:bg-[var(--s-seg)] hover:text-[var(--s-text)]"
          >
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

export function LeadFilters({
  value: f,
  onChange,
  types,
  statuses,
  sources,
  agents,
  tags,
  localities,
  propertyTypes,
  listings,
}: {
  value: LeadFilterState;
  onChange: (patch: Partial<LeadFilterState>) => void;
  types: Option[];
  statuses: Option[];
  sources: Option[];
  agents: Option[];
  tags: Option[];
  localities: string[];
  propertyTypes: Option[];
  listings: ListingOption[];
}) {
  const [showAll, setShowAll] = useState(activeFilterCount(f) > 0);
  const count = activeFilterCount(f);
  const listingName = (id: string) => listings.find((l) => l.value === id)?.label ?? "A listing";
  const rent = f.desks.length === 1 && f.desks[0] === "rent";
  const budgetShortcuts = rent ? RENT_BUDGETS : SALE_BUDGETS;
  const bMin = parseMoney(f.budgetMin);
  const bMax = parseMoney(f.budgetMax);
  const badMin = Boolean(f.budgetMin.trim()) && bMin === null;
  const badMax = Boolean(f.budgetMax.trim()) && bMax === null;
  const wonLost = statuses.filter((s) => s.value === "won" || s.value === "lost").map((s) => s.value);

  // Ready-made segments: each replaces the filters with a common campaign audience.
  const SEGMENTS: { label: string; hint: string; set: Partial<LeadFilterState> }[] = [
    { label: "New this week, not contacted", hint: "Say hello before they go cold", set: { received: "7", contact: "never" } },
    { label: "Hot leads", hint: "Open leads marked hot", set: { temperatures: ["hot"], openOnly: true } },
    { label: "Gone quiet", hint: "Open, no contact in 30 days", set: { contact: "30", openOnly: true } },
    { label: "Follow-ups overdue", hint: "Promised a call back", set: { followUp: "overdue", openOnly: true } },
    ...(wonLost.includes("lost") ? [{ label: "Win back lost leads", hint: "Lost in the last 6 months", set: { statuses: ["lost"], received: "180" } }] : []),
    { label: "Announce a new listing", hint: "People whose needs fit it", set: { openOnly: true } },
  ];
  const applySegment = (s: (typeof SEGMENTS)[number]) => {
    onChange({ ...EMPTY_LEAD_FILTERS, ...s.set });
    setShowAll(true);
    if (s.label === "Announce a new listing") requestAnimationFrame(() => document.getElementById("lf-match")?.focus());
  };

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-xs font-bold text-[var(--s-muted)]">Quick segments</p>
        <div className="flex flex-wrap gap-2">
          {SEGMENTS.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => applySegment(s)}
              title={s.hint}
              className="rounded-xl border border-[var(--s-border-strong)] bg-white px-3 py-2 text-left text-xs font-bold text-[var(--s-text)] hover:border-[var(--brand)] hover:bg-[var(--s-brand-soft)]"
            >
              {s.label}
              <span className="block text-[11px] font-medium text-[var(--s-muted)]">{s.hint}</span>
            </button>
          ))}
        </div>
      </div>

      <Group title="Who">
        <Chips label="Side" options={DESKS} value={f.desks} onChange={(desks) => onChange({ desks: desks.slice(-1) })} />
        <Chips label="Type" options={types} value={f.types} onChange={(v) => onChange({ types: v })} />
        <Chips label="Stage" options={statuses} value={f.statuses} onChange={(v) => onChange({ statuses: v })} />
        <label className="flex items-center gap-2 text-xs font-bold text-[var(--s-text-2)]">
          <input type="checkbox" checked={f.openOnly} onChange={(e) => onChange({ openOnly: e.target.checked })} className="size-4" />
          Open leads only (leave out won and lost)
        </label>
      </Group>

      {!showAll ? (
        <button type="button" onClick={() => setShowAll(true)} className="text-sm font-bold text-[var(--brand)] hover:underline">
          + More filters: date received, enquired properties, budget, location, BHK, agent…
        </button>
      ) : (
        <>
          <Group title="When" hint="When the lead came in, and how recently we spoke to them.">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="lf-received" className="label">
                  Lead received
                </label>
                <Dropdown id="lf-received" variant="field" label="Lead received" value={f.received} onChange={(received) => onChange({ received })} options={RECEIVED} />
              </div>
              <div>
                <label htmlFor="lf-contact" className="label">
                  Last contacted
                </label>
                <Dropdown id="lf-contact" variant="field" label="Last contacted" value={f.contact} onChange={(contact) => onChange({ contact })} options={CONTACT} />
              </div>
            </div>
            {f.received === "range" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="label">From</span>
                  <DatePicker value={f.receivedFrom} onChange={(receivedFrom) => onChange({ receivedFrom })} max={f.receivedTo || undefined} placeholder="Any date" />
                </div>
                <div>
                  <span className="label">To</span>
                  <DatePicker value={f.receivedTo} onChange={(receivedTo) => onChange({ receivedTo })} min={f.receivedFrom || undefined} placeholder="Today" />
                </div>
              </div>
            )}
            <div className="sm:max-w-[calc(50%-0.375rem)]">
              <label htmlFor="lf-follow" className="label">
                Follow-up
              </label>
              <Dropdown id="lf-follow" variant="field" label="Follow-up" value={f.followUp} onChange={(followUp) => onChange({ followUp })} options={FOLLOW_UP} />
            </div>
          </Group>

          <Group title="Enquired about" hint="The listings or areas they asked about on the website, WhatsApp or a portal.">
            <div>
              <label htmlFor="lf-props" className="label">
                Enquired properties
              </label>
              <Dropdown
                id="lf-props"
                variant="field"
                label="Add a property"
                placeholder="Add a property…"
                searchable
                searchPlaceholder="Search reference, title or locality"
                value=""
                onChange={(id) => id && !f.propertyIds.includes(id) && onChange({ propertyIds: [...f.propertyIds, id] })}
                options={listings.filter((l) => !f.propertyIds.includes(l.value)).map((l) => ({ value: l.value, label: l.label, hint: l.hint }))}
              />
              <div className="mt-2">
                <Picked items={f.propertyIds.map((id) => ({ value: id, label: listingName(id) }))} onRemove={(id) => onChange({ propertyIds: f.propertyIds.filter((x) => x !== id) })} />
              </div>
            </div>
            <Chips
              label="Enquired about a property in"
              options={localities.map((l) => ({ value: l, label: l }))}
              value={f.enquiredLocalities}
              onChange={(v) => onChange({ enquiredLocalities: v })}
            />
          </Group>

          <Group title="What they want" hint="Their requirement, or the listing they enquired about when they didn't give one.">
            <div>
              <p className="mb-1.5 text-xs font-bold text-[var(--s-muted)]">
                Budget {rent ? "(rent per month)" : f.desks.length === 1 ? "(sale price)" : "(pick Sale or Rent above; amounts under ₹5 L count as monthly rent)"}
              </p>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {budgetShortcuts.map(([label, min, max]) => {
                  const on = f.budgetMin === min && f.budgetMax === max;
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={on}
                      onClick={() => onChange(on ? { budgetMin: "", budgetMax: "" } : { budgetMin: min, budgetMax: max })}
                      className={`rounded-full border px-3 py-1 text-xs font-bold ${
                        on ? "border-[var(--brand)] bg-[var(--s-brand-soft)] text-[var(--brand)]" : "border-[var(--s-border-strong)] bg-white text-[var(--s-text-2)] hover:bg-[var(--s-hover)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:max-w-md">
                <div>
                  <label htmlFor="lf-bmin" className="label">
                    Min
                  </label>
                  <input
                    id="lf-bmin"
                    value={f.budgetMin}
                    onChange={(e) => onChange({ budgetMin: e.target.value })}
                    placeholder={rent ? "e.g. 15k" : "e.g. 50L"}
                    aria-invalid={badMin}
                    aria-describedby="lf-bmin-note"
                    className="input"
                  />
                  <p id="lf-bmin-note" className={`mt-1 text-xs ${badMin ? "font-bold text-[var(--s-late)]" : "text-[var(--s-muted)]"}`}>
                    {badMin ? "Try 50L, 1.5cr or 15k" : bMin ? formatPrice(bMin) : "Any"}
                  </p>
                </div>
                <div>
                  <label htmlFor="lf-bmax" className="label">
                    Max
                  </label>
                  <input
                    id="lf-bmax"
                    value={f.budgetMax}
                    onChange={(e) => onChange({ budgetMax: e.target.value })}
                    placeholder={rent ? "e.g. 30k" : "e.g. 1.2cr"}
                    aria-invalid={badMax}
                    aria-describedby="lf-bmax-note"
                    className="input"
                  />
                  <p id="lf-bmax-note" className={`mt-1 text-xs ${badMax ? "font-bold text-[var(--s-late)]" : "text-[var(--s-muted)]"}`}>
                    {badMax ? "Try 50L, 1.5cr or 15k" : bMax ? formatPrice(bMax) : "Any"}
                  </p>
                </div>
              </div>
            </div>
            <Chips label="Location" options={localities.map((l) => ({ value: l, label: l }))} value={f.localities} onChange={(v) => onChange({ localities: v })} />
            <Chips label="Property type" options={propertyTypes} value={f.propertyTypes} onChange={(v) => onChange({ propertyTypes: v })} />
            <Chips label="BHK" options={BHK} value={f.bedrooms} onChange={(v) => onChange({ bedrooms: v })} />
          </Group>

          <Group title="How hot, and whose" hint="Lead temperature, the agent working it, its tags and where it came from.">
            <Chips label="Temperature" options={TEMPS} value={f.temperatures} onChange={(v) => onChange({ temperatures: v })} />
            <Chips label="Agent" options={[{ value: "none", label: "Unassigned" }, ...agents]} value={f.agents} onChange={(v) => onChange({ agents: v })} />
            <Chips label="Tags" options={tags} value={f.tags} onChange={(v) => onChange({ tags: v })} />
            <Chips label="Source" options={sources} value={f.sources} onChange={(v) => onChange({ sources: v })} />
          </Group>

          <Group title="Match a listing" hint="Announcing a new property? Pick it: only open leads whose budget (±10%) and area, type or BHK fit it get the message, and not people already talking to us about it.">
            <Dropdown
              id="lf-match"
              variant="field"
              label="Listing to match"
              placeholder="Choose a live listing…"
              searchable
              searchPlaceholder="Search reference, title or locality"
              value={f.matchProperty}
              onChange={(matchProperty) => onChange({ matchProperty })}
              options={[{ value: "", label: "No listing" }, ...listings.filter((l) => l.live).map((l) => ({ value: l.value, label: l.label, hint: l.hint }))]}
            />
          </Group>
        </>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--s-muted)]">{count ? `${count} filter${count === 1 ? "" : "s"} set. A lead must match all of them.` : "No filters: every lead not in Trash."}</p>
        {count > 0 && (
          <button type="button" onClick={() => onChange(EMPTY_LEAD_FILTERS)} className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
            Clear filters
          </button>
        )}
      </div>
    </div>
  );
}
