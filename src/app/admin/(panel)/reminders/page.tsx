import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { nowMs } from "@/lib/time";
import { reminderCounts, reminderPeople, remindersInBucket, type ReminderBucket, type ReminderOwner } from "@/lib/reminders";
import { Dropdown } from "@/components/Dropdown";
import { Empty, PageHeader, Pagination, StatCard, Tabs, pageFrom } from "@/components/admin/ui";
import { ReminderItem, type PersonOption, type ReminderView } from "@/components/crm/reminders/ReminderItems";

export const metadata: Metadata = { title: "My reminders" };

const PER_PAGE = 50;
const BUCKETS: { key: ReminderBucket; label: string }[] = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "upcoming", label: "Upcoming" },
  { key: "done", label: "Done" },
];
const EMPTY: Record<ReminderBucket, string> = {
  overdue: "Nothing overdue. Nice work.",
  today: "Nothing else due today.",
  upcoming: "No reminders after today. Add one from a lead's page.",
  done: "Nothing ticked off in the last 30 days.",
};

// Leads → My reminders: overdue / today / upcoming / done (last 30 days). Agents see their
// own reminders; admins can switch to everyone's or one person's.
export default async function RemindersPage({ searchParams }: PageProps<"/admin/reminders">) {
  const staff = await requireStaff();
  await connection();
  const sp = await searchParams;
  const now = nowMs();
  const isAdmin = staff.role === "admin";

  const whoParam = typeof sp.who === "string" ? sp.who : "mine";
  const people = isAdmin ? await reminderPeople() : [];
  const owner: ReminderOwner =
    !isAdmin || whoParam === "mine"
      ? { kind: "mine" }
      : whoParam === "all"
        ? { kind: "all" }
        : people.some((p) => p.id === whoParam && p.id !== staff.userId)
          ? { kind: "user", userId: whoParam }
          : { kind: "mine" };
  const who = owner.kind === "user" ? owner.userId : owner.kind;

  const counts = await reminderCounts(staff, owner, now);
  const tabParam = typeof sp.tab === "string" ? sp.tab : "";
  const tab: ReminderBucket = BUCKETS.some((b) => b.key === tabParam) ? (tabParam as ReminderBucket) : counts.overdue > 0 ? "overdue" : "today";
  const page = pageFrom(sp.page);
  const rows = await remindersInBucket(staff, owner, tab, now, page, PER_PAGE);

  const reminders: ReminderView[] = rows.map((r) => ({
    ...r,
    can_manage: isAdmin || r.created_by === staff.userId || r.user_id === staff.userId,
  }));
  const me: PersonOption = { value: staff.userId, label: `Me${staff.name ? ` (${staff.name})` : ""}` };
  // Editing here keeps the person (or switches to me); other people are picked on the lead page.
  const peopleFor = (r: ReminderView): PersonOption[] =>
    r.user_id && r.user_id !== staff.userId ? [{ value: r.user_id, label: r.user_name ?? "Team member" }, me] : [me];

  const qs = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...(who !== "mine" ? { who } : {}), tab, ...extra });
    if (p.get("page") === "1") p.delete("page");
    return `/admin/reminders?${p.toString()}`;
  };
  const showPerson = owner.kind !== "mine";
  const title = owner.kind === "mine" ? "My reminders" : "Reminders";
  const ownerLabel =
    owner.kind === "all" ? "everyone" : owner.kind === "user" ? (people.find((p) => p.id === owner.userId)?.name ?? "this person") : "you";

  return (
    <>
      <PageHeader
        title={title}
        description={`Reminders on leads for ${ownerLabel}: overdue, due today and coming up.`}
        actions={
          <Link href="/admin/calendar" className="btn-secondary px-4 py-2 text-sm">
            Calendar
          </Link>
        }
      />

      <div className="s-stats mb-7">
        <StatCard label="Overdue" value={counts.overdue} tone={counts.overdue > 0 ? "bad" : "default"} href={qs({ tab: "overdue", page: "1" })} />
        <StatCard label="Due today" value={counts.today} tone={counts.today > 0 ? "warn" : "default"} href={qs({ tab: "today", page: "1" })} />
        <StatCard label="Upcoming" value={counts.upcoming} href={qs({ tab: "upcoming", page: "1" })} />
      </div>

      <Tabs
        active={tab}
        tabs={BUCKETS.map((b) => ({ key: b.key, label: b.label, count: counts[b.key], href: qs({ tab: b.key, page: "1" }) }))}
        end={
          isAdmin ? (
            <form>
              <input type="hidden" name="tab" value={tab} />
              <Dropdown
                name="who"
                label="Whose reminders"
                variant="field"
                defaultValue={who}
                submitOnChange
                searchable={people.length > 8}
                options={[
                  { value: "mine", label: "Mine" },
                  { value: "all", label: "Everyone" },
                  ...people.filter((p) => p.id !== staff.userId).map((p) => ({ value: p.id, label: p.name ?? p.email ?? "Team member", group: "Team" })),
                ]}
                className="w-auto min-w-44"
              />
            </form>
          ) : undefined
        }
      />

      {reminders.length ? (
        <>
          <ul className="card divide-y divide-[var(--s-border)] px-5">
            {reminders.map((r) => (
              <ReminderItem key={r.id} reminder={r} now={now} people={peopleFor(r)} showLead showPerson={showPerson} />
            ))}
          </ul>
          <Pagination page={page} perPage={PER_PAGE} total={counts[tab]} href={(p) => qs({ page: String(p) })} />
        </>
      ) : (
        <Empty>{EMPTY[tab]}</Empty>
      )}
    </>
  );
}
