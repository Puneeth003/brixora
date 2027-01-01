"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { Dropdown } from "@/components/Dropdown";
import { DatePicker } from "@/components/DatePicker";
import { saveAvailability } from "@/app/admin/routing-actions";
import { DESKS } from "@/lib/desks";
import { WEEKDAYS } from "@/lib/routing-types";
import { Status, Switch } from "./RoutingRules";
import type { AvailabilityView } from "./view-types";

// Automations → Lead routing → Availability & caps: per person, whether they take new leads,
// their working days and hours (India time), leave, and lead caps. Routing skips people who
// are off, on leave, off duty (for rules that check it) or at a cap.

const STATUS: Record<AvailabilityView["status"], { label: string; tone: string }> = {
  available: { label: "Taking leads", tone: "bg-[var(--s-brand-soft)] text-[var(--brand)]" },
  off_duty: { label: "Off duty now", tone: "bg-[var(--s-seg)] text-[var(--s-text-2)]" },
  away: { label: "On leave", tone: "bg-amber-100 text-amber-800" },
  paused: { label: "Not taking leads", tone: "bg-red-100 text-red-800" },
  capped: { label: "At cap", tone: "bg-amber-100 text-amber-800" },
};

const SLOTS = Array.from({ length: 48 }, (_, i) => {
  const v = `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
  const h = Math.floor(i / 2);
  return { value: v, label: `${h % 12 || 12}${i % 2 ? ":30" : ""} ${h < 12 ? "am" : "pm"}` };
});
const START_OPTIONS = [{ value: "", label: "Any time" }, ...SLOTS];
const END_OPTIONS = [{ value: "", label: "Any time" }, ...SLOTS];
const DAY_SHORT: Record<string, string> = { "1": "Mon", "2": "Tue", "3": "Wed", "4": "Thu", "5": "Fri", "6": "Sat", "7": "Sun" };

function hours(s: AvailabilityView["saved"]) {
  if (!s) return "Every day, any time";
  const days = s.workDays.length === 7 ? "Every day" : s.workDays.length ? s.workDays.map((d) => DAY_SHORT[d]).join(", ") : "No days";
  const time = s.workStart && s.workEnd ? `${SLOTS.find((x) => x.value === s.workStart)?.label ?? s.workStart} – ${SLOTS.find((x) => x.value === s.workEnd)?.label ?? s.workEnd}` : "any time";
  return `${days}, ${time}`;
}

export function StaffAvailability({ people }: { people: AvailabilityView[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-xl font-extrabold tracking-tight text-[var(--s-text)]">Availability and caps</h2>
        <p className="text-sm text-[var(--s-muted)]">
          People with nothing set take leads any time, with no cap. Leave and &ldquo;not taking leads&rdquo; always apply; working hours and caps apply to rules that
          check them, and to the desk round-robin.
        </p>
      </div>
      {people.length ? (
        <ul className="card divide-y divide-[var(--s-border)] p-0">
          {people.map((p) => (
            <li key={p.userId} className="px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-bold text-[var(--s-text)]">
                    {p.name}
                    <span className={`badge ${STATUS[p.status].tone}`}>{STATUS[p.status].label}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--s-muted)]">
                    {DESKS.find((d) => d.value === p.desk)?.label ?? "Every desk"} · {hours(p.saved)}
                    {p.saved?.awayUntil && p.status === "away" ? ` · back ${p.saved.awayUntil.replace("T", " ")}` : ""}
                  </p>
                </div>
                <div className="flex gap-4 text-sm tabular-nums">
                  <span>
                    <span className="font-extrabold text-[var(--s-text)]">{p.today}</span>
                    <span className="text-[var(--s-muted)]">{p.saved?.dailyCap ? ` / ${p.saved.dailyCap}` : ""} today</span>
                  </span>
                  <span>
                    <span className="font-extrabold text-[var(--s-text)]">{p.open}</span>
                    <span className="text-[var(--s-muted)]">{p.saved?.openCap ? ` / ${p.saved.openCap}` : ""} open</span>
                  </span>
                </div>
                <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={() => setEditing(editing === p.userId ? null : p.userId)}>
                  {editing === p.userId ? "Close" : "Edit"}
                </button>
              </div>
              {editing === p.userId && <AvailabilityForm person={p} onDone={() => setEditing(null)} />}
            </li>
          ))}
        </ul>
      ) : (
        <div className="card p-6 text-sm text-[var(--s-muted)]">No in-house staff yet.</div>
      )}
    </section>
  );
}

function AvailabilityForm({ person, onDone }: { person: AvailabilityView; onDone: () => void }) {
  const id = useId();
  const s = person.saved;
  const [state, action, pending] = useActionState(saveAvailability, null);
  const [accepts, setAccepts] = useState(s?.acceptsLeads ?? true);
  const [days, setDays] = useState<string[]>(s?.workDays ?? ["1", "2", "3", "4", "5", "6"]);
  const [start, setStart] = useState(s?.workStart ?? "");
  const [end, setEnd] = useState(s?.workEnd ?? "");
  const [awayFrom, setAwayFrom] = useState(s?.awayFrom ?? "");
  const [awayUntil, setAwayUntil] = useState(s?.awayUntil ?? "");

  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);

  const toggleDay = (d: string) => setDays((ds) => (ds.includes(d) ? ds.filter((x) => x !== d) : [...ds, d].sort()));

  return (
    <form action={action} className="mt-4 grid gap-4 rounded-2xl bg-[var(--s-seg)]/50 p-4 sm:grid-cols-2">
      <input type="hidden" name="user_id" value={person.userId} />
      <input type="hidden" name="accepts_leads" value={accepts ? "1" : "0"} />
      <input type="hidden" name="work_start" value={start} />
      <input type="hidden" name="work_end" value={end} />
      {days.map((d) => (
        <input key={d} type="hidden" name="work_days" value={d} />
      ))}

      <div className="flex items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 sm:col-span-2">
        <div>
          <p className="text-sm font-bold text-[var(--s-text)]">Takes new leads</p>
          <p className="text-xs text-[var(--s-muted)]">{accepts ? "Routing can give them leads" : "Routing skips them completely"}</p>
        </div>
        <Switch on={accepts} label="Takes new leads" onChange={setAccepts} />
      </div>

      <div className="sm:col-span-2">
        <p className="label">Working days</p>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((d) => {
            const on = days.includes(d.value);
            return (
              <button
                key={d.value}
                type="button"
                aria-pressed={on}
                onClick={() => toggleDay(d.value)}
                className={`rounded-xl border px-3 py-1.5 text-sm font-bold ${on ? "border-[var(--brand)] bg-[var(--s-brand-soft)] text-[var(--brand)]" : "border-[var(--s-border)] bg-white text-[var(--s-muted)]"}`}
              >
                {DAY_SHORT[d.value]}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-start`} className="label">
          From (India time)
        </label>
        <Dropdown id={`${id}-start`} label="From" variant="field" value={start} onChange={setStart} options={START_OPTIONS} />
      </div>
      <div>
        <label htmlFor={`${id}-end`} className="label">
          Until
        </label>
        <Dropdown id={`${id}-end`} label="Until" variant="field" value={end} onChange={setEnd} options={END_OPTIONS} />
      </div>

      <div>
        <label htmlFor={`${id}-away-from`} className="label">
          On leave from <span className="font-normal text-[var(--s-muted)]">(optional)</span>
        </label>
        <DatePicker id={`${id}-away-from`} name="away_from" withTime value={awayFrom} onChange={setAwayFrom} placeholder="Not on leave" />
      </div>
      <div>
        <label htmlFor={`${id}-away-until`} className="label">
          Back on
        </label>
        <DatePicker id={`${id}-away-until`} name="away_until" withTime value={awayUntil} onChange={setAwayUntil} min={awayFrom || undefined} placeholder="—" />
      </div>
      {(awayFrom || awayUntil) && (
        <div className="sm:col-span-2">
          <label htmlFor={`${id}-note`} className="label">
            Leave note <span className="font-normal text-[var(--s-muted)]">(optional)</span>
          </label>
          <input id={`${id}-note`} name="away_note" defaultValue={s?.awayNote ?? ""} maxLength={200} className="input" placeholder="e.g. Family function" />
        </div>
      )}
      {(awayFrom || awayUntil) && (
        <div className="sm:col-span-2">
          <button
            type="button"
            className="text-sm font-bold text-[var(--s-late)] underline"
            onClick={() => {
              setAwayFrom("");
              setAwayUntil("");
            }}
          >
            Clear leave
          </button>
        </div>
      )}

      <div>
        <label htmlFor={`${id}-daily`} className="label">
          New leads per day, at most
        </label>
        <input id={`${id}-daily`} name="daily_cap" type="text" inputMode="numeric" defaultValue={s?.dailyCap ?? ""} className="input" placeholder="No cap" />
      </div>
      <div>
        <label htmlFor={`${id}-open`} className="label">
          Open leads held, at most
        </label>
        <input id={`${id}-open`} name="open_cap" type="text" inputMode="numeric" defaultValue={s?.openCap ?? ""} className="input" placeholder="No cap" />
      </div>

      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn-secondary" onClick={onDone}>
          Cancel
        </button>
        <Status state={state} />
      </div>
    </form>
  );
}
