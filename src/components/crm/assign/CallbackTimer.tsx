import type { ClientStatus } from "@/lib/types";

// Callback-timer badge on a clients list row (feature: assign): "Overdue 3h" when the
// follow-up has passed on an open client, "Due in 40m" in the last hour before it.
// `now` comes from the server render (after connection()).

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function span(ms: number) {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / MIN))}m`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h`;
  return `${Math.floor(ms / DAY)}d`;
}

export function CallbackTimer({ at, now, status }: { at: string | null; now: number; status: ClientStatus }) {
  if (!at || status === "won" || status === "lost") return null;
  const due = new Date(at).getTime();
  if (!Number.isFinite(due)) return null;
  const diff = due - now;
  if (diff <= 0) {
    return (
      <span className="badge ml-2 gap-1 bg-red-50 text-[var(--s-late)]" title="Follow-up time has passed">
        <ClockIcon />
        Overdue {span(-diff)}
      </span>
    );
  }
  if (diff <= HOUR) {
    return (
      <span className="badge ml-2 gap-1 bg-amber-50 text-amber-700" title="Follow-up is due soon">
        <ClockIcon />
        Due in {span(diff)}
      </span>
    );
  }
  return null;
}

function ClockIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.75V8l2.25 1.5" />
    </svg>
  );
}
