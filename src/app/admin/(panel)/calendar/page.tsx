import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { displayPhone, formatPrice } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { ACTIONABLE, CAL_KINDS, calendarEvents, calendarPeople, resolveWho, type CalEvent, type CalKind } from "@/lib/calendar";
import { VISIT_STATUS, type LeadVisitStatus } from "@/lib/lead-visit-constants";
import type { ListingType } from "@/lib/types";
import { Empty, PageHeader, StatCard, Tabs } from "@/components/admin/ui";
import { Dropdown } from "@/components/Dropdown";
import { HoverCard } from "@/components/HoverCard";
import { requirementSummary } from "@/components/crm/ClientBadges";
import { ClientStatusBadge } from "@/components/crm/ClientStageBadge";

export const metadata: Metadata = { title: "Calendar" };

// Leads → Calendar: every upcoming item with a time (follow-ups, reminders, site visits, site
// audits; admins also scheduled broadcasts and listing expiry), as a month grid or an agenda.
// Everyone sees their own; team managers / leads can open their team's, admins everyone's
// (lib/calendar.ts). Resting the pointer on an item shows its details in a hover card.

// All day maths happens on "IST-shifted" milliseconds: real UTC ms + 5:30, read back
// with the getUTC* methods, so day buckets follow India time whatever the server zone.
const IST = 5.5 * 60 * 60 * 1000;
const DAY = 86_400_000;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Chip colours and icon per kind. */
const KIND_STYLE: Record<CalKind, { chip: string; dot: string }> = {
  follow: { chip: "bg-[var(--s-brand-soft)] text-[var(--s-text)]", dot: "bg-[var(--brand)]" },
  reminder: { chip: "bg-amber-50 text-amber-900", dot: "bg-amber-500" },
  visit: { chip: "bg-sky-50 text-sky-900", dot: "bg-sky-500" },
  audit: { chip: "bg-violet-50 text-violet-900", dot: "bg-violet-500" },
  broadcast: { chip: "bg-emerald-50 text-emerald-900", dot: "bg-emerald-500" },
  expiry: { chip: "bg-zinc-100 text-zinc-700", dot: "bg-zinc-400" },
};
const kindLabel = (k: CalKind) => CAL_KINDS.find((x) => x.kind === k)?.label ?? k;

/** Real UTC ms → "YYYY-MM-DD" of that instant in India. */
function istDayKey(ms: number) {
  return new Date(ms + IST).toISOString().slice(0, 10);
}

/** Real UTC ms of midnight (India) on the day containing `ms`. */
function istMidnight(ms: number) {
  const shifted = ms + IST;
  return shifted - (((shifted % DAY) + DAY) % DAY) - IST;
}

const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});
const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const monthFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
const todayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" });

const lower = (s: string) => s.replace(/\s?(am|pm)$/i, (m) => m.trim().toLowerCase());
const fmtTime = (d: Date) => lower(timeFmt.format(d));
const fmtDateTime = (d: Date) => lower(dateTimeFmt.format(d));

function monthKey(y: number, m0: number) {
  const d = new Date(Date.UTC(y, m0, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16zM10 20.5a2 2 0 0 0 4 0" />
    </svg>
  );
}

export default async function CalendarPage({ searchParams }: PageProps<"/admin/calendar">) {
  const staff = await requireStaff();
  await connection();
  const sp = await searchParams;
  const view = sp.view === "agenda" ? "agenda" : "month";
  const isAdmin = staff.role === "admin";

  const people = await calendarPeople(staff);
  const who = resolveWho(staff, typeof sp.who === "string" ? sp.who : undefined, people);
  const showOwner = who.key !== "mine";

  const now = nowMs();
  const todayStart = istMidnight(now);
  const tomorrowStart = todayStart + DAY;
  const dayAfterStart = todayStart + 2 * DAY;
  const weekEnd = todayStart + 7 * DAY;
  const todayKey = istDayKey(now);

  // Month being shown (IST calendar month).
  const nowIst = new Date(now + IST);
  let year = nowIst.getUTCFullYear();
  let month0 = nowIst.getUTCMonth();
  const mParam = typeof sp.month === "string" ? sp.month : "";
  const mMatch = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(mParam);
  if (mMatch) {
    year = Number(mMatch[1]);
    month0 = Number(mMatch[2]) - 1;
  }
  const firstShifted = Date.UTC(year, month0, 1);
  const lead = (new Date(firstShifted).getUTCDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  const cellCount = Math.ceil((lead + daysInMonth) / 7) * 7;
  const gridStartShifted = firstShifted - lead * DAY;
  const gridStart = gridStartShifted - IST;
  const gridEnd = gridStart + cellCount * DAY;

  // The view's range: the month grid, or (agenda) up to a year of overdue items and ~2 months ahead.
  const agendaFrom = todayStart - 365 * DAY;
  const agendaTo = todayStart + 60 * DAY;
  const [events, around] = await Promise.all([
    view === "month" ? calendarEvents(staff, who, gridStart, gridEnd) : calendarEvents(staff, who, agendaFrom, agendaTo),
    // For the counts: overdue (the past year) up to the end of this week.
    calendarEvents(staff, who, agendaFrom, weekEnd),
  ]);
  const overdue = around.filter((e) => e.at.getTime() < now && ACTIONABLE.includes(e.kind)).length;
  const dueToday = around.filter((e) => e.at.getTime() >= now && e.at.getTime() < tomorrowStart).length;
  const dueWeek = around.filter((e) => e.at.getTime() >= now).length;
  // In the agenda, past broadcasts / expiry dates aren't "overdue" work.
  const shown = view === "agenda" ? events.filter((e) => e.at.getTime() >= now || ACTIONABLE.includes(e.kind)) : events;

  // Links keep whose calendar is open; the default (everyone for admins, mine for others) is left out.
  const whoQ: Record<string, string> = who.key !== (isAdmin ? "all" : "mine") ? { who: who.key } : {};
  const href = (q: Record<string, string>) => {
    const s = new URLSearchParams({ ...q, ...whoQ }).toString();
    return `/admin/calendar${s ? `?${s}` : ""}`;
  };
  const agendaHref = href({ view: "agenda" });
  const monthHref = (m?: string) => href(m ? { month: m } : {});
  const currentMonthKey = monthKey(year, month0);
  const kinds = CAL_KINDS.filter((k) => isAdmin || !k.adminOnly);

  const whoOptions = [
    ...(isAdmin ? [{ value: "all", label: "Everyone" }] : []),
    { value: "mine", label: "Mine" },
    ...(!isAdmin && people.length ? [{ value: "team", label: "My team" }] : []),
    ...people.map((p) => ({ value: p.id, label: p.name, group: isAdmin ? "Team" : "My team" })),
  ];

  return (
    <>
      <PageHeader
        eyebrow={todayFmt.format(new Date(now))}
        title="Calendar"
        description={
          who.key === "mine"
            ? "Your follow-ups, reminders, site visits and site audits."
            : who.key === "all"
              ? "Everyone's follow-ups, reminders, site visits and audits, plus scheduled broadcasts and listings about to expire."
              : `${who.label}: follow-ups, reminders, site visits and site audits.`
        }
        actions={
          <>
            <Link href="/admin/reminders" className="btn-secondary px-4 py-2 text-sm">
              My reminders
            </Link>
            <Link href="/admin/clients?tab=due" className="btn-secondary px-4 py-2 text-sm">
              Follow-ups due
            </Link>
          </>
        }
      />

      <div className="s-stats mb-7">
        <StatCard label="Overdue" value={overdue} tone={overdue > 0 ? "bad" : "default"} href={agendaHref} />
        <StatCard label="Still today" value={dueToday} />
        <StatCard label="Next 7 days" value={dueWeek} />
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <Tabs
          active={view}
          tabs={[
            { key: "month", label: "Month", href: monthHref(mMatch ? mParam : undefined) },
            { key: "agenda", label: "Agenda", href: agendaHref },
          ]}
        />
        <div className="mb-5 flex flex-wrap items-center gap-2">
          {whoOptions.length > 1 && (
            <form>
              {view === "agenda" && <input type="hidden" name="view" value="agenda" />}
              {mMatch && <input type="hidden" name="month" value={mParam} />}
              <Dropdown
                name="who"
                label="Whose calendar"
                variant="field"
                defaultValue={who.key}
                submitOnChange
                searchable={people.length > 8}
                options={whoOptions}
                className="w-auto min-w-44"
              />
            </form>
          )}
          {view === "month" && (
            <>
              <Link href={monthHref(monthKey(year, month0 - 1))} aria-label="Previous month" className="btn-secondary px-3 py-1.5 text-sm">
                ‹
              </Link>
              <Link href={monthHref()} className="btn-secondary px-3.5 py-1.5 text-sm">
                Today
              </Link>
              <Link href={monthHref(monthKey(year, month0 + 1))} aria-label="Next month" className="btn-secondary px-3 py-1.5 text-sm">
                ›
              </Link>
            </>
          )}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-semibold text-[var(--s-text-2)]">
        {kinds.map((k) => (
          <span key={k.kind} className="inline-flex items-center gap-1.5">
            <span className={`size-2.5 rounded-full ${KIND_STYLE[k.kind].dot}`} aria-hidden />
            {k.label}
          </span>
        ))}
        <span className="text-[var(--s-muted)]">· Rest the pointer on an item for its details.</span>
      </div>

      {view === "month" ? (
        <MonthGrid
          events={shown}
          title={monthFmt.format(new Date(firstShifted))}
          monthKey={currentMonthKey}
          gridStartShifted={gridStartShifted}
          cellCount={cellCount}
          todayKey={todayKey}
          now={now}
          viewerId={staff.userId}
          agendaHref={agendaHref}
        />
      ) : (
        <Agenda events={shown} now={now} showOwner={showOwner} viewerId={staff.userId} bounds={{ tomorrowStart, dayAfterStart, weekEnd }} />
      )}
    </>
  );
}

/** The hover card: the whole case in short. */
function EventCard({ e, now, viewerId }: { e: CalEvent; now: number; viewerId: string }) {
  const late = e.at.getTime() < now && ACTIONABLE.includes(e.kind);
  const l = e.lead;
  const p = e.property;
  const row = (term: string, value: React.ReactNode) =>
    value ? (
      <div className="flex gap-3">
        <dt className="w-20 shrink-0 text-[var(--s-muted)]">{term}</dt>
        <dd className="min-w-0 flex-1 break-words text-[var(--s-text)]">{value}</dd>
      </div>
    ) : null;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11.5px] font-bold ${KIND_STYLE[e.kind].chip}`}>
          <span className={`size-2 rounded-full ${KIND_STYLE[e.kind].dot}`} aria-hidden />
          {kindLabel(e.kind)}
        </span>
        <span className={`text-[12px] font-bold tabular-nums ${late ? "text-[var(--s-late)]" : "text-[var(--s-text-2)]"}`}>
          {fmtDateTime(e.at)}
          {late ? " · overdue" : ""}
        </span>
      </div>
      <div className="text-[15px] leading-snug font-extrabold text-[var(--s-text)]">{e.kind === "reminder" ? e.note : l?.name ?? p?.title ?? e.title}</div>
      <dl className="space-y-1.5">
        {row(
          e.kind === "audit" ? "Auditor" : e.kind === "broadcast" ? "Set up by" : "Owner",
          e.kind === "expiry" ? null : e.ownerName ? (
            <>
              {e.ownerName}
              {e.ownerId === viewerId ? <span className="text-[var(--s-muted)]"> (you)</span> : null}
            </>
          ) : (
            <span className="font-semibold text-amber-700">Unassigned</span>
          ),
        )}
        {e.kind === "reminder" && row("Lead", l?.name)}
        {e.kind === "reminder" && row("Set by", e.by)}
        {e.kind === "visit" && e.status && row("Status", <span className={`badge ${VISIT_STATUS[e.status as LeadVisitStatus]?.cls ?? ""}`}>{VISIT_STATUS[e.status as LeadVisitStatus]?.label ?? e.status}</span>)}
        {l && row("Phone", l.phone ? displayPhone(l.phone) : null)}
        {l && row("Stage", <ClientStatusBadge status={l.status} />)}
        {l && row("Looking for", requirementSummary(l as Parameters<typeof requirementSummary>[0]))}
        {l && row("Last contact", l.last_contact_at ? dateFmt.format(new Date(l.last_contact_at)) : "Not yet")}
        {p &&
          row(
            "Listing",
            <>
              <span className="font-mono text-[12px] font-semibold text-[var(--brand)]">{p.reference_no}</span> {p.title}
              {p.locality ? <span className="text-[var(--s-muted)]"> · {p.locality}</span> : null}
              {p.price ? <span className="text-[var(--s-muted)]"> · {formatPrice(p.price, (p.listing_type ?? undefined) as ListingType | undefined)}</span> : null}
            </>,
          )}
        {(e.kind === "audit" || e.kind === "expiry") && row("Owner", e.by)}
        {e.kind !== "reminder" && row(e.kind === "broadcast" ? "Sends" : "Notes", e.note)}
        {l?.last_note && row("Latest note", <span className="line-clamp-3">{l.last_note}</span>)}
      </dl>
      <div className="text-[12px] font-bold text-[var(--brand)]">Click to open →</div>
    </div>
  );
}

function MonthGrid({
  events,
  title,
  monthKey: mk,
  gridStartShifted,
  cellCount,
  todayKey,
  now,
  viewerId,
  agendaHref,
}: {
  events: CalEvent[];
  title: string;
  monthKey: string;
  gridStartShifted: number;
  cellCount: number;
  todayKey: string;
  now: number;
  viewerId: string;
  agendaHref: string;
}) {
  const byDay = new Map<string, CalEvent[]>();
  for (const e of events) {
    const key = istDayKey(e.at.getTime());
    const list = byDay.get(key);
    if (list) list.push(e);
    else byDay.set(key, [e]);
  }

  const cells = Array.from({ length: cellCount }, (_, i) => {
    const key = new Date(gridStartShifted + i * DAY).toISOString().slice(0, 10);
    return { key, day: Number(key.slice(8, 10)), inMonth: key.startsWith(mk), items: byDay.get(key) ?? [] };
  });

  return (
    <div className="card overflow-hidden">
      <div className="px-6 pt-5 pb-4">
        <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">{title}</h2>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[720px]">
          <div className="grid grid-cols-7 border-b border-[var(--s-border)] px-3 pb-2">
            {WEEKDAYS.map((d) => (
              <div key={d} className="px-2 text-xs font-bold text-[var(--s-muted)]">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-px bg-[var(--s-border)]">
            {cells.map((c) => {
              const isToday = c.key === todayKey;
              const extra = c.items.length - 4;
              return (
                <div key={c.key} className={`min-h-[112px] min-w-0 p-2 ${c.inMonth ? "bg-white" : "bg-[var(--s-bg)]"}`}>
                  <div className="mb-1.5 flex justify-end">
                    <span
                      className={`grid size-7 place-items-center rounded-full text-[13px] font-bold tabular-nums ${
                        isToday
                          ? "bg-[var(--s-brand-soft)] text-[var(--brand)] ring-2 ring-[var(--brand)]"
                          : c.inMonth
                            ? "text-[var(--s-text-2)]"
                            : "text-[var(--s-muted)] opacity-60"
                      }`}
                    >
                      {c.day}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {c.items.slice(0, 4).map((e) => {
                      const late = e.at.getTime() < now && ACTIONABLE.includes(e.kind);
                      return (
                        <HoverCard key={e.key} className="block min-w-0" card={<EventCard e={e} now={now} viewerId={viewerId} />}>
                          <Link
                            href={e.href}
                            className={`flex items-center gap-1.5 truncate rounded-lg px-2 py-1 text-[12.5px] transition-colors hover:text-[var(--brand)] ${
                              late ? "bg-[color-mix(in_srgb,var(--s-late)_9%,#fff)] text-[var(--s-late)]" : KIND_STYLE[e.kind].chip
                            } ${c.inMonth ? "" : "opacity-60"}`}
                          >
                            {e.kind === "reminder" ? <BellIcon /> : <span className={`size-2 shrink-0 rounded-full ${KIND_STYLE[e.kind].dot}`} aria-hidden />}
                            <span className="shrink-0 font-bold tabular-nums">{fmtTime(e.at)}</span>
                            <span className="truncate font-semibold">{e.title}</span>
                          </Link>
                        </HoverCard>
                      );
                    })}
                    {extra > 0 && (
                      <Link href={agendaHref} className="block px-2 text-xs font-bold text-[var(--s-muted)] hover:text-[var(--brand)]">
                        +{extra} more
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function Agenda({
  events,
  now,
  showOwner,
  viewerId,
  bounds,
}: {
  events: CalEvent[];
  now: number;
  showOwner: boolean;
  viewerId: string;
  bounds: { tomorrowStart: number; dayAfterStart: number; weekEnd: number };
}) {
  const sections: { key: string; title: string; late?: boolean; items: CalEvent[] }[] = [
    { key: "overdue", title: "Overdue", late: true, items: [] },
    { key: "today", title: "Today", items: [] },
    { key: "tomorrow", title: "Tomorrow", items: [] },
    { key: "week", title: "This week", items: [] },
    { key: "later", title: "Later", items: [] },
  ];
  for (const e of events) {
    const t = e.at.getTime();
    const i = t < now ? 0 : t < bounds.tomorrowStart ? 1 : t < bounds.dayAfterStart ? 2 : t < bounds.weekEnd ? 3 : 4;
    sections[i].items.push(e);
  }
  const visible = sections.filter((s) => s.items.length);
  if (!visible.length) return <Empty>Nothing scheduled. Set a follow-up, reminder or site visit from a lead&apos;s page.</Empty>;

  return (
    <div className="space-y-8">
      {visible.map((s) => (
        <section key={s.key}>
          <h2 className={`mb-3 flex items-center gap-2 text-base font-extrabold tracking-tight ${s.late ? "text-[var(--s-late)]" : "text-[var(--s-text)]"}`}>
            {s.title}
            <span
              className={`rounded-lg px-2 py-0.5 text-xs font-bold tabular-nums ${
                s.late ? "bg-[color-mix(in_srgb,var(--s-late)_10%,#fff)]" : "bg-[var(--s-seg)] text-[var(--s-text-2)]"
              }`}
            >
              {s.items.length}
            </span>
          </h2>
          <div className="card divide-y divide-[var(--s-border)]">
            {s.items.map((e) => {
              const when = s.key === "today" || s.key === "tomorrow" ? fmtTime(e.at) : fmtDateTime(e.at);
              const sub =
                e.kind === "reminder"
                  ? `Reminder · ${e.lead?.name ?? ""}`
                  : e.lead
                    ? [displayPhone(e.lead.phone), requirementSummary(e.lead as Parameters<typeof requirementSummary>[0]), e.property?.reference_no].filter(Boolean).join(" · ")
                    : [e.property?.title, e.property?.locality, e.note].filter(Boolean).join(" · ");
              return (
                <HoverCard key={e.key} className="block" card={<EventCard e={e} now={now} viewerId={viewerId} />}>
                  <Link
                    href={e.href}
                    className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-4 transition-colors hover:bg-[var(--s-hover)] sm:flex-nowrap"
                  >
                    <div className={`w-28 shrink-0 text-sm font-bold tabular-nums ${s.late ? "text-[var(--s-late)]" : "text-[var(--s-text)]"}`}>{when}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-bold text-[var(--s-text)]">{e.kind === "reminder" ? e.note : e.title}</div>
                      <div className="truncate text-[13px] text-[var(--s-muted)]">{sub}</div>
                    </div>
                    {showOwner && (
                      <div className="hidden w-36 shrink-0 truncate text-[13px] text-[var(--s-text-2)] md:block">
                        {e.kind === "expiry" ? "—" : e.ownerName ?? <span className="font-semibold text-amber-700">Unassigned</span>}
                      </div>
                    )}
                    <div className="shrink-0">
                      {e.kind === "follow" && e.lead ? (
                        <ClientStatusBadge status={e.lead.status} />
                      ) : (
                        <span className={`badge inline-flex items-center gap-1 ${KIND_STYLE[e.kind].chip}`}>
                          {e.kind === "reminder" ? <BellIcon /> : <span className={`size-2 rounded-full ${KIND_STYLE[e.kind].dot}`} aria-hidden />}
                          {kindLabel(e.kind)}
                        </span>
                      )}
                    </div>
                  </Link>
                </HoverCard>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
