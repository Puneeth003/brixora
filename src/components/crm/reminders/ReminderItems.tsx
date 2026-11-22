"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { DatePicker } from "@/components/DatePicker";
import { useConfirm } from "@/components/ConfirmDialog";
import { formatDateTime } from "@/lib/format";
import { addReminder, deleteReminder, setReminderDone, snoozeReminder, updateReminder, type SnoozeOption } from "@/app/admin/reminder-actions";
import type { ActionState } from "@/lib/types";

// Reminder list items and the add / edit form, shared by the lead page and My reminders.

export type ReminderView = {
  id: string;
  client_id: string;
  client_name: string;
  user_id: string | null;
  user_name: string | null;
  creator_name: string | null;
  done_by_name: string | null;
  remind_at: string;
  message: string;
  done_at: string | null;
  snoozed: number;
  /** The viewer may edit / delete it (creator, the person it's for, or an admin). */
  can_manage: boolean;
};

export type PersonOption = { value: string; label: string };

const IST = 5.5 * 60 * 60 * 1000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** UTC ms → DatePicker value ("YYYY-MM-DDTHH:mm", India time), on a half hour. */
function pickerValue(ms: number) {
  const half = 30 * 60 * 1000;
  return new Date(Math.ceil(ms / half) * half + IST).toISOString().slice(0, 16);
}

function istDayStart(ms: number) {
  const shifted = ms + IST;
  return shifted - (((shifted % DAY) + DAY) % DAY) - IST;
}

const QUICK: { label: string; at: (now: number) => number }[] = [
  { label: "In 1 hour", at: (now) => now + HOUR },
  { label: "This evening", at: (now) => Math.max(istDayStart(now) + 18 * HOUR, now + HOUR) },
  { label: "Tomorrow 10 am", at: (now) => istDayStart(now) + DAY + 10 * HOUR },
  { label: "Next week", at: (now) => istDayStart(now) + 7 * DAY + 10 * HOUR },
];

/** Add (no `reminder`) or edit a reminder. */
export function ReminderForm({
  clientId,
  people,
  defaultUserId,
  reminder,
  onDone,
}: {
  clientId: string;
  people: PersonOption[];
  defaultUserId: string;
  reminder?: ReminderView;
  onDone?: () => void;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [when, setWhen] = useState(reminder ? pickerValue(new Date(reminder.remind_at).getTime()) : "");
  const [userId, setUserId] = useState(reminder?.user_id ?? defaultUserId);
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = reminder ? await updateReminder(prev, fd) : await addReminder(prev, fd);
    if (res?.ok) {
      if (!reminder) {
        formRef.current?.reset();
        setWhen("");
        setUserId(defaultUserId);
      }
      router.refresh();
      onDone?.();
    }
    return res;
  }, null);

  return (
    <form ref={formRef} action={action} className="space-y-3">
      {reminder ? <input type="hidden" name="id" value={reminder.id} /> : <input type="hidden" name="client_id" value={clientId} />}
      <textarea
        name="message"
        rows={2}
        required
        maxLength={500}
        defaultValue={reminder?.message}
        placeholder="e.g. Call back about the Kadri 2 BHK, send floor plan"
        className="input"
        aria-label="Reminder"
      />
      <div className="flex flex-wrap gap-1.5">
        {QUICK.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => setWhen(pickerValue(q.at(Date.now())))}
            className="rounded-lg bg-[var(--s-seg)] px-2.5 py-1 text-xs font-bold text-[var(--s-text-2)] hover:text-[var(--brand)]"
          >
            {q.label}
          </button>
        ))}
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="block min-w-0">
          <span className="label">When</span>
          <DatePicker name="remind_at" withTime required value={when} onChange={setWhen} placeholder="Pick date and time" />
        </label>
        {people.length > 1 ? (
          <label className="block min-w-0">
            <span className="label">Remind</span>
            <Dropdown variant="field" name="user_id" label="Remind" value={userId} onChange={setUserId} options={people} searchable={people.length > 8} />
          </label>
        ) : (
          <input type="hidden" name="user_id" value={userId} />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {state && !state.ok && <p className="text-sm font-semibold text-[var(--s-late)]">{state.error}</p>}
        <div className="ml-auto flex gap-2">
          {onDone && reminder && (
            <button type="button" onClick={onDone} className="btn-secondary px-4">
              Cancel
            </button>
          )}
          <button className="btn-primary px-5" disabled={pending}>
            {pending ? "Saving…" : reminder ? "Save" : "Add reminder"}
          </button>
        </div>
      </div>
    </form>
  );
}

const SNOOZE: { value: SnoozeOption; label: string }[] = [
  { value: "1h", label: "1 hour" },
  { value: "3h", label: "3 hours" },
  { value: "tomorrow", label: "Tomorrow, 10 am" },
  { value: "week", label: "Next week, 10 am" },
];

function SnoozeMenu({ onPick, disabled }: { onPick: (o: SnoozeOption) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="text-xs font-bold text-[var(--s-text-2)] hover:text-[var(--brand)] disabled:opacity-50"
      >
        Snooze
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Snooze until"
          className="absolute right-0 z-50 mt-2 w-48 rounded-2xl bg-white p-1.5 shadow-[0_0_0_1px_var(--s-border),var(--s-shadow-lg)] animate-[dropdown-in_120ms_ease-out]"
        >
          <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-[var(--s-muted)] uppercase">Snooze for</p>
          {SNOOZE.map((s) => (
            <button
              key={s.value}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onPick(s.value);
              }}
              className="block w-full rounded-xl px-2.5 py-2 text-left text-sm font-semibold text-[var(--s-text)] hover:bg-[var(--s-hover)]"
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One reminder with its actions. `showLead` links the lead (My reminders). */
export function ReminderItem({
  reminder: r,
  now,
  people,
  showLead = false,
  showPerson = true,
}: {
  reminder: ReminderView;
  now: number;
  people: PersonOption[];
  showLead?: boolean;
  showPerson?: boolean;
}) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const at = new Date(r.remind_at).getTime();
  const done = Boolean(r.done_at);
  const late = !done && at < now;
  const today = !done && !late && at < istDayStart(now) + DAY;

  function run(fn: () => Promise<ActionState>) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (res && !res.ok) setError(res.error ?? "Something went wrong.");
      router.refresh();
    });
  }

  if (editing) {
    return (
      <li className="rounded-2xl bg-[var(--s-bg)] p-4">
        <ReminderForm clientId={r.client_id} people={people} defaultUserId={r.user_id ?? ""} reminder={r} onDone={() => setEditing(false)} />
      </li>
    );
  }

  return (
    <li className={`flex gap-3 py-3 ${pending ? "opacity-60" : ""}`}>
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => setReminderDone(r.id, !done))}
        aria-label={done ? "Mark as not done" : "Mark as done"}
        title={done ? "Mark as not done" : "Mark as done"}
        className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border-2 transition-colors ${
          done ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--s-border-strong)] hover:border-[var(--brand)]"
        }`}
      >
        {done && (
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
      </button>
      <div className="min-w-0 flex-1 text-sm">
        <p className={`whitespace-pre-line break-words font-semibold ${done ? "text-[var(--s-muted)] line-through" : "text-[var(--s-text)]"}`}>{r.message}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-[var(--s-muted)]">
          <span className={`font-bold tabular-nums ${late ? "text-[var(--s-late)]" : today ? "text-[var(--brand)]" : ""}`}>
            {late ? "Overdue · " : today ? "Today · " : ""}
            {formatDateTime(r.remind_at)}
          </span>
          {showLead && (
            <>
              <span aria-hidden>·</span>
              <Link href={`/admin/clients/${r.client_id}`} className="font-bold text-[var(--s-text-2)] hover:text-[var(--brand)] hover:underline">
                {r.client_name}
              </Link>
            </>
          )}
          {showPerson && (
            <>
              <span aria-hidden>·</span>
              <span>for {r.user_name ?? "nobody"}</span>
            </>
          )}
          {r.snoozed > 0 && !done && (
            <>
              <span aria-hidden>·</span>
              <span>snoozed {r.snoozed}×</span>
            </>
          )}
          {done && r.done_at && (
            <>
              <span aria-hidden>·</span>
              <span>
                done {formatDateTime(r.done_at)}
                {r.done_by_name ? ` by ${r.done_by_name}` : ""}
              </span>
            </>
          )}
        </p>
        {error && <p className="mt-1 text-xs font-semibold text-[var(--s-late)]">{error}</p>}
      </div>
      <div className="flex shrink-0 items-start gap-3 pt-0.5">
        {!done && <SnoozeMenu disabled={pending} onPick={(o) => run(() => snoozeReminder(r.id, o))} />}
        {r.can_manage && !done && (
          <button type="button" onClick={() => setEditing(true)} className="text-xs font-bold text-[var(--s-text-2)] hover:text-[var(--brand)]">
            Edit
          </button>
        )}
        {r.can_manage && (
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              const ok = await confirm({ title: "Delete this reminder?", message: r.message, confirmLabel: "Delete", danger: true });
              if (ok) run(() => deleteReminder(r.id));
            }}
            className="text-xs font-bold text-[var(--s-late)] hover:underline"
          >
            Delete
          </button>
        )}
      </div>
      {dialog}
    </li>
  );
}

/** The lead page card body: add form (toggle) + open and done lists. */
export function LeadReminders({
  clientId,
  reminders,
  people,
  defaultUserId,
  now,
}: {
  clientId: string;
  reminders: ReminderView[];
  people: PersonOption[];
  defaultUserId: string;
  now: number;
}) {
  const open = reminders.filter((r) => !r.done_at);
  const done = reminders.filter((r) => r.done_at);
  const [adding, setAdding] = useState(open.length === 0);
  const [showDone, setShowDone] = useState(false);
  const showPerson = people.length > 1 || reminders.some((r) => r.user_id !== defaultUserId);

  return (
    <div className="space-y-3">
      {open.length > 0 ? (
        <ul className="divide-y divide-[var(--s-border)]">
          {open.map((r) => (
            <ReminderItem key={r.id} reminder={r} now={now} people={people} showPerson={showPerson} />
          ))}
        </ul>
      ) : (
        !adding && <p className="text-sm text-[var(--s-muted)]">No open reminders.</p>
      )}

      {adding ? (
        <div className="rounded-2xl bg-[var(--s-bg)] p-4">
          <ReminderForm clientId={clientId} people={people} defaultUserId={defaultUserId} />
          {open.length > 0 && (
            <button type="button" onClick={() => setAdding(false)} className="mt-2 text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
              Close
            </button>
          )}
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="btn-secondary w-full">
          + Add reminder
        </button>
      )}

      {done.length > 0 && (
        <div className="border-t border-[var(--s-border)] pt-3">
          <button type="button" onClick={() => setShowDone((s) => !s)} aria-expanded={showDone} className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
            {showDone ? "Hide" : "Show"} {done.length} done
          </button>
          {showDone && (
            <ul className="mt-1 divide-y divide-[var(--s-border)]">
              {done.map((r) => (
                <ReminderItem key={r.id} reminder={r} now={now} people={people} showPerson={showPerson} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
