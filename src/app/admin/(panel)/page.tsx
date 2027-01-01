import Link from "next/link";
import { PushPrompt } from "@/components/admin/PushPrompt";
import { connection } from "next/server";
import { requireStaff, type Staff } from "@/lib/auth";
import { clientScope, newMatchesFor } from "@/lib/crm";
import { NEW_MATCH_DAYS } from "@/lib/match";
import { requirementSummary } from "@/components/crm/ClientBadges";
import { ShareListingActions } from "@/components/crm/MatchActions";
import { ACTIVITY_TYPES, label } from "@/lib/crm-constants";
import type { Client, ClientActivityType, Property } from "@/lib/types";
import { openStages, stageLabel, stagesForLeadView, type LeadStage } from "@/lib/lead-stages";
import { countWon } from "@/lib/lead-wins";
import { db } from "@/lib/db";
import { formatDateTime, formatPrice } from "@/lib/format";
import { endOfTodayIst, istHour, nowMs, startOfMonthIst } from "@/lib/time";
import { Empty } from "@/components/admin/ui";
import { PropertyStatusBadge } from "@/components/StatusBadge";
import { activeDesk } from "@/lib/desks-server";
import { clientDesk, clientDeskFilter, deskLabel, enquiryDeskFilter, ownerSideDeskFilter, propertyDeskFilter, type Desk } from "@/lib/desks";
import { NewLeadSuggestions } from "@/components/crm/NewLeadSuggestions";
import { HotColdCard } from "@/components/perf/HotColdCard";

// Dashboard: welcome banner, four quick numbers, the client pipeline (donut) and, on
// the right, "My activity": upcoming follow-ups, site visits and the latest activity.
// Admins see everything; agents see their own clients and visits. Every number and queue
// follows the active desk (an agent's own desk, or the admin desk switcher).

const IST = "Asia/Kolkata";

function greeting() {
  const h = istHour();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Welcome back";
}

/** "You have 4 listings to review and 4 follow-ups due today." (zero counts are left out) */
function summarize(items: [number, string, string, string][]) {
  const parts = items.filter(([n]) => n > 0).map(([n, one, many, tail]) => `${n} ${n === 1 ? one : many}${tail ? ` ${tail}` : ""}`);
  if (!parts.length) return "You're all caught up. Nothing needs your attention right now.";
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return `You have ${list}.`;
}

const initialsOf = (name: string | null | undefined) =>
  (name ?? "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "•";

export default async function DashboardPage() {
  const staff = await requireStaff();
  await connection();
  const isAdmin = staff.role === "admin";
  // The desk the numbers and queues are for (null = all desks).
  const desk = await activeDesk(staff);
  const crm = await loadCrm(staff, desk);
  const matches = await deskMatches(staff, desk, crm.now);
  // The buy desk has no owner-side work; the sale desk has no enquiries.
  const ownerWork = desk !== "buy";
  const seekerWork = desk !== "sale";

  type QueueRow = Pick<Property, "id" | "reference_no" | "title" | "status" | "price" | "listing_type" | "locality" | "submitted_at" | "verified_at">;
  const ownerSide = ownerSideDeskFilter(desk, "p");
  const listed = propertyDeskFilter(desk, "p");
  const [pending, live, queue, pipeline, enquiryQueue] = isAdmin
    ? await Promise.all([
        db.count(`SELECT COUNT(*) FROM properties p WHERE p.status IN ('pending', 'under_review') AND ${ownerSide.sql}`, ownerSide.values),
        db.count(`SELECT COUNT(*) FROM properties p WHERE p.status = 'approved' AND ${listed.sql}`, listed.values),
        ownerWork
          ? db.all<QueueRow>(
              `SELECT p.id, p.reference_no, p.title, p.status, p.price, p.listing_type, p.locality, p.submitted_at, p.verified_at FROM properties p
                WHERE p.status IN ('pending', 'under_review') AND ${ownerSide.sql} ORDER BY p.verified_at IS NULL, p.submitted_at ASC LIMIT 5`,
              ownerSide.values,
            )
          : ([] as QueueRow[]),
        loadPipeline(crm.now, desk),
        desk && seekerWork ? newEnquiries(desk) : ([] as EnquiryRow[]),
      ])
    : [0, 0, [] as QueueRow[], null, [] as EnquiryRow[]];

  // Admins' counts follow the desk (the Sale view is sellers and buyers); agents' cover all their own leads.
  const clientsLabel = !isAdmin ? "Open clients" : desk === "sale" ? "Open sellers & buyers" : desk === "buy" ? "Open buyers" : "Open clients";
  const stats = isAdmin
    ? desk === "buy"
      ? [
          { label: "New enquiries", value: pipeline?.newEnquiries ?? 0, href: "/admin/enquiries", icon: ICONS.inbox },
          { label: "Sale listings live", value: live, href: "/admin/listings", icon: ICONS.home },
          { label: clientsLabel, value: crm.openCount, href: "/admin/clients", icon: ICONS.users },
          { label: "Due today", value: crm.due, href: "/admin/clients?tab=due", icon: ICONS.clock },
        ]
      : [
          { label: "To review", value: pending, href: "/admin/submissions", icon: ICONS.inbox },
          { label: desk ? `${desk === "rent" ? "Rent" : "Sale"} listings live` : "Live listings", value: live, href: "/admin/listings", icon: ICONS.home },
          { label: clientsLabel, value: crm.openCount, href: "/admin/clients", icon: ICONS.users },
          { label: "Site audits", value: crm.visitsOpen, href: "/admin/verifications", icon: ICONS.shield },
        ]
    : [
        { label: "Due today", value: crm.due, href: "/admin/clients?tab=due", icon: ICONS.clock },
        { label: "New leads", value: crm.fresh, href: "/admin/clients?tab=new", icon: ICONS.star },
        { label: clientsLabel, value: crm.openCount, href: "/admin/clients", icon: ICONS.users },
        ownerWork
          ? { label: "Site audits", value: crm.visitsOpen, href: "/admin/verifications", icon: ICONS.shield }
          : { label: "Won this month", value: crm.wonMonth, href: "/admin/sales?period=month", icon: ICONS.star },
      ];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-6">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[28px] font-extrabold tracking-tight">Dashboard</h1>
          {desk && (
            <span className="badge bg-[var(--s-brand-soft)] text-[var(--brand)]" title={isAdmin ? "Change it with the desk switcher in the sidebar" : undefined}>
              {deskLabel(desk)}
            </span>
          )}
        </div>

        <PushPrompt />

        <section className="admin-hero-gold flex items-center gap-6">
          <div className="relative min-w-0 flex-1">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-[26px]">
              {greeting()}
              {staff.name ? `, ${staff.name.split(" ")[0]}` : ""}!
            </h2>
            <p className="mt-1.5 max-w-lg text-sm text-white/85">
              {summarize(
                isAdmin
                  ? [
                      [ownerWork ? (pipeline?.readyToApprove ?? 0) : 0, "listing", "listings", "ready for final approval"],
                      [ownerWork ? (pipeline?.auditNeeded ?? 0) : 0, "listing", "listings", "waiting for a site visit to be booked"],
                      [seekerWork ? (pipeline?.newEnquiries ?? 0) : 0, "new enquiry", "new enquiries", "to call back"],
                      [crm.due, "follow-up", "follow-ups", "due today"],
                      [crm.unread, "unread message", "unread messages", ""],
                    ]
                  : [
                      [crm.due, "follow-up", "follow-ups", "due today"],
                      [crm.fresh, "new lead", "new leads", "to call"],
                      [crm.unread, "unread message", "unread messages", ""],
                    ],
              )}
            </p>
            <div className="mt-5 flex flex-wrap gap-2.5">
              {(isAdmin
                ? [
                    ownerWork ? { href: "/admin/submissions", label: "Review submissions" } : { href: "/admin/enquiries", label: "Call back enquiries" },
                    { href: "/admin/clients/new", label: "Add client" },
                  ]
                : [
                    { href: "/admin/clients/new", label: "Add client" },
                    { href: "/admin/calendar", label: "Open calendar" },
                  ]
              ).map((a) => (
                <Link key={a.href} href={a.href} className="rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-[#1c1a14] shadow-sm transition hover:bg-white/90">
                  {a.label}
                </Link>
              ))}
            </div>
          </div>
          <div className="relative hidden size-28 shrink-0 items-center justify-center rounded-full bg-white/15 ring-4 ring-white/30 sm:flex">
            <span className="flex size-[88px] items-center justify-center rounded-full bg-white text-3xl font-extrabold text-[var(--accent)]">
              {initialsOf(staff.name ?? staff.email)}
            </span>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {stats.map((s) => (
            <Link key={s.label} href={s.href} className="card flex items-center gap-3.5 p-4 transition hover:shadow-[var(--s-shadow-lg)]">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_14%,white)] text-[var(--accent)]">
                {s.icon}
              </span>
              <span className="min-w-0">
                <span className="block text-xl leading-tight font-extrabold tabular-nums">{s.value}</span>
                <span className="block truncate text-xs font-semibold text-[var(--s-muted)]">{s.label}</span>
              </span>
            </Link>
          ))}
        </div>

        {pipeline && <ListingPipeline p={pipeline} desk={desk} />}

        {isAdmin && desk && seekerWork && <EnquiryQueue rows={enquiryQueue} desk={desk} />}

        <PipelineCard byStatus={crm.byStatus} stages={crm.stages} />

        <section className="card p-6">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
              New matches
              {matches.total > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold tabular-nums">{matches.total}</span>}
            </h2>
            <p className="text-xs text-[var(--s-muted)]">
              Listings approved in the last {NEW_MATCH_DAYS} days that suit {isAdmin ? "a client" : "your clients"}
            </p>
          </div>
          {matches.rows.length ? (
            <ul className="divide-y divide-[var(--s-border)]">
              {matches.rows.map(({ client, listing, preferred }) => (
                <li key={`${client.id}:${listing.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="truncate text-sm">
                      <Link href={`/admin/clients/${client.id}`} className="font-bold hover:text-[var(--brand)]">
                        {client.name}
                      </Link>
                      <span className="text-[var(--s-muted)]"> · {requirementSummary(client)}</span>
                    </p>
                    <p className="mt-0.5 truncate text-xs text-[var(--s-muted)]">
                      <Link href={`/properties/${listing.reference_no}`} target="_blank" className="font-bold text-[var(--brand)] hover:underline">
                        {listing.title}
                      </Link>{" "}
                      · {formatPrice(listing.price, listing.listing_type)} · {listing.locality}
                      {isAdmin && ` · ${client.agent_name ?? "Unassigned"}`}
                    </p>
                    {preferred && <span className="badge mt-1.5 bg-[var(--s-brand-soft)] text-[var(--brand)]">Preferred area</span>}
                  </div>
                  <ShareListingActions client={client} listing={listing} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No new matches. They appear here when a newly approved listing fits a client&apos;s requirements.</Empty>
          )}
          {matches.total > matches.rows.length && (
            <p className="mt-4 text-xs text-[var(--s-muted)]">
              Showing {matches.rows.length} of {matches.total}. Mark matches as shared to see the rest.
            </p>
          )}
        </section>

        {/* Buyers' and tenants' leads: nothing to show on the sale (owners) desk. */}
        {seekerWork && <NewLeadSuggestions staff={staff} desk={desk} now={crm.now} />}

        {isAdmin && <HotColdCard desk={desk} />}

        {isAdmin && ownerWork && (
          <section className="card p-6">
            <div className="mb-4 flex items-baseline justify-between">
              <h2 className="text-lg font-extrabold tracking-tight">Review queue</h2>
              <Link href="/admin/submissions" className="text-sm font-bold text-[var(--accent)] hover:underline">
                View all
              </Link>
            </div>
            {queue.length ? (
              <ul className="-mx-2 divide-y divide-[var(--s-border)]">
                {queue.map((p) => (
                  <li key={p.id}>
                    <Link href={`/admin/properties/${p.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-2 py-3 hover:bg-[var(--s-hover)]">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold">{p.title}</p>
                        <p className="truncate text-xs text-[var(--s-muted)]">
                          <span className="font-mono">{p.reference_no}</span> · {p.locality} · {formatDateTime(p.submitted_at)}
                        </p>
                      </div>
                      <span className="text-sm font-bold whitespace-nowrap tabular-nums">{formatPrice(p.price, p.listing_type)}</span>
                      <span className={`text-xs font-bold ${p.verified_at ? "text-emerald-700" : "text-amber-700"}`}>
                        {p.verified_at ? "✓ Audit passed" : "Awaiting audit"}
                      </span>
                      <PropertyStatusBadge status={p.status} listingType={p.listing_type} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>Nothing waiting for review.</Empty>
            )}
          </section>
        )}
      </div>

      <aside className="min-w-0 space-y-6 rounded-[24px] bg-[#f6efe3] p-5 sm:p-6">
        <h2 className="text-[26px] font-extrabold tracking-tight">My activity</h2>

        <ActivitySection title="Upcoming follow-ups" href="/admin/calendar" empty="No follow-ups scheduled.">
          {crm.followUps.map((c) => (
            <DateRow
              key={c.id}
              href={`/admin/clients/${c.id}`}
              at={c.next_follow_up!}
              overdue={new Date(c.next_follow_up!).getTime() < crm.now}
              title={c.name}
              sub={`${timeOf(c.next_follow_up!)} · ${stageLabel(crm.stages, c.status)}`}
            />
          ))}
        </ActivitySection>

        {ownerWork && (
          <ActivitySection title="Upcoming site audits" href="/admin/verifications" empty="No site audits booked.">
            {crm.visits.map((v) => (
              <DateRow
                key={v.id}
                href={`/admin/verifications/${v.id}`}
                at={v.scheduled_at}
                overdue={new Date(v.scheduled_at).getTime() < crm.now}
                title={v.title}
                sub={`${timeOf(v.scheduled_at)} · ${v.reference_no}${isAdmin && v.assignee ? ` · ${v.assignee}` : ""}`}
              />
            ))}
          </ActivitySection>
        )}

        <ActivitySection title="Latest activity" href={isAdmin ? "/admin/activity" : "/admin/clients"} empty="Nothing logged yet.">
          {crm.recent.map((a) => (
            <Link key={a.id} href={`/admin/clients/${a.client_id}`} className="flex items-center gap-3 rounded-2xl bg-white px-3.5 py-3 shadow-sm transition hover:shadow-md">
              <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--accent)_18%,white)] text-xs font-extrabold text-[#7a5d1f]">
                {initialsOf(a.actor_name ?? a.client_name)}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold">{a.actor_name ?? a.client_name}</span>
                <span className="block truncate text-xs text-[var(--s-muted)]">
                  {label(ACTIVITY_TYPES, a.type)} · {a.client_name}
                </span>
              </span>
            </Link>
          ))}
        </ActivitySection>
      </aside>
    </div>
  );
}

/** Admin work queues for the listing process: audit → final approval → live → expiry, on the active desk. */
async function loadPipeline(now: number, desk: Desk | null) {
  const inReview = "p.status IN ('pending', 'under_review')";
  const hadIssues = "EXISTS (SELECT 1 FROM site_verifications v WHERE v.property_id = p.id AND v.status = 'completed' AND v.result = 'issues')";
  const own = ownerSideDeskFilter(desk, "p");
  const enq = enquiryDeskFilter(desk, "p", "c");
  const [auditNeeded, visitsBooked, visitsOverdue, readyToApprove, auditIssues, docsToCheck, requests, newEnquiries, expiring, reaudit] = await Promise.all([
    db.count(
      `SELECT COUNT(*) FROM properties p WHERE ${inReview} AND p.verified_at IS NULL AND NOT ${hadIssues} AND ${own.sql}
          AND NOT EXISTS (SELECT 1 FROM site_verifications v WHERE v.property_id = p.id AND v.status = 'scheduled')`,
      own.values,
    ),
    db.count(`SELECT COUNT(*) FROM site_verifications v JOIN properties p ON p.id = v.property_id WHERE v.status = 'scheduled' AND ${own.sql}`, own.values),
    db.count(`SELECT COUNT(*) FROM site_verifications v JOIN properties p ON p.id = v.property_id WHERE v.status = 'scheduled' AND v.scheduled_at < ? AND ${own.sql}`, [
      new Date(now),
      ...own.values,
    ]),
    db.count(`SELECT COUNT(*) FROM properties p WHERE ${inReview} AND p.verified_at IS NOT NULL AND ${own.sql}`, own.values),
    db.count(`SELECT COUNT(*) FROM properties p WHERE ${inReview} AND p.verified_at IS NULL AND ${hadIssues} AND ${own.sql}`, own.values),
    db.count(`SELECT COUNT(*) FROM property_documents d JOIN properties p ON p.id = d.property_id WHERE d.status = 'pending' AND p.status <> 'draft' AND ${own.sql}`, own.values),
    db.count(`SELECT COUNT(*) FROM change_requests r JOIN properties p ON p.id = r.property_id WHERE r.status = 'pending' AND r.submitted = 1 AND ${own.sql}`, own.values),
    // Same as the Enquiries page's "New" tab.
    db.count(
      `SELECT COUNT(*) FROM enquiries e LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN properties p ON p.id = e.property_id
        WHERE (c.id IS NULL OR (c.status = 'new' AND c.deleted_at IS NULL)) AND ${enq.sql}`,
      enq.values,
    ),
    db.count(`SELECT COUNT(*) FROM properties p WHERE p.status = 'approved' AND p.expires_at <= ? AND ${own.sql}`, [new Date(now + 7 * 86_400_000), ...own.values]),
    db.count(`SELECT COUNT(*) FROM properties p WHERE p.status = 'approved' AND p.verified_at IS NULL AND p.audit_skipped_at IS NULL AND ${own.sql}`, own.values),
  ]);
  return { auditNeeded, visitsBooked, visitsOverdue, readyToApprove, auditIssues, docsToCheck, requests, newEnquiries, expiring, reaudit };
}

function ListingPipeline({ p, desk }: { p: Awaited<ReturnType<typeof loadPipeline>>; desk: Desk | null }) {
  type Tile = { label: string; value: number; href: string; hint: string; tone?: "warn" | "bad" | "good"; side: "owner" | "seeker" };
  const all: Tile[] = [
    { label: "Book a site visit", value: p.auditNeeded, href: "/admin/submissions?tab=new", hint: "New submissions with no visit yet", tone: "warn", side: "owner" },
    {
      label: "Site audits booked",
      value: p.visitsBooked,
      href: "/admin/verifications",
      hint: p.visitsOverdue ? `${p.visitsOverdue} overdue` : "Waiting for the auditor",
      tone: p.visitsOverdue ? "bad" : undefined,
      side: "owner",
    },
    { label: "Ready for final approval", value: p.readyToApprove, href: "/admin/submissions?tab=approval", hint: "Audit passed", tone: "good", side: "owner" },
    { label: "Audit found issues", value: p.auditIssues, href: "/admin/submissions?tab=issues", hint: "Follow up with the owner", tone: "bad", side: "owner" },
    { label: "Documents to check", value: p.docsToCheck, href: "/admin/submissions?tab=all", hint: "Uploaded by owners", tone: "warn", side: "owner" },
    { label: "Change requests", value: p.requests, href: "/admin/requests", hint: "From owners of live listings", tone: "warn", side: "owner" },
    { label: "New enquiries", value: p.newEnquiries, href: "/admin/enquiries", hint: "Not contacted yet", tone: "bad", side: "seeker" },
    { label: "Expiring in 7 days", value: p.expiring, href: "/admin/listings?tab=expiring", hint: "Extend or let them lapse", tone: "warn", side: "owner" },
    { label: "Live, needs re-audit", value: p.reaudit, href: "/admin/listings?tab=reaudit", hint: "Changed since the site visit", tone: "warn", side: "owner" },
  ];
  // The buy desk works no owner-side queues and the sale desk no enquiries; hide what can't apply.
  const tiles = all.filter((t) => (t.side === "owner" ? desk !== "buy" : desk !== "sale"));
  if (!tiles.length || desk === "buy") return null;
  const toneCls = { warn: "text-amber-700", bad: "text-[var(--s-late)]", good: "text-emerald-700" } as const;
  return (
    <section className="card p-6">
      <h2 className="mb-4 text-lg font-extrabold tracking-tight">{desk ? `${desk === "rent" ? "Rent" : "Sale"} listing pipeline` : "Listing pipeline"}</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="rounded-2xl border border-[var(--s-border)] p-3.5 transition hover:bg-[var(--s-hover)]">
            <span className={`block text-2xl leading-tight font-extrabold tabular-nums ${t.value && t.tone ? toneCls[t.tone] : ""}`}>{t.value}</span>
            <span className="block text-sm font-bold">{t.label}</span>
            <span className="block truncate text-xs text-[var(--s-muted)]">{t.hint}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

type EnquiryRow = {
  id: string;
  name: string;
  created_at: string;
  message: string | null;
  reference_no: string | null;
  title: string | null;
  client_id: string | null;
  agent_name: string | null;
};

/** The desk's newest enquiries nobody has called back yet (same rule as the Enquiries page's "New" tab). */
function newEnquiries(desk: Desk) {
  const enq = enquiryDeskFilter(desk, "p", "c");
  return db.all<EnquiryRow>(
    `SELECT e.id, e.name, e.created_at, e.message, p.reference_no, p.title, c.id AS client_id, a.name AS agent_name
       FROM enquiries e LEFT JOIN properties p ON p.id = e.property_id LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN users a ON a.id = c.assigned_to
      WHERE (c.id IS NULL OR (c.status = 'new' AND c.deleted_at IS NULL)) AND ${enq.sql}
      ORDER BY e.created_at ASC LIMIT 5`,
    enq.values,
  );
}

/** Rent and buy desks: who to call back first (oldest first). */
function EnquiryQueue({ rows, desk }: { rows: EnquiryRow[]; desk: Desk }) {
  return (
    <section className="card p-6">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-extrabold tracking-tight">{desk === "rent" ? "Tenants to call back" : "Buyers to call back"}</h2>
        <Link href="/admin/enquiries" className="text-sm font-bold text-[var(--accent)] hover:underline">
          View all
        </Link>
      </div>
      {rows.length ? (
        <ul className="-mx-2 divide-y divide-[var(--s-border)]">
          {rows.map((e) => (
            <li key={e.id}>
              <Link
                href={e.client_id ? `/admin/clients/${e.client_id}` : "/admin/enquiries"}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-2 py-3 hover:bg-[var(--s-hover)]"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{e.name}</p>
                  <p className="truncate text-xs text-[var(--s-muted)]">
                    {e.reference_no ? <span className="font-mono">{e.reference_no}</span> : "General enquiry"}
                    {e.title && ` · ${e.title}`} · {formatDateTime(e.created_at)}
                  </p>
                </div>
                <span className={`text-xs font-bold ${e.agent_name ? "text-[var(--s-text-2)]" : "text-amber-700"}`}>{e.agent_name ?? "Unassigned"}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>Everyone on this desk has been called back.</Empty>
      )}
    </section>
  );
}

/** New matches limited to the desk's clients. */
async function deskMatches(staff: Staff, desk: Desk | null, now: number) {
  if (!desk) return newMatchesFor(staff, now);
  // Sellers and landlords never get matches, so the sale desk has none.
  if (desk === "sale") return { rows: [], total: 0 };
  const all = await newMatchesFor(staff, now, 500);
  const rows = all.rows.filter((m) => clientDesk(m.client) === desk);
  return { rows: rows.slice(0, 6), total: rows.length };
}

/** Follow-ups, pipeline, visits and recent activity: everyone's for admins, an agent's own otherwise. */
async function loadCrm(staff: Staff, desk: Desk | null) {
  // Own clients (agents) on the active desk.
  const own = clientScope(staff);
  // Agents already see only their own clients; the desk narrows the view for admins only,
  // so an agent's own lead that sits on another desk never disappears.
  const onDesk = clientDeskFilter(staff.role === "admin" ? desk : null, "c");
  const scope = { sql: `${own.sql} AND ${onDesk.sql}`, values: [...own.values, ...onDesk.values] };
  const visitDesk = ownerSideDeskFilter(desk, "p");
  const enqDesk = enquiryDeskFilter(desk, "p", "c");
  const now = nowMs();
  // "Due" = before midnight tonight, India time (same as the Leads "Follow-ups due" tab and Workload).
  const endOfToday = endOfTodayIst();
  const monthStart = startOfMonthIst();
  const open = "c.status NOT IN ('won', 'lost')";
  const mineVisit = `${staff.role === "admin" ? "" : " AND v.assigned_to = ?"} AND ${visitDesk.sql}`;
  const visitArgs = [...(staff.role === "admin" ? [] : [staff.userId]), ...visitDesk.values];

  const [stages, due, fresh, openCount, wonMonth, unread, byStatus, followUps, visitsOpen, visits, recent] = await Promise.all([
    stagesForLeadView(staff.role === "admin" ? desk : null),
    db.count(`SELECT COUNT(*) FROM clients c WHERE ${scope.sql} AND ${open} AND c.next_follow_up < ?`, [...scope.values, endOfToday]),
    db.count(`SELECT COUNT(*) FROM clients c WHERE ${scope.sql} AND c.status = 'new'`, scope.values),
    db.count(`SELECT COUNT(*) FROM clients c WHERE ${scope.sql} AND ${open}`, scope.values),
    // Wins from the stage history (lead-wins.ts), like Reports, Workload and the Sales dashboard.
    countWon({ from: monthStart, desk: staff.role === "admin" ? desk : null, where: own }),
    db.count(
      `SELECT COUNT(*) FROM enquiry_messages m JOIN enquiries e ON e.id = m.enquiry_id LEFT JOIN clients c ON c.id = e.client_id
         LEFT JOIN properties p ON p.id = e.property_id
        WHERE ${own.sql} AND ${enqDesk.sql} AND m.sender = 'member' AND m.read_at IS NULL`,
      [...own.values, ...enqDesk.values],
    ),
    db.all<{ status: Client["status"]; n: number }>(`SELECT c.status, COUNT(*) AS n FROM clients c WHERE ${scope.sql} GROUP BY c.status`, scope.values),
    db.all<Client>(
      `SELECT c.* FROM clients c WHERE ${scope.sql} AND ${open} AND c.next_follow_up IS NOT NULL ORDER BY c.next_follow_up ASC LIMIT 3`,
      scope.values,
    ),
    db.count(`SELECT COUNT(*) FROM site_verifications v JOIN properties p ON p.id = v.property_id WHERE v.status = 'scheduled'${mineVisit}`, visitArgs),
    db.all<{ id: string; scheduled_at: string; reference_no: string; title: string; assignee: string | null }>(
      `SELECT v.id, v.scheduled_at, p.reference_no, p.title, u.name AS assignee
         FROM site_verifications v JOIN properties p ON p.id = v.property_id LEFT JOIN users u ON u.id = v.assigned_to
        WHERE v.status = 'scheduled' AND v.scheduled_at IS NOT NULL${mineVisit}
        ORDER BY v.scheduled_at ASC LIMIT 3`,
      visitArgs,
    ),
    db.all<{ id: string; type: ClientActivityType; client_id: string; client_name: string; actor_name: string | null }>(
      `SELECT a.id, a.type, a.client_id, c.name AS client_name, u.name AS actor_name
         FROM client_activities a JOIN clients c ON c.id = a.client_id LEFT JOIN users u ON u.id = a.actor_id AND u.role IN ('admin', 'agent')
        WHERE ${scope.sql} ORDER BY a.created_at DESC LIMIT 3`,
      scope.values,
    ),
  ]);
  return { now, stages, due, fresh, openCount, wonMonth, unread, byStatus, followUps, visitsOpen, visits, recent };
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });

function ActivitySection({ title, href, empty, children }: { title: string; href: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section>
      <div className="mb-2.5 flex items-baseline justify-between">
        <h3 className="text-sm font-bold text-[var(--s-text)]">{title}</h3>
        <Link href={href} className="text-xs font-bold text-[var(--accent)] hover:underline">
          View all
        </Link>
      </div>
      {children.length ? <div className="space-y-2.5">{children}</div> : <p className="rounded-2xl bg-white/60 px-4 py-3 text-xs text-[var(--s-muted)]">{empty}</p>}
    </section>
  );
}

/** Row with a small date badge (day + month), title and a time line. */
function DateRow({ href, at, title, sub, overdue }: { href: string; at: string; title: string; sub: string; overdue?: boolean }) {
  const d = new Date(at);
  const day = d.toLocaleDateString("en-IN", { timeZone: IST, day: "numeric" });
  const mon = d.toLocaleDateString("en-IN", { timeZone: IST, month: "short" });
  return (
    <Link href={href} className="flex items-center gap-3 rounded-2xl bg-white px-3.5 py-3 shadow-sm transition hover:shadow-md">
      <span
        className={`flex size-10 shrink-0 flex-col items-center justify-center rounded-xl leading-none ${
          overdue ? "bg-red-50 text-red-600" : "bg-[color-mix(in_srgb,var(--accent)_14%,white)] text-[#7a5d1f]"
        }`}
      >
        <span className="text-sm font-extrabold">{day}</span>
        <span className="mt-0.5 text-[9px] font-bold uppercase">{mon}</span>
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-bold">{title}</span>
        <span className={`block truncate text-xs ${overdue ? "font-semibold text-red-600" : "text-[var(--s-muted)]"}`}>{overdue ? `Overdue · ${sub}` : sub}</span>
      </span>
    </Link>
  );
}

/**
 * Donut of clients by pipeline stage, with a bar per stage beside it. Stages come from
 * Settings → Lead stages (custom ones included); keys no stage has any more show as "Other".
 */
function PipelineCard({ byStatus, stages }: { byStatus: { status: Client["status"]; n: number }[]; stages: LeadStage[] }) {
  const n = (v: unknown) => Number(v) || 0;
  const total = byStatus.reduce((a, r) => a + n(r.n), 0);
  const known = new Set(stages.map((s) => s.key));
  const other = byStatus.filter((r) => !known.has(r.status)).reduce((a, r) => a + n(r.n), 0);
  // Open stages in order, then won and lost (stagesForLeadView already orders them).
  const rows = [
    ...openStages(stages),
    ...stages.filter((s) => s.kind !== "open"),
  ].map((s) => ({ value: s.key, label: s.label, color: s.color, href: `/admin/clients?tab=${encodeURIComponent(s.key)}` as string | null }));
  if (other > 0) rows.push({ value: "__other", label: "Other", color: "#94a3b8", href: null });
  const count = (key: string) => (key === "__other" ? other : n(byStatus.find((r) => r.status === key)?.n));
  const max = Math.max(1, ...rows.map((s) => count(s.value)));
  const R = 52;
  const C = 2 * Math.PI * R;
  const GAP = total > 1 ? 3 : 0;
  let offset = 0;

  return (
    <section className="card p-6">
      <div className="mb-5 flex items-baseline justify-between">
        <h2 className="text-lg font-extrabold tracking-tight">Client pipeline</h2>
        <p className="text-sm font-extrabold tabular-nums">{total} clients</p>
      </div>
      <div className="grid items-center gap-8 sm:grid-cols-[180px_1fr]">
        <div className="relative mx-auto size-[180px]">
          <svg viewBox="0 0 140 140" className="size-full -rotate-90" aria-label={`${total} clients by stage`}>
            <circle cx="70" cy="70" r={R} fill="none" stroke="var(--s-seg)" strokeWidth="18" />
            {total > 0 &&
              rows.map((s) => {
                const n = count(s.value);
                if (!n) return null;
                const len = (n / total) * C;
                const seg = (
                  <circle
                    key={s.value}
                    cx="70"
                    cy="70"
                    r={R}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="18"
                    strokeDasharray={`${Math.max(len - GAP, 0.5)} ${C}`}
                    strokeDashoffset={-offset}
                  >
                    <title>{`${s.label}: ${n}`}</title>
                  </circle>
                );
                offset += len;
                return seg;
              })}
          </svg>
          <span className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-3xl font-extrabold tabular-nums">{total}</span>
            <span className="text-xs font-semibold text-[var(--s-muted)]">clients</span>
          </span>
        </div>
        <ul className="space-y-3.5">
          {rows.map((s) => {
            const body = (
              <>
                <span className="flex items-center justify-between text-sm font-semibold">
                  <span className="flex items-center gap-2 group-hover:text-[var(--brand)]">
                    <span className="size-2.5 rounded-full" style={{ background: s.color }} />
                    {s.label}
                  </span>
                  <span className="font-extrabold tabular-nums">{count(s.value)}</span>
                </span>
                <span className="mt-1.5 block h-1.5 rounded-full bg-[var(--s-seg)]">
                  <span className="block h-full rounded-full" style={{ width: `${(count(s.value) / max) * 100}%`, background: s.color }} />
                </span>
              </>
            );
            return (
              <li key={s.value}>
                {s.href ? (
                  <Link href={s.href} className="group block">
                    {body}
                  </Link>
                ) : (
                  <div className="group block">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

const svg = (d: string) => (
  <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
const ICONS = {
  inbox: svg("M12 3v12m-5-5 5 5 5-5M5 21h14"),
  home: svg("M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5M10 21v-6h4v6"),
  users: svg("M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a5.5 5.5 0 0 1 3.5 6"),
  shield: svg("M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM9 12l2 2 4-4"),
  clock: svg("M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z"),
  star: svg("M12 3l2.2 5.6L20 9.3l-4.5 3.8 1.4 5.9L12 15.9 7.1 19l1.4-5.9L4 9.3l5.8-.7z"),
};
