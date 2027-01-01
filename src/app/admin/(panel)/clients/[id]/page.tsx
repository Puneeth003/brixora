import type { Metadata } from "next";
import Link from "next/link";
import "@/styles/leads.css";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadClientFor, matchingListings, staffOptions } from "@/lib/crm";
import { displayPhone, formatDate, formatDateTime, formatPrice } from "@/lib/format";
import { istInputValue, nowMs } from "@/lib/time";
import { allSources, sourceLabel, sourceOptions } from "@/lib/lead-sources";
import { clientDesk, type Desk } from "@/lib/desks";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { PropertyStatusBadge } from "@/components/StatusBadge";
import { FollowUp, requirementSummary } from "@/components/crm/ClientBadges";
import { ClientStatusBadge } from "@/components/crm/ClientStageBadge";
import { ActivityForm, ClientForm, ReplyForm } from "@/components/crm/forms";
import { ClientTimeline, type TimelineEntry } from "@/components/crm/ClientTimeline";
import { StagePipeline } from "@/components/crm/stages/StagePipeline";
import { StageSlaBadge } from "@/components/crm/stages/StageSlaBadge";
import { CustomFieldsPanel } from "@/components/crm/fields/CustomFieldsPanel";
import { CustomFieldInputs } from "@/components/crm/fields/CustomFieldInputs";
import { LeadHeaderExtras } from "@/components/crm/lead-flags/LeadHeaderExtras";
import { ReminderPanel } from "@/components/crm/reminders/ReminderPanel";
import { NotesPanel } from "@/components/crm/notes/NotesPanel";
import { FilesPanel } from "@/components/crm/files/FilesPanel";
import { TrashClientButton } from "@/components/crm/trash/TrashClientButton";
import { BestSuggestions } from "@/components/crm/BestSuggestions";
import { ShortlistSelectionProvider } from "@/components/crm/shortlist/selection";
import { ShortlistPanel } from "@/components/crm/shortlist/ShortlistPanel";
import { ClientVisits } from "@/components/crm/visits/ClientVisits";
import { ConvertToDeal } from "@/components/deals/ConvertToDeal";
import { OwnerPicker } from "@/components/crm/OwnerPicker";
import { CoOwnersPicker } from "@/components/crm/CoOwnersPicker";
import { HighlightStar } from "@/components/leads/LeadRowParts";
import { IconMail, IconPhone, IconWhatsApp } from "@/components/leads/icons";
import { markEnquiryRead } from "../../../crm-actions";
import type { Client, EnquiryMessage, PropertyStatus } from "@/lib/types";

export const metadata: Metadata = { title: "Client" };

type EnquiryRow = { id: string; message: string | null; created_at: string; user_id: string | null; property_id: string | null; reference_no: string | null; title: string | null };

export default async function ClientPage({ params }: PageProps<"/admin/clients/[id]">) {
  const staff = await requireStaff();
  await connection();
  const { id } = await params;
  const c = await loadClientFor(staff, id);
  if (!c) notFound();
  const now = nowMs();

  // Co-owners (Shared with, migration 026; none if the table isn't there yet).
  const coOwners = await db
    .all<{ id: string; name: string | null; email: string | null }>(
      "SELECT u.id, u.name, u.email FROM client_owners co JOIN users u ON u.id = co.user_id WHERE co.client_id = ? ORDER BY co.created_at",
      [c.id],
    )
    .catch(() => []);
  const [activities, enquiries, people, member, interest, matches, staffList, sources] = await Promise.all([
    db.all<TimelineEntry>(
      `SELECT a.*, u.name AS actor_name, p.reference_no FROM client_activities a
         LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN properties p ON p.id = a.property_id
        WHERE a.client_id = ? ORDER BY a.created_at DESC LIMIT 200`,
      [c.id],
    ),
    db.all<EnquiryRow>(
      `SELECT e.id, e.message, e.created_at, e.user_id, e.property_id, p.reference_no, p.title
         FROM enquiries e LEFT JOIN properties p ON p.id = e.property_id
        WHERE e.client_id = ? ORDER BY e.created_at DESC`,
      [c.id],
    ),
    db.all<{ id: string; name: string | null; email: string | null; work_phone: string | null }>(
      "SELECT id, name, email, work_phone FROM users WHERE id IN (?)",
      [[c.assigned_to ?? "", c.broker_id ?? ""]],
    ),
    db.one<{ id: string; name: string | null; created_at: string; last_login_at: string | null; is_active: boolean }>(
      "SELECT id, name, created_at, last_login_at, is_active FROM users WHERE phone = ? AND role = 'owner'",
      [c.phone],
    ),
    c.property_id
      ? db.one<{ id: string; reference_no: string; title: string; price: number; listing_type: "sale" | "rent"; status: PropertyStatus }>(
          "SELECT id, reference_no, title, price, listing_type, status FROM properties WHERE id = ?",
          [c.property_id],
        )
      : Promise.resolve(null),
    matchingListings(c),
    staffOptions(),
    allSources(),
  ]);

  const messages = enquiries.length
    ? await db.all<EnquiryMessage & { author_name: string | null }>(
        `SELECT m.*, u.name AS author_name FROM enquiry_messages m LEFT JOIN users u ON u.id = m.author_id
          WHERE m.enquiry_id IN (?) ORDER BY m.created_at`,
        [enquiries.map((e) => e.id)],
      )
    : [];
  const ownedListings = member
    ? await db.all<{ id: string; reference_no: string; title: string; status: PropertyStatus; price: number; listing_type: "sale" | "rent" }>(
        "SELECT id, reference_no, title, status, price, listing_type FROM properties WHERE owner_id = ? AND status <> 'draft' ORDER BY created_at DESC",
        [member.id],
      )
    : [];
  const savedCount = member ? await db.count("SELECT COUNT(*) FROM saved_properties WHERE user_id = ?", [member.id]) : 0;

  const person = (pid: string | null) => people.find((p) => p.id === pid);
  const agent = person(c.assigned_to);
  const broker = person(c.broker_id);
  const propertyChoices = [
    ...(interest ? [{ id: interest.id, label: `${interest.reference_no} · ${interest.title}` }] : []),
    ...enquiries.filter((e) => e.property_id && e.reference_no).map((e) => ({ id: e.property_id!, label: `${e.reference_no} · ${e.title}` })),
    ...matches.map((m) => ({ id: m.id, label: `${m.reference_no} · ${m.title}` })),
  ].filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i);
  const wa = `https://wa.me/${c.phone}`;
  // Listings already shared with, enquired about or visited by this client.
  const onTimeline = [...new Set([c.property_id, ...activities.map((a) => a.property_id)].filter((x): x is string => Boolean(x)))];

  const initials =
    c.name
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?";

  return (
    // Listings ticked in Best suggestions feed the shortlist composer (feature: shortlist).
    <ShortlistSelectionProvider>
      {/* The Leads look (Luca CRM), scoped to this page by .leads-ui (styles/leads.css). */}
      <div className="leads-ui lead-page space-y-5">
        <Link href="/admin/clients" className="lp-back">
          ← Leads
        </Link>

        <header className="lp-head">
          <div className="dw-hd">
            <span aria-hidden className="dw-avt">
              {initials}
            </span>
            <div className="dw-title">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[22px] leading-tight font-extrabold tracking-tight text-[#101828]">{c.name}</h1>
                <LeadKindBadge desk={clientDesk(c)} type={c.type} />
                <ClientStatusBadge status={c.status} desk={clientDesk(c)} />
                <StageSlaBadge client={c} now={now} />
                {member && <span className="badge bg-[var(--s-brand-soft)] text-[var(--brand)]">Member</span>}
              </div>
              <p>
                {displayPhone(c.phone)} · {sourceLabel(sources, c.source)} · added {formatDate(c.created_at)}
              </p>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <a href={`tel:+${c.phone}`} className="lp-chip call">
                <IconPhone /> {displayPhone(c.phone)}
              </a>
              <a href={wa} target="_blank" rel="noopener" className="lp-chip wa">
                <IconWhatsApp /> WhatsApp
              </a>
              {/* The team inbox: history, replies and templates from the brokerage number. */}
              <Link href={`/admin/chats?c=${c.phone}`} className="lp-chip wa">
                <IconWhatsApp /> Chat history
              </Link>
              {c.email && (
                <a href={`mailto:${c.email}`} className="lp-chip mail">
                  <IconMail /> <span className="truncate">{c.email}</span>
                </a>
              )}
              <ConvertToDeal client={c} staff={staff} />
              <HighlightStar id={c.id} on={Boolean(c.is_highlighted)} variant="header" />
            </div>
          </div>
          <div className="dw-tagstrip">
            <LeadHeaderExtras client={c} staff={staff} />
          </div>
        </header>

        <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
          <div className="min-w-0 space-y-5">
            <section className="card space-y-4 p-6">
              <SectionTitle>Pipeline</SectionTitle>
              <StagePipeline client={c} staff={staff} />
            </section>

            <NotesPanel client={c} staff={staff} />

            <section className="card space-y-4 p-6">
              <SectionTitle>Log a call, visit or note</SectionTitle>
              <ActivityForm clientId={c.id} properties={propertyChoices} />
            </section>

            {enquiries.length > 0 && (
              <section className="space-y-3">
                <SectionTitle count={enquiries.length}>Website enquiries</SectionTitle>
                {enquiries.map((e) => {
                  const thread = messages.filter((m) => m.enquiry_id === e.id);
                  const unread = thread.some((m) => m.sender === "member" && !m.read_at);
                  return (
                    <div key={e.id} id={`enquiry-${e.id}`} className="card space-y-3 p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <p className="flex min-w-0 flex-wrap items-center gap-2">
                          {e.reference_no ? (
                            <Link
                              href={`/properties/${e.reference_no}`}
                              target="_blank"
                              className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 font-mono text-xs font-bold text-[var(--brand)] hover:underline"
                            >
                              {e.reference_no}
                            </Link>
                          ) : (
                            <span className="text-[var(--s-muted)]">Listing removed</span>
                          )}
                          <span className="truncate font-semibold text-[var(--s-text-2)]">{e.title}</span>
                          {unread && <span className="rounded-full bg-[var(--s-late)] px-2 py-0.5 text-[11px] font-extrabold text-white">New</span>}
                        </p>
                        <span className="text-xs text-[var(--s-muted)]">{formatDateTime(e.created_at)}</span>
                      </div>
                      <div className="space-y-2.5">
                        <Bubble side="member" name={c.name} at={e.created_at} body={e.message || "(no message)"} />
                        {thread.map((m) => (
                          <Bubble key={m.id} side={m.sender} name={m.sender === "staff" ? (m.author_name ?? "Team") : c.name} at={m.created_at} body={m.body} unread={m.sender === "member" && !m.read_at} />
                        ))}
                      </div>
                      {!e.user_id && <p className="text-xs text-[var(--s-muted)]">Not signed up yet: they&apos;ll see replies once they sign in with {displayPhone(c.phone)}.</p>}
                      <div className="border-t border-[var(--s-border)] pt-3">
                        <ReplyForm enquiryId={e.id} />
                      </div>
                      {unread && (
                        <form action={markEnquiryRead.bind(null, e.id)}>
                          <button className="text-xs font-bold text-[var(--brand)] hover:underline">Mark as read</button>
                        </form>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            <ClientTimeline activities={activities} staff={staff} />
          </div>

          <aside className="space-y-5">
            <section className="card space-y-4 p-6 text-sm">
              <SectionTitle>Summary</SectionTitle>
              <p className="font-semibold text-[var(--s-text-2)]">{requirementSummary(c)}</p>
              <dl className="divide-y divide-[var(--s-border)]">
                <Row term="Next follow-up">
                  <FollowUp at={c.next_follow_up} now={now} />
                </Row>
                <Row term="Last contact">{formatDateTime(c.last_contact_at)}</Row>
                <Row term="Owner">
                  {staff.role === "admin" ? (
                    <OwnerPicker clientId={c.id} ownerId={c.assigned_to} staff={staffList} />
                  ) : agent ? (
                    (agent.name ?? agent.email)
                  ) : (
                    <span className="text-amber-700">Unassigned</span>
                  )}
                </Row>
                {(staff.role === "admin" || coOwners.length > 0) && (
                  <Row term="Shared with">
                    <CoOwnersPicker clientId={c.id} ownerId={c.assigned_to} coOwners={coOwners} staff={staffList} canEdit={staff.role === "admin"} />
                  </Row>
                )}
                {broker && (
                  <Row term="Broker">
                    {broker.name ?? broker.email}
                    {broker.work_phone ? ` · ${broker.work_phone}` : ""}
                  </Row>
                )}
                {interest && (
                  <Row term="Interested in">
                    <Link href={staff.role === "admin" ? `/admin/properties/${interest.id}` : `/properties/${interest.reference_no}`} className="font-bold text-[var(--brand)] hover:underline">
                      {interest.reference_no}
                    </Link>{" "}
                    · {formatPrice(interest.price, interest.listing_type)} <PropertyStatusBadge status={interest.status} listingType={interest.listing_type} />
                  </Row>
                )}
              </dl>
              {c.notes && <p className="whitespace-pre-line rounded-2xl bg-[var(--s-bg)] p-4 text-[var(--s-text-2)]">{c.notes}</p>}
            </section>

            <ReminderPanel client={c} staff={staff} now={now} />

            <CustomFieldsPanel client={c} staff={staff} />

            <FilesPanel client={c} staff={staff} />

            {member && (
              <section className="card space-y-3 p-6 text-sm">
                <SectionTitle>Member account</SectionTitle>
                <p className="text-[var(--s-text-2)]">
                  Joined {formatDate(member.created_at)} · last sign-in {formatDate(member.last_login_at)}
                  {!member.is_active && <span className="badge ml-2 bg-red-100 text-red-700">Blocked</span>}
                </p>
                <p className="text-[var(--s-text-2)]">
                  {savedCount} saved propert{savedCount === 1 ? "y" : "ies"}
                </p>
                {ownedListings.length > 0 && (
                  <ul className="space-y-1.5">
                    {ownedListings.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[var(--s-bg)] px-3 py-2">
                        <Link href={staff.role === "admin" ? `/admin/properties/${p.id}` : `/properties/${p.reference_no}`} className="font-mono text-xs font-bold text-[var(--brand)] hover:underline">
                          {p.reference_no}
                        </Link>
                        <PropertyStatusBadge status={p.status} listingType={p.listing_type} />
                        <span className="truncate text-[var(--s-text-2)]">{p.title}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <BestSuggestions client={c} staff={staff} onTimeline={onTimeline} now={now} />

            <ShortlistPanel client={c} staff={staff} />

            <ClientVisits clientId={c.id} staff={staff} />

            <details className="card group p-6">
              <summary className="flex cursor-pointer list-none items-center justify-between text-[20px] font-extrabold">
                Edit details
                <span aria-hidden className="text-base text-[var(--s-muted)] transition group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <div className="mt-5">
                <ClientForm
                  client={c}
                  staff={staffList}
                  isAdmin={staff.role === "admin"}
                  followUpValue={istInputValue(c.next_follow_up)}
                  sources={sourceOptions(sources, c.source)}
                  extraFields={<CustomFieldInputs desk={clientDesk(c)} values={c.custom_json} />}
                />
              </div>
            </details>

            <TrashClientButton client={c} staff={staff} />
          </aside>
        </div>
      </div>
    </ShortlistSelectionProvider>
  );
}

function SectionTitle({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
      {children}
      {count !== undefined && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold">{count}</span>}
    </h2>
  );
}

// What kind of lead this is, from its desk: a buyer, a rental (tenant or landlord) or a sale (owner selling).
const KIND: Record<Desk, { label: string; cls: string }> = {
  buy: { label: "Buy", cls: "bg-sky-50 text-sky-700 ring-sky-200" },
  rent: { label: "Rental", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
  sale: { label: "Sale", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
};

function LeadKindBadge({ desk, type }: { desk: Desk; type: Client["type"] }) {
  const kind = KIND[desk];
  const who = CLIENT_TYPES.find((t) => t.value === type)?.label;
  return (
    <span className={`badge ring-1 ring-inset ${kind.cls}`} title={`${kind.label} lead${who ? ` · ${who}` : ""}`}>
      {kind.label}
      {who ? ` · ${who}` : ""}
    </span>
  );
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
      <dt className="shrink-0 font-semibold text-[var(--s-muted)]">{term}</dt>
      <dd className="min-w-0 text-right font-semibold text-[var(--s-text)]">{children}</dd>
    </div>
  );
}

function Bubble({ side, name, at, body, unread }: { side: "staff" | "member"; name: string; at: string; body: string; unread?: boolean }) {
  const staff = side === "staff";
  return (
    <div className={`flex ${staff ? "justify-end" : ""}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${staff ? "rounded-br-md bg-[var(--s-brand-soft)] text-[var(--s-text)]" : "rounded-bl-md bg-[var(--s-seg)] text-[var(--s-text)]"} ${
          unread ? "ring-2 ring-red-300" : ""
        }`}
      >
        <p className="whitespace-pre-line">{body}</p>
        <p className={`mt-1 text-[11px] font-semibold text-[var(--s-muted)] ${staff ? "text-right" : ""}`}>
          {name} · {formatDateTime(at)}
        </p>
      </div>
    </div>
  );
}
