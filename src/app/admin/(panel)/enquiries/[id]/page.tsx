import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { staffOptions } from "@/lib/crm";
import { sourceLabelOf } from "@/lib/lead-sources";
import { clientDesk } from "@/lib/desks";
import { ClientStatusBadge } from "@/components/crm/ClientStageBadge";
import { StageSlaBadge } from "@/components/crm/stages/StageSlaBadge";
import { StatusForm } from "@/components/crm/forms";
import { findStage, stagesFor } from "@/lib/lead-stages";
import { displayPhone, formatDateTime, formatPrice } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { bestSuggestions, requirementsFor, MATCH_TIERS, type ScoredListing } from "@/lib/match-score";
import { VISIT_STATUS, type LeadVisitStatus } from "@/lib/lead-visit-constants";
import { publicImageUrl } from "@/lib/site";
import { TIER_BADGE } from "@/components/crm/BestSuggestions";
import { Dropdown } from "@/components/Dropdown";
import type { Client, ListingType, PropertyStatus } from "@/lib/types";
import { PropertyStatusBadge } from "@/components/StatusBadge";
import { assignEnquiryLead, createLeadFromEnquiry, markContacted, markNotInterested } from "../../../enquiry-actions";

export const metadata: Metadata = { title: "Lead" };

// One enquiry opened as a lead: who asked, about which property, where they came from,
// what to offer them (suggestions from the live listings) and the next steps.

type Enquiry = {
  id: string;
  name: string;
  phone: string;
  message: string | null;
  created_at: string;
  forwarded: boolean;
  shortlist_id: string | null;
  client_id: string | null;
  property_id: string | null;
  reference_no: string | null;
  title: string | null;
  price: number | null;
  listing_type: ListingType | null;
  locality: string | null;
  bedrooms: number | null;
  property_status: PropertyStatus | null;
  cover: string | null;
};

export default async function EnquiryLeadPage({ params }: PageProps<"/admin/enquiries/[id]">) {
  await requireAdmin();
  await connection();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const e = await db.one<Enquiry>(
    `SELECT e.id, e.name, e.phone, e.message, e.created_at, e.forwarded, e.shortlist_id, e.client_id,
            p.id AS property_id, p.reference_no, p.title, p.price, p.listing_type, p.locality, p.bedrooms, p.status AS property_status,
            (SELECT i.watermarked_path FROM property_images i WHERE i.property_id = p.id AND i.is_visible = 1 AND i.approved = 1
              ORDER BY i.is_cover DESC, i.sort_order LIMIT 1) AS cover
       FROM enquiries e LEFT JOIN properties p ON p.id = e.property_id WHERE e.id = ?`,
    [id],
  );
  if (!e) notFound();
  // Enquiries and clients are one list now (Leads): open this lead there, on its suggestions.
  if (e.client_id) redirect(`/admin/clients?lead=${e.client_id}&ltab=suggestions`);

  const now = nowMs();
  const [client, agent, partner, others, visits, staff] = await Promise.all([
    e.client_id ? db.one<Client>("SELECT * FROM clients WHERE id = ?", [e.client_id]) : Promise.resolve(null),
    e.client_id
      ? db.one<{ name: string | null }>("SELECT u.name FROM clients c JOIN users u ON u.id = c.assigned_to WHERE c.id = ?", [e.client_id])
      : Promise.resolve(null),
    e.client_id
      ? db.one<{ name: string | null; company: string | null }>("SELECT u.name, u.company FROM clients c JOIN users u ON u.id = c.broker_id WHERE c.id = ?", [e.client_id])
      : Promise.resolve(null),
    db.all<{ id: string; created_at: string; reference_no: string | null }>(
      "SELECT e.id, e.created_at, p.reference_no FROM enquiries e LEFT JOIN properties p ON p.id = e.property_id WHERE e.phone = ? AND e.id <> ? ORDER BY e.created_at DESC LIMIT 10",
      [e.phone, e.id],
    ),
    db.all<{ id: string; scheduled_at: string; status: LeadVisitStatus }>("SELECT id, scheduled_at, status FROM lead_visits WHERE enquiry_id = ? ORDER BY scheduled_at", [e.id]),
    staffOptions(),
  ]);

  // A lead without a CRM record still gets suggestions, from the property they asked about.
  const lead: Client | null =
    client ??
    (e.property_id && e.listing_type
      ? ({
          id: "",
          name: e.name,
          phone: e.phone,
          type: e.listing_type === "rent" ? "tenant" : "buyer",
          status: "new",
          listing_type: e.listing_type,
          property_types: [],
          localities: null,
          bedrooms: null,
          budget_min: null,
          budget_max: null,
          property_id: e.property_id,
        } as unknown as Client)
      : null);
  const [suggestions, basis] = lead ? await Promise.all([bestSuggestions(lead, { limit: 12, now }), requirementsFor(lead).then((r) => r.basis)]) : [[], null];

  // Where the lead came from.
  const source = e.shortlist_id
    ? "Shortlist we sent them"
    : partner
      ? `Partner: ${partner.name ?? "partner"}${partner.company ? ` (${partner.company})` : ""}`
      : client
        ? await sourceLabelOf(client.source)
        : "Website enquiry";
  const digits = e.phone.replace(/\D/g, "");
  const agents = staff.filter((s) => s.agent_type === null || s.agent_type === "agent");
  const open = client && client.status !== "won" && client.status !== "lost";
  // The lead's desk's stages (custom per desk): the stage picker, and "mark contacted" only when the desk has that stage.
  const stages = client ? await stagesFor(clientDesk(client)) : [];
  const canMarkContacted = client?.status === "new" && Boolean(findStage(stages, "contacted"));

  return (
    <div className="space-y-6">
      <Link href="/admin/enquiries" className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--s-muted)] hover:text-[var(--brand)]">
        ← Enquiries
      </Link>

      <header className="card flex flex-wrap items-start justify-between gap-4 p-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[26px] font-extrabold tracking-tight">{e.name}</h1>
            {client && <ClientStatusBadge status={client.status} desk={clientDesk(client)} />}
            {client && <StageSlaBadge client={client} now={now} />}
          </div>
          <p className="mt-1 text-sm text-[var(--s-muted)]">
            {displayPhone(e.phone)} · enquired {formatDateTime(e.created_at)}
          </p>
          <p className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className="badge bg-[var(--s-brand-soft)] text-[var(--brand)]">Source: {source}</span>
            {e.listing_type && <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">{e.listing_type === "rent" ? "Wants to rent" : "Wants to buy"}</span>}
            <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">{agent?.name ? `Agent: ${agent.name}` : "Not assigned"}</span>
            {!e.forwarded && <span className="badge bg-red-100 text-red-700">WhatsApp forward failed</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`tel:+${digits}`} className="btn-primary">
            Call
          </a>
          <a href={`https://wa.me/${digits}`} target="_blank" rel="noopener" className="btn-secondary">
            WhatsApp
          </a>
          {client ? (
            <Link href={`/admin/clients/${client.id}`} className="btn-secondary">
              Open full lead →
            </Link>
          ) : (
            <form action={createLeadFromEnquiry.bind(null, e.id)}>
              <button className="btn-secondary">Create lead in CRM</button>
            </form>
          )}
        </div>
      </header>

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-6">
          <section className="card space-y-3 p-6 text-sm">
            <h2 className="text-[20px] font-extrabold tracking-tight">Their enquiry</h2>
            <p className="whitespace-pre-wrap text-[var(--s-text)]">{e.message || "No message."}</p>
            {visits.length > 0 && (
              <div className="rounded-2xl bg-[var(--s-hover)] p-3">
                <p className="text-xs font-bold tracking-wider text-[var(--s-muted)] uppercase">Site visit asked for</p>
                {visits.map((v) => (
                  <p key={v.id} className="mt-1 flex items-center gap-2">
                    <span className="font-semibold">{formatDateTime(v.scheduled_at)}</span>
                    <span className={`badge ${VISIT_STATUS[v.status].cls}`}>{VISIT_STATUS[v.status].label}</span>
                  </p>
                ))}
                <Link href="/admin/visits" className="mt-2 inline-block text-xs font-bold text-[var(--brand)] hover:underline">
                  Confirm in Site visits →
                </Link>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
              Suggested properties
              {suggestions.length > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold">{suggestions.length}</span>}
            </h2>
            <p className="text-xs text-[var(--s-muted)]">
              {basis
                ? `Available listings similar to ${basis.reference_no}, the one they asked about (type, area, bedrooms and a price within 25%).`
                : "Available listings that fit this lead's saved requirements."}
            </p>
            {suggestions.length ? (
              MATCH_TIERS.map((t) => {
                const rows = suggestions.filter((s) => s.tier === t.value);
                if (!rows.length) return null;
                return (
                  <div key={t.value} className="space-y-2">
                    <p className="px-1 text-xs font-extrabold tracking-wide text-[var(--s-text-2)] uppercase">{t.label}</p>
                    <ul className="grid gap-2.5 sm:grid-cols-2">
                      {rows.map((m) => (
                        <Suggestion key={m.id} m={m} />
                      ))}
                    </ul>
                  </div>
                );
              })
            ) : (
              <p className="card p-5 text-sm text-[var(--s-muted)]">
                No similar listings live right now. {client ? "Add their budget and areas on the full lead to widen the search." : ""}
              </p>
            )}
            {client && suggestions.length > 0 && (
              <Link href={`/admin/clients/${client.id}`} className="inline-block text-sm font-bold text-[var(--brand)] hover:underline">
                Pick some and send them a shortlist →
              </Link>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          {e.property_id && (
            <section className="card overflow-hidden text-sm">
              {e.cover && (
                // eslint-disable-next-line @next/next/no-img-element -- already resized and watermarked
                <img src={publicImageUrl(e.cover)!} alt="" className="aspect-[16/9] w-full object-cover" />
              )}
              <div className="space-y-1 p-5">
                <p className="text-xs font-bold tracking-wider text-[var(--s-muted)] uppercase">They asked about</p>
                <Link href={`/admin/properties/${e.property_id}`} className="block font-bold hover:text-[var(--brand)]">
                  {e.title}
                </Link>
                <p className="text-[var(--s-muted)]">
                  <span className="font-mono">{e.reference_no}</span> · {e.locality}
                  {e.bedrooms ? ` · ${e.bedrooms} BHK` : ""}
                </p>
                <p className="flex items-center gap-2 font-extrabold">
                  {e.price !== null && e.listing_type ? formatPrice(e.price, e.listing_type) : ""}
                  {e.property_status && <PropertyStatusBadge status={e.property_status} />}
                </p>
              </div>
            </section>
          )}

          <section className="card space-y-4 p-6 text-sm">
            <h2 className="text-[20px] font-extrabold tracking-tight">Next steps</h2>
            {!client && <p className="text-[var(--s-muted)]">Create the lead in the CRM first to assign it and track it.</p>}
            {client && (
              <>
                {canMarkContacted && (
                  <form action={markContacted.bind(null, e.id)}>
                    <button className="btn-primary w-full">I&apos;ve called them: mark contacted</button>
                  </form>
                )}
                <div className="space-y-2">
                  <p className="label">Stage</p>
                  <StatusForm client={client} stages={stages} />
                </div>
                <form action={assignEnquiryLead.bind(null, e.id)} className="space-y-2">
                  <Dropdown
                    name="agent"
                    label="Assign to"
                    variant="field"
                    placeholder="Assign to an agent…"
                    required
                    defaultValue={client.assigned_to ?? ""}
                    options={agents.map((s) => ({ value: s.id, label: `${s.name ?? s.email ?? "Staff"}${s.role === "admin" ? " (admin)" : ""}` }))}
                  />
                  <button className="btn-secondary w-full">Assign</button>
                </form>
                <div className="grid gap-2">
                  <Link href={`/admin/clients/${client.id}#visits`} className="btn-secondary text-center">
                    Book a site visit
                  </Link>
                  <Link href={`/admin/clients/${client.id}`} className="btn-secondary text-center">
                    Send a shortlist
                  </Link>
                  <Link href={`/admin/deals/new?client=${client.id}${e.property_id ? `&property=${e.property_id}` : ""}`} className="btn-secondary text-center">
                    Convert to deal
                  </Link>
                </div>
                {open && (
                  <details className="rounded-2xl border border-[var(--s-border)] p-3">
                    <summary className="cursor-pointer text-sm font-bold text-[var(--s-late)]">Not interested…</summary>
                    <form action={markNotInterested.bind(null, e.id)} className="mt-3 space-y-2">
                      <input name="reason" maxLength={250} placeholder="Why? e.g. bought elsewhere, budget too low" className="input text-sm" />
                      <button className="btn-danger w-full">Close as lost</button>
                    </form>
                  </details>
                )}
              </>
            )}
          </section>

          {others.length > 0 && (
            <section className="card p-6 text-sm">
              <h2 className="mb-3 text-[20px] font-extrabold tracking-tight">Other enquiries from them</h2>
              <ul className="space-y-1">
                {others.map((o) => (
                  <li key={o.id}>
                    <Link href={`/admin/enquiries/${o.id}`} className="flex justify-between gap-2 rounded-xl px-3 py-2 hover:bg-[var(--s-hover)]">
                      <span className="font-mono text-xs font-semibold">{o.reference_no ?? "—"}</span>
                      <span className="text-xs text-[var(--s-muted)]">{formatDateTime(o.created_at)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

function Suggestion({ m }: { m: ScoredListing }) {
  const img = publicImageUrl(m.cover_path);
  return (
    <li className="card flex gap-3 p-3">
      <div className="size-20 shrink-0 overflow-hidden rounded-xl bg-[var(--s-seg)]">
        {/* eslint-disable-next-line @next/next/no-img-element -- already resized and watermarked */}
        {img && <img src={img} alt="" className="size-full object-cover" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={`badge ${TIER_BADGE[m.tier]}`}>{m.score}</span>
          <Link href={`/admin/properties/${m.id}`} className="truncate text-sm font-bold hover:text-[var(--brand)]">
            {m.title}
          </Link>
        </div>
        <p className="text-xs text-[var(--s-muted)]">
          <span className="font-mono">{m.reference_no}</span> · {m.locality} · {formatPrice(m.price, m.listing_type)}
        </p>
        {m.reasons.length > 0 && <p className="mt-1 line-clamp-2 text-xs text-emerald-700">{m.reasons.slice(0, 3).join(" · ")}</p>}
        <a href={`/properties/${m.reference_no}`} target="_blank" rel="noopener" className="mt-1 inline-block text-xs font-bold text-[var(--brand)] hover:underline">
          Public page ↗
        </a>
      </div>
    </li>
  );
}
