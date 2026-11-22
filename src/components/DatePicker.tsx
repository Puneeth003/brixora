"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Dropdown } from "./Dropdown";

/**
 * Styled replacement for <input type="date"> and <input type="datetime-local">: use it
 * for every date field (never the browser's own calendar). It submits the same value
 * format as the native input through a hidden input, so server code doesn't change:
 *   date      "YYYY-MM-DD"
 *   withTime  "YYYY-MM-DDTHH:mm"   (time in half-hour steps)
 * Uncontrolled with `defaultValue`, or controlled with `value` + `onChange`.
 * `min` / `max` use the same format; days outside them can't be picked.
 */
export function DatePicker({
  name,
  id: idProp,
  value: controlled,
  defaultValue = "",
  onChange,
  min,
  max,
  required = false,
  withTime = false,
  placeholder,
  disabled = false,
  className = "",
}: {
  name?: string;
  id?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  withTime?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const [own, setOwn] = useState(defaultValue);
  const value = controlled ?? own;
  const [date, time] = splitValue(value);
  const [open, setOpen] = useState(false);
  const [placeAbove, setPlaceAbove] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Month on screen: the chosen day's, else the minimum's, else this month.
  const [view, setView] = useState(() => monthOf(date || (min ? min.slice(0, 10) : "") || todayKey()));

  const minDate = min?.slice(0, 10);
  const maxDate = max?.slice(0, 10);

  function set(next: string) {
    setOwn(next);
    onChange?.(next);
  }

  function pickDay(day: string) {
    if (withTime) {
      const t = time || firstFreeTime(day, min) || "10:00";
      set(`${day}T${t}`);
    } else {
      set(day);
      setOpen(false);
      rootRef.current?.querySelector<HTMLButtonElement>("button[data-trigger]")?.focus();
    }
  }

  function openPanel() {
    if (disabled) return;
    setView(monthOf(date || minDate || todayKey()));
    setOpen(true);
  }

  useLayoutEffect(() => {
    if (!open || !rootRef.current) return;
    const rect = rootRef.current.getBoundingClientRect();
    const height = withTime ? 430 : 360;
    setPlaceAbove(window.innerHeight - rect.bottom < height + 16 && rect.top > height + 16);
  }, [open, withTime]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      // The time list is a Dropdown inside the panel, so it counts as inside.
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const days = useMemo(() => monthGrid(view), [view]);
  const times = useMemo(
    () =>
      // A saved time off the half-hour grid (e.g. 10:15) stays choosable.
      (time && !HALF_HOURS.includes(time) ? [...HALF_HOURS, time].sort() : HALF_HOURS).map((t) => ({
        value: t,
        label: timeLabel(t),
        disabled: Boolean(date && min && min.length > 10 && date === minDate && t < min.slice(11, 16)),
      })),
    [date, time, min, minDate],
  );

  const display = date ? `${dayLabel(date)}${withTime && time ? ` · ${timeLabel(time)}` : ""}` : (placeholder ?? (withTime ? "Choose date and time" : "Choose a date"));

  return (
    <div
      ref={rootRef}
      className={`relative ${className}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
      {required && (
        // Native "please fill in" validation, anchored to the picker.
        <input
          tabIndex={-1}
          aria-hidden
          required
          value={withTime ? (date && time ? value : "") : date}
          onChange={() => {}}
          onInvalid={(e) => {
            e.preventDefault();
            openPanel();
          }}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0"
        />
      )}
      <button
        type="button"
        id={id}
        data-trigger
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openPanel())}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`input flex items-center gap-2 text-left ${open ? "border-[var(--brand,#0e5e44)]" : ""} disabled:cursor-not-allowed disabled:opacity-70`}
      >
        <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-zinc-400" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
          <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
        <span className={`min-w-0 flex-1 truncate ${date ? "" : "text-zinc-400"}`}>{display}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={withTime ? "Choose date and time" : "Choose a date"}
          className={`absolute left-0 z-50 w-72 rounded-xl border border-zinc-200 bg-white p-3 shadow-2xl shadow-black/15 ring-1 ring-black/5 ${
            placeAbove ? "bottom-full mb-2 origin-bottom" : "top-full mt-2 origin-top"
          } animate-[dropdown-in_120ms_ease-out]`}
        >
          <div className="mb-2 flex items-center justify-between">
            <button type="button" onClick={() => setView(addMonths(view, -1))} className="grid size-8 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-100" aria-label="Previous month">
              ‹
            </button>
            <span className="text-sm font-semibold text-zinc-900">{monthLabel(view)}</span>
            <button type="button" onClick={() => setView(addMonths(view, 1))} className="grid size-8 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-100" aria-label="Next month">
              ›
            </button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {WEEKDAYS.map((w) => (
              <span key={w} className="py-1 text-[11px] font-semibold text-zinc-400">
                {w}
              </span>
            ))}
            {days.map((d, i) =>
              d === null ? (
                <span key={`blank-${i}`} />
              ) : (
                <button
                  key={d}
                  type="button"
                  onClick={() => pickDay(d)}
                  disabled={(minDate !== undefined && d < minDate) || (maxDate !== undefined && d > maxDate)}
                  aria-pressed={d === date}
                  aria-label={`${dayLabel(d)}${d === todayKey() ? ", today" : ""}`}
                  className={`grid h-9 place-items-center rounded-lg text-sm tabular-nums transition-colors disabled:cursor-not-allowed disabled:text-zinc-300 ${
                    d === date
                      ? "bg-brand-600 font-semibold text-white"
                      : d === todayKey()
                        ? "font-semibold text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50"
                        : "text-zinc-800 hover:bg-zinc-100"
                  }`}
                >
                  {Number(d.slice(8))}
                </button>
              ),
            )}
          </div>
          {withTime && (
            <div className="mt-3 border-t border-zinc-100 pt-3">
              <Dropdown
                label="Time"
                variant="field"
                placeholder={date ? "Choose a time" : "Pick a day first"}
                disabled={!date}
                value={time}
                onChange={(t) => set(`${date}T${t}`)}
                options={times}
              />
            </div>
          )}
          <div className="mt-3 flex items-center justify-between border-t border-zinc-100 pt-2.5 text-sm">
            {!required && value ? (
              <button type="button" onClick={() => set("")} className="font-medium text-zinc-500 hover:text-zinc-800">
                Clear
              </button>
            ) : (
              <span />
            )}
            {withTime ? (
              <button type="button" onClick={() => setOpen(false)} className="btn-primary px-3 py-1.5 text-sm">
                Done
              </button>
            ) : (
              (minDate === undefined || todayKey() >= minDate) &&
              (maxDate === undefined || todayKey() <= maxDate) && (
                <button type="button" onClick={() => pickDay(todayKey())} className="font-medium text-brand-700 hover:underline">
                  Today
                </button>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

const pad = (n: number) => String(n).padStart(2, "0");

/** Today in the visitor's own calendar, "YYYY-MM-DD". */
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function splitValue(v: string): [string, string] {
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(v ?? "");
  return m ? [m[1], m[2] ?? ""] : ["", ""];
}

/** "YYYY-MM" of a "YYYY-MM-DD". */
const monthOf = (day: string) => day.slice(0, 7);

function addMonths(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** Days of the month, Monday first, with nulls for the blanks before day 1. */
function monthGrid(month: string): (string | null)[] {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sunday
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const blanks = (first + 6) % 7;
  return [...Array<null>(blanks).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${pad(i + 1)}`)];
}

function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

function dayLabel(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function timeLabel(t: string) {
  const [h, min] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${pad(min)} ${h < 12 ? "AM" : "PM"}`;
}

/** First half-hour on `day` not before a datetime `min`. */
function firstFreeTime(day: string, min?: string) {
  if (!min || min.length <= 10 || min.slice(0, 10) !== day) return null;
  return HALF_HOURS.find((t) => t >= min.slice(11, 16)) ?? null;
}
