import Link from "next/link";
import type { Staff } from "@/lib/auth";
import { overdueReminderCount } from "@/lib/reminders";

// Reminders on the Calendar page. The reminders between `from` and `to` (UTC ms) are merged
// into the month grid and the agenda by the page itself (remindersInRange); this slot adds a
// banner when reminders are overdue (own, or everyone's for admins), linking to My reminders.

export async function CalendarReminders({ staff, from, to, now }: { staff: Staff; from: number; to: number; now: number }) {
  void from;
  void to;
  const overdue = await overdueReminderCount(staff, now);
  if (!overdue) return null;
  const mine = staff.role !== "admin";
  return (
    <Link
      href={mine ? "/admin/reminders?tab=overdue" : "/admin/reminders?who=all&tab=overdue"}
      className="mb-6 flex items-center gap-3 rounded-2xl bg-[color-mix(in_srgb,var(--s-late)_8%,#fff)] px-5 py-3.5 text-sm text-[var(--s-late)] transition-colors hover:bg-[color-mix(in_srgb,var(--s-late)_12%,#fff)]"
    >
      <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16zM10 20.5a2 2 0 0 0 4 0" />
      </svg>
      <span className="min-w-0 flex-1 font-semibold">
        {overdue} reminder{overdue === 1 ? " is" : "s are"} overdue{mine ? "" : " across the team"}.
      </span>
      <span className="shrink-0 font-bold">Review →</span>
    </Link>
  );
}
