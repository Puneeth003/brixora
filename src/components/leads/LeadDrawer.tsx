import Link from "next/link";
import { Suspense } from "react";
import type { Staff } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadClientFor, staffOptions } from "@/lib/crm";
import { OwnerPicker } from "@/components/crm/OwnerPicker";
import { ACTIVITY_TYPES, CLIENT_TYPES, label } from "@/lib/crm-constants";
import { clientDesk, DESKS } from "@/lib/desks";
import { displayPhone, formatDate, formatDateTime, formatPrice } from "@/lib/format";
import { allSources, sourceLabel, sourceOptions } from "@/lib/lead-sources";
import { findStage, stagesFor } from "@/lib/lead-stages";
import { allTags, tagsForClient } from "@/lib/lead-tags";
import { isLooking } from "@/lib/match";
import { istInputValue } from "@/lib/time";
import { ActivityForm, ClientForm } from "@/components/crm/forms";
import { StagePipeline } from "@/components/crm/stages/StagePipeline";
import { StageSlaBadge } from "@/components/crm/stages/StageSlaBadge";
import { CustomFieldsPanel } from "@/components/crm/fields/CustomFieldsPanel";
import { CustomFieldInputs } from "@/components/crm/fields/CustomFieldInputs";
import { FlagToggles, TagEditor, TemperatureControl } from "@/components/crm/lead-flags/LeadFlagControls";
import { DealValueEditor } from "@/components/crm/lead-flags/DealValueEditor";
import { ReminderPanel } from "@/components/crm/reminders/ReminderPanel";
import { FilesPanel } from "@/components/crm/files/FilesPanel";
import { BestSuggestions } from "@/components/crm/BestSuggestions";
import { ShortlistSelectionProvider } from "@/components/crm/shortlist/selection";
import { ShortlistPanel } from "@/components/crm/shortlist/ShortlistPanel";
import { ClientVisits } from "@/components/crm/visits/ClientVisits";
import { AddNoteForm, NoteBody } from "@/components/crm/notes/NoteEditor";
import { ConvertToDeal } from "@/components/deals/ConvertToDeal";
import type { Client } from "@/lib/types";
import { DrawerFrame, type DrawerTabDef } from "./DrawerFrame";
import type { DrawerTab } from "./LeadsShell";
import { HighlightStar, TrashButton } from "./LeadRowParts";
import {
  IconBell,
  IconCalendar,
  IconChevron,
  IconClock,
  IconDoc,
  IconEdit,
  IconExternal,
  IconHome,
  IconLayers,
  IconMail,
  IconMapPin,
  IconNote,
  IconPhone,
  IconSpark,
  IconUser,
  IconWhatsApp,
} from "./icons";

// The lead drawer on the Leads list (?lead=<id>), Luca's .crm-drawer: header with the
// highlight star and Move to Trash, the dark hero band, contact actions, temperature,
// flags and tags, and tabs for Overview, Activity, Notes, Reminders, Files, Suggestions
// and Visits. Every pane reuses Brixora's own components and server actions; access is
// loadClientFor (scope + not in Trash), and each action re-checks it.

export const DRAWER_TABS: DrawerTab[] = ["overview", "activity", "notes", "reminders", "files", "suggestions", "visits"];

export function initials(name: string) {
  return (
    name
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?"
  );
}

export async function LeadDrawer({ staff, id, tab, now }: { staff: Staff; id: string; tab: DrawerTab; now: number }) {
  const c = await loadClientFor(staff, id);
  if (!c) return <MissingLead />;

  const desk = clientDesk(c);
  const [stages, sources, tags, library, people, counts, owners, recent] = await Promise.all([
    stagesFor(desk),
    allSources(),
    tagsForClient(c.id).catch(() => []),
    allTags(),
    db.all<{ id: string; name: string | null; email: string | null }>("SELECT id, name, email FROM users WHERE id IN (?)", [[c.assigned_to ?? "", c.created_by ?? ""]]),
    db.one<{ notes: number; files: number; reminders: number; visits: number }>(
      `SELECT (SELECT COUNT(*) FROM client_activities WHERE client_id = ? AND type = 'note') AS notes,
              (SELECT COUNT(*) FROM client_files WHERE client_id = ?) AS files,
              (SELECT COUNT(*) FROM lead_reminders WHERE client_id = ? AND done_at IS NULL) AS reminders,
              (SELECT COUNT(*) FROM lead_visits WHERE client_id = ? AND status IN ('requested', 'confirmed')) AS visits`,
      [c.id, c.id, c.id, c.id],
    ).catch(() => null),
    staff.role === "admin" ? staffOptions() : Promise.resolve([]),
    db.all<ActivityRow>(
      `SELECT a.id, a.type, a.body, a.actor_id, a.created_at, a.edited_at, u.name AS actor_name, p.reference_no
         FROM client_activities a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN properties p ON p.id = a.property_id
        WHERE a.client_id = ? ORDER BY a.created_at DESC LIMIT 3`,
      [c.id],
    ).catch(() => [] as ActivityRow[]),
  ]);
  const person = (pid: string | null) => people.find((p) => p.id === pid);
  const agent = person(c.assigned_to);
  const creator = person(c.created_by);
  const stage = findStage(stages, c.status);
  const deskText = DESKS.find((d) => d.value === desk)?.label ?? "";
  const lt = c.listing_type ?? undefined;
  // Sellers and landlords offer a property; buyers, tenants and investors want one. The
  // Requirement card words itself for the side the lead is on.
  const ownerSide = c.type === "seller" || c.type === "landlord";
  const intent =
    c.type === "seller"
      ? c.listing_type === "rent" ? "Wants to rent out" : "Wants to sell"
      : c.type === "landlord"
        ? "Wants to rent out"
        : c.type === "tenant" || c.listing_type === "rent"
          ? "Wants to rent"
          : c.type === "investor"
            ? "Wants to invest"
            : "Wants to buy";
  const budget =
    c.budget_min || c.budget_max
      ? c.budget_min && c.budget_max
        ? `${formatPrice(c.budget_min, lt)} – ${formatPrice(c.budget_max, lt)}`
        : c.budget_max
          ? `up to ${formatPrice(c.budget_max, lt)}`
          : `from ${formatPrice(c.budget_min!, lt)}`
      : null;
  const flags = { temperature: c.temperature ?? null, is_hot: Boolean(c.is_hot), is_highlighted: Boolean(c.is_highlighted), about_to_convert: Boolean(c.about_to_convert) };
  const n = (v: unknown) => Number(v ?? 0);

  const tabs: DrawerTabDef[] = [
    { key: "overview", label: "Overview", icon: <IconUser /> },
    { key: "activity", label: "Activity", icon: <IconClock /> },
    { key: "notes", label: "Notes", icon: <IconNote />, badge: n(counts?.notes) },
    { key: "reminders", label: "Reminders", icon: <IconBell />, badge: n(counts?.reminders) },
    { key: "files", label: "Files", icon: <IconDoc />, badge: n(counts?.files) },
    { key: "visits", label: "Visits", icon: <IconHome />, badge: n(counts?.visits) },
    { key: "suggestions", label: "Matches", icon: <IconSpark /> },
  ];
  // Files last: the least used.
  tabs.push(tabs.splice(tabs.findIndex((t) => t.key === "files"), 1)[0]!);

  const header = (
    <>
      <div className="dw-avt" aria-hidden>
        {initials(c.name)}
      </div>
      <div className="dw-title">
        <h3 title={c.name}>
          {c.is_hot ? (
            <span className="mr-1 text-red-500" title="Priority (hot lead)">
              ★
            </span>
          ) : null}
          {c.name}
        </h3>
        <p>
          {displayPhone(c.phone)} · {sourceLabel(sources, c.source)} · added {formatDate(c.created_at)}
        </p>
      </div>
      <HighlightStar id={c.id} on={Boolean(c.is_highlighted)} variant="header" />
      <TrashButton id={c.id} name={c.name} variant="header" />
    </>
  );

  const overdue = c.next_follow_up ? new Date(c.next_follow_up).getTime() < now : false;
  const wantsLine = [
    intent,
    c.bedrooms ? (ownerSide ? `${c.bedrooms} BHK` : `${c.bedrooms}+ BHK`) : null,
    budget,
  ]
    .filter(Boolean)
    .join(" · ");

  // Action-first top: the three things people do most, then the facts that decide what to do.
  const top = (
    <div className="dw-top">
      <div className="dw-actions">
        <a href={`tel:+${c.phone}`} className="dw-act dw-act-call" aria-label={`Call ${c.name}`}>
          <IconPhone />
          Call
        </a>
        <a href={`https://wa.me/${c.phone}`} target="_blank" rel="noopener" className="dw-act dw-act-wa" aria-label={`WhatsApp ${c.name}`}>
          <IconWhatsApp />
          WhatsApp
        </a>
        <Link href={`/admin/clients/${c.id}`} className="dw-act" title="Open the full lead page">
          <IconExternal />
          Full page
        </Link>
        {c.email && (
          <a href={`mailto:${c.email}`} className="dw-act dw-act-icon" title={c.email} aria-label={`Email ${c.name}`}>
            <IconMail />
          </a>
        )}
      </div>

      <dl className="dw-facts">
        <div>
          <dt>Stage</dt>
          <dd>
            <span className="dw-stage">
              <span className="dot" style={{ backgroundColor: stage?.color ?? "#94a3b8" }} />
              {stage?.label ?? c.status}
            </span>
            <StageSlaBadge client={c} now={now} />
          </dd>
        </div>
        <div>
          <dt>Owner</dt>
          <dd>
            {staff.role === "admin" ? (
              <OwnerPicker clientId={c.id} ownerId={c.assigned_to} staff={owners} />
            ) : agent ? (
              (agent.name ?? agent.email)
            ) : (
              <span className="dw-warn">Unassigned</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Follow-up</dt>
          <dd>{c.next_follow_up ? <span className={overdue ? "dw-late" : ""}>{overdue ? "Overdue · " : ""}{formatDateTime(c.next_follow_up)}</span> : <span className="dw-muted">Not planned</span>}</dd>
        </div>
        <div>
          <dt>{ownerSide ? "Offers" : "Wants"}</dt>
          <dd>{wantsLine}</dd>
        </div>
        {c.localities && (
          <div>
            <dt>{ownerSide ? "Locality" : "Areas"}</dt>
            <dd>{c.localities}</dd>
          </div>
        )}
        {c.deal_value ? (
          <div>
            <dt>Deal value</dt>
            <dd className="font-extrabold">{formatPrice(Number(c.deal_value), lt)}</dd>
          </div>
        ) : null}
      </dl>

      <div className="dw-flags">
        <TemperatureControl clientId={c.id} value={flags.temperature} size="sm" />
        <FlagToggles clientId={c.id} state={flags} size="sm" />
        <TagEditor clientId={c.id} tags={tags} library={library} canCreate={staff.role === "admin"} />
      </div>
    </div>
  );

  const field = (lbl: string, value: React.ReactNode, full = false) => (
    <div className={`dw-field${full ? " full" : ""}`}>
      <div className="dw-field-lbl">{lbl}</div>
      <div className={`dw-field-val${value ? "" : " muted"}`}>{value || "Not set"}</div>
    </div>
  );

  const overview = (
    <>
      <section className="dw-card">
        <div className="dw-card-hd">
          <IconLayers /> Move stage
        </div>
        <StagePipeline client={c} staff={staff} />
      </section>

      <section className="dw-card">
        <div className="dw-card-hd">
          <IconClock /> Latest activity
        </div>
        {recent.length ? (
          <ol className="act-list">
            {recent.map((a) => (
              <li key={a.id} className="act-item">
                <span className="act-dot" style={{ "--dotc": DOT[a.type] ?? "#64748b" } as React.CSSProperties}>
                  <ActivityIcon type={a.type} />
                </span>
                <div className="act-body">
                  <strong>{label(ACTIVITY_TYPES, a.type)}</strong>{" "}
                  <small>
                    {a.actor_name ? `${a.actor_name} · ` : ""}
                    {formatDateTime(a.created_at)}
                  </small>
                  {a.body && <p className="act-text line-clamp-2">{a.body}</p>}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="dw-empty">Nothing logged yet. Log a call or note in the Activity tab.</p>
        )}
      </section>

      <section className="dw-card">
        <div className="dw-card-hd">
          <IconUser /> Contact
        </div>
        <div className="dw-grid">
          {field("Mobile", <a href={`tel:+${c.phone}`}>{displayPhone(c.phone)}</a>)}
          {field("Alternate phone", c.alt_phone)}
          {field("Email", c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : null, true)}
          {field("Source", sourceLabel(sources, c.source))}
          {field("Desk", deskText || null)}
          {field("Last contact", c.last_contact_at ? formatDateTime(c.last_contact_at) : null)}
          {field("Added", `${formatDateTime(c.created_at)}${creator ? ` · by ${creator.name ?? creator.email}` : ""}`, true)}
        </div>
      </section>

      <section className="dw-card">
        <div className="dw-card-hd">
          <IconMapPin /> {ownerSide ? "Property" : "Requirement"}
        </div>
        <div className="dw-grid">
          {field("Lead", `${label(CLIENT_TYPES, c.type)} · ${intent.toLowerCase()}`)}
          {field(ownerSide ? (c.type === "landlord" || c.listing_type === "rent" ? "Expected rent" : "Asking price") : "Budget", budget)}
          {field("Property types", c.property_types?.length ? c.property_types.join(", ").replace(/_/g, " ") : null, true)}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <DealValueEditor clientId={c.id} value={c.deal_value === null ? null : Number(c.deal_value)} listingType={c.listing_type} />
          <ConvertToDeal client={c} staff={staff} />
        </div>
        {c.notes && <p className="dw-note">{c.notes}</p>}
      </section>

      <Suspense fallback={<div className="dw-skel mb-3 h-28" />}>
        <CustomFieldsPanel client={c} staff={staff} />
      </Suspense>

      <details className="dw-card mt-3">
        <summary className="dw-card-hd">
          <IconEdit /> Edit details
          <IconChevron className="chev" />
        </summary>
        <Suspense fallback={<div className="dw-skel h-64" />}>
          <EditDetails client={c} isAdmin={staff.role === "admin"} sources={sources} />
        </Suspense>
      </details>
    </>
  );

  return (
    <DrawerFrame
      leadId={c.id}
      name={c.name}
      initialTab={tab}
      tabs={tabs}
      header={header}
      hero={top}
      strip={null}
      panes={{
        overview,
        activity: (
          <Suspense fallback={<PaneSkeleton />}>
            <ActivityPane client={c} staff={staff} />
          </Suspense>
        ),
        notes: (
          <Suspense fallback={<PaneSkeleton />}>
            <NotesPane client={c} staff={staff} />
          </Suspense>
        ),
        reminders: (
          <Suspense fallback={<PaneSkeleton />}>
            <ReminderPanel client={c} staff={staff} now={now} />
          </Suspense>
        ),
        files: (
          <Suspense fallback={<PaneSkeleton />}>
            <FilesPanel client={c} staff={staff} />
          </Suspense>
        ),
        suggestions: (
          <Suspense fallback={<PaneSkeleton />}>
            <SuggestionsPane client={c} staff={staff} now={now} />
          </Suspense>
        ),
        visits: (
          <Suspense fallback={<PaneSkeleton />}>
            <ClientVisits clientId={c.id} staff={staff} />
          </Suspense>
        ),
      }}
    />
  );
}

function PaneSkeleton() {
  return (
    <div className="space-y-3">
      <div className="dw-skel h-24" />
      <div className="dw-skel h-40" />
    </div>
  );
}

function MissingLead() {
  return (
    <DrawerFrame
      leadId="missing"
      name="Lead not found"
      initialTab="overview"
      tabs={[{ key: "overview", label: "Overview", icon: <IconUser /> }]}
      header={
        <>
          <div className="dw-avt" aria-hidden>
            ?
          </div>
          <div className="dw-title">
            <h3>Lead not available</h3>
            <p>It may be in Trash, or it isn&apos;t one of your leads.</p>
          </div>
        </>
      }
      hero={null}
      strip={null}
      panes={{ overview: <p className="dw-empty">Nothing to show. Close this and pick another lead.</p> }}
    />
  );
}

async function EditDetails({ client: c, isAdmin, sources }: { client: Client; isAdmin: boolean; sources: Awaited<ReturnType<typeof allSources>> }) {
  const staffList = await staffOptions();
  return (
    <ClientForm
      client={c}
      staff={staffList}
      isAdmin={isAdmin}
      followUpValue={istInputValue(c.next_follow_up)}
      sources={sourceOptions(sources, c.source)}
      extraFields={<CustomFieldInputs desk={clientDesk(c)} values={c.custom_json} />}
    />
  );
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

type ActivityRow = {
  id: string;
  type: string;
  body: string | null;
  actor_id: string | null;
  created_at: string;
  edited_at: string | null;
  actor_name: string | null;
  reference_no: string | null;
};

/** Timeline dot colour per activity type (Luca's activity list). */
const DOT: Record<string, string> = {
  note: "#64748b",
  call: "#0ea5e9",
  whatsapp: "#10b981",
  email: "#6366f1",
  meeting: "#f59e0b",
  site_visit: "#8b5cf6",
  status: "#16a34a",
  assigned: "#ec4899",
  enquiry: "#06b6d4",
  shortlist: "#14b8a6",
  deal: "#059669",
  reminder: "#f97316",
  file: "#475569",
  tag: "#d946ef",
  temperature: "#f43f5e",
  field: "#71717a",
  trash: "#ef4444",
  restore: "#65a30d",
  import: "#60a5fa",
  integration: "#0891b2",
};

function ActivityIcon({ type }: { type: string }) {
  if (type === "call") return <IconPhone />;
  if (type === "whatsapp") return <IconWhatsApp />;
  if (type === "email") return <IconMail />;
  if (type === "note") return <IconNote />;
  if (type === "site_visit") return <IconHome />;
  if (type === "meeting") return <IconCalendar />;
  if (type === "reminder") return <IconBell />;
  if (type === "file") return <IconDoc />;
  if (type === "status") return <IconLayers />;
  if (type === "assigned") return <IconUser />;
  return <IconClock />;
}

async function ActivityPane({ client: c, staff }: { client: Client; staff: Staff }) {
  const [activities, enquiries] = await Promise.all([
    db.all<ActivityRow>(
      `SELECT a.id, a.type, a.body, a.actor_id, a.created_at, a.edited_at, u.name AS actor_name, p.reference_no
         FROM client_activities a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN properties p ON p.id = a.property_id
        WHERE a.client_id = ? ORDER BY a.created_at DESC LIMIT 200`,
      [c.id],
    ),
    db.all<{ property_id: string; reference_no: string; title: string }>(
      `SELECT DISTINCT e.property_id, p.reference_no, p.title FROM enquiries e JOIN properties p ON p.id = e.property_id WHERE e.client_id = ?`,
      [c.id],
    ),
  ]);
  const interest = c.property_id ? await db.one<{ id: string; reference_no: string; title: string }>("SELECT id, reference_no, title FROM properties WHERE id = ?", [c.property_id]) : null;
  const properties = [
    ...(interest ? [{ id: interest.id, label: `${interest.reference_no} · ${interest.title}` }] : []),
    ...enquiries.map((e) => ({ id: e.property_id, label: `${e.reference_no} · ${e.title}` })),
  ].filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i);

  return (
    <>
      <section className="dw-card">
        <div className="dw-card-hd">
          <IconPhone /> Log a call, visit or note
        </div>
        <ActivityForm clientId={c.id} properties={properties} />
      </section>
      <section className="dw-card">
        <div className="dw-card-hd">
          <IconClock /> Timeline
          {activities.length > 0 && <span className="dw-card-count">{activities.length}</span>}
        </div>
        {activities.length ? (
          <ol className="act-list">
            {activities.map((a) => {
              const mine = Boolean(a.actor_id) && a.actor_id === staff.userId;
              return (
                <li key={a.id} className="act-item">
                  <span className="act-dot" style={{ "--dotc": DOT[a.type] ?? "#64748b" } as React.CSSProperties}>
                    <ActivityIcon type={a.type} />
                  </span>
                  <div className="act-body">
                    <strong>{label(ACTIVITY_TYPES, a.type)}</strong>{" "}
                    <small>
                      {a.actor_name ? `${a.actor_name} · ` : ""}
                      {formatDateTime(a.created_at)}
                      {a.reference_no ? ` · ${a.reference_no}` : ""}
                      {a.edited_at ? " · edited" : ""}
                    </small>
                    {a.type === "note" ? (
                      <NoteBody note={{ id: a.id, body: a.body, edited_at: a.edited_at }} canEdit={mine} canDelete={mine || staff.role === "admin"} className="act-text" />
                    ) : (
                      a.body && <p className="act-text">{a.body}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="dw-empty">Nothing logged yet.</p>
        )}
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

async function NotesPane({ client: c, staff }: { client: Client; staff: Staff }) {
  const notes = await db.all<{ id: string; body: string | null; actor_id: string | null; created_at: string; edited_at: string | null; actor_name: string | null }>(
    `SELECT a.id, a.body, a.actor_id, a.created_at, a.edited_at, COALESCE(u.name, u.email) AS actor_name
       FROM client_activities a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.client_id = ? AND a.type = 'note' ORDER BY a.created_at DESC LIMIT 100`,
    [c.id],
  );
  return (
    <section className="dw-card">
      <div className="dw-card-hd">
        <IconNote /> Notes
        {notes.length > 0 && <span className="dw-card-count">{notes.length}</span>}
      </div>
      <div className="note-form">
        <AddNoteForm clientId={c.id} />
      </div>
      {notes.length ? (
        <ul className="note-list">
          {notes.map((n) => {
            const mine = n.actor_id === staff.userId;
            return (
              <li key={n.id} className="note-item">
                <span className="note-avt" aria-hidden>
                  {initials(n.actor_name ?? "System")}
                </span>
                <div className="note-bubble">
                  <strong>{n.actor_name ?? "System"}</strong>
                  <NoteBody note={{ id: n.id, body: n.body, edited_at: n.edited_at }} canEdit={mine} canDelete={mine || staff.role === "admin"} />
                  <small>
                    {formatDateTime(n.created_at)}
                    {n.edited_at ? ` · edited ${formatDateTime(n.edited_at)}` : ""}
                  </small>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="dw-empty">No notes yet. Jot down preferences, family, timing or objections.</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Suggestions (best matches) and shortlists
// ---------------------------------------------------------------------------

async function SuggestionsPane({ client: c, staff, now }: { client: Client; staff: Staff; now: number }) {
  if (!isLooking(c)) {
    return (
      <section className="dw-card">
        <div className="dw-card-hd">
          <IconSpark /> Best suggestions
        </div>
        <p className="dw-empty">Suggestions are for buyers and tenants who are looking. Set what they are looking for under Overview → Edit details.</p>
      </section>
    );
  }
  const shared = await db.all<{ property_id: string }>("SELECT DISTINCT property_id FROM client_activities WHERE client_id = ? AND property_id IS NOT NULL", [c.id]);
  const onTimeline = [...new Set([c.property_id, ...shared.map((s) => s.property_id)].filter((x): x is string => Boolean(x)))];
  return (
    <ShortlistSelectionProvider>
      <div className="space-y-3">
        <BestSuggestions client={c} staff={staff} onTimeline={onTimeline} now={now} />
        <ShortlistPanel client={c} staff={staff} />
      </div>
    </ShortlistSelectionProvider>
  );
}
