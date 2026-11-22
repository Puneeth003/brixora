import type { Staff } from "@/lib/auth";
import { reminderPeople, remindersForClient } from "@/lib/reminders";
import type { Client } from "@/lib/types";
import { LeadReminders, type PersonOption, type ReminderView } from "./ReminderItems";

// Reminders card on the client page: several per lead (who, when, message), done /
// undone, snooze. Anyone who can see the lead sees them all.

export async function ReminderPanel({ client, staff, now }: { client: Client; staff: Staff; now: number }) {
  const [rows, staffList] = await Promise.all([remindersForClient(client.id), reminderPeople()]);
  const reminders: ReminderView[] = rows.map((r) => ({
    ...r,
    can_manage: staff.role === "admin" || r.created_by === staff.userId || r.user_id === staff.userId,
  }));
  const people = peopleFor(staff, client, staffList, reminders);
  const openCount = reminders.filter((r) => !r.done_at).length;
  const overdue = reminders.filter((r) => !r.done_at && new Date(r.remind_at).getTime() < now).length;

  return (
    <section className="card space-y-3 p-6" id="reminders">
      <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
        Reminders
        {openCount > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold tabular-nums">{openCount}</span>}
        {overdue > 0 && (
          <span className="rounded-lg bg-[color-mix(in_srgb,var(--s-late)_10%,#fff)] px-2 py-0.5 text-xs font-bold text-[var(--s-late)] tabular-nums">
            {overdue} overdue
          </span>
        )}
      </h2>
      <LeadReminders clientId={client.id} reminders={reminders} people={people} defaultUserId={staff.userId} now={now} />
    </section>
  );
}

/**
 * Who a reminder on this lead can be for. Agents: themselves or the lead's agent. Admins:
 * any admin, plus the lead's agent (other agents can't open the lead).
 */
function peopleFor(staff: Staff, client: Client, all: { id: string; name: string | null; email: string | null; role: "admin" | "agent" }[], reminders: ReminderView[]): PersonOption[] {
  const name = (u: { name: string | null; email: string | null }) => u.name ?? u.email ?? "Team member";
  const byId = new Map(all.map((u) => [u.id, u]));
  const ids = new Set<string>([staff.userId]);
  if (client.assigned_to && byId.has(client.assigned_to)) ids.add(client.assigned_to);
  if (staff.role === "admin") for (const u of all) if (u.role === "admin") ids.add(u.id);
  // Whoever an open reminder is already for stays choosable when editing it.
  for (const r of reminders) if (r.user_id && !r.done_at && byId.has(r.user_id)) ids.add(r.user_id);
  const options: PersonOption[] = [{ value: staff.userId, label: `Me${staff.name ? ` (${staff.name})` : ""}` }];
  for (const id of ids) {
    if (id === staff.userId) continue;
    const u = byId.get(id);
    if (u) options.push({ value: id, label: `${name(u)}${id === client.assigned_to ? " · lead's agent" : ""}` });
  }
  return options;
}
