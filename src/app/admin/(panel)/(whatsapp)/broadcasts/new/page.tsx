import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { MAX_RECIPIENTS } from "@/lib/broadcast";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { db } from "@/lib/db";
import { PROPERTY_TYPES } from "@/lib/constants";
import { formatPrice } from "@/lib/format";
import { allSources } from "@/lib/lead-sources";
import { stagesForView } from "@/lib/lead-stages";
import { metaTemplates, whatsappConnection } from "@/lib/whatsapp";
import { PageHeader } from "@/components/admin/ui";
import { NewBroadcast } from "./NewBroadcast";

export const metadata: Metadata = { title: "New broadcast" };

export default async function NewBroadcastPage({ searchParams }: PageProps<"/admin/broadcasts/new">) {
  await requireAdmin();
  const draftParam = (await searchParams).draft;
  const draftId = typeof draftParam === "string" && /^[0-9a-f-]{36}$/i.test(draftParam) ? draftParam : null;
  const draftRow = draftId ? await db.one<{ id: string; data: string }>("SELECT id, data FROM broadcast_drafts WHERE id = ?", [draftId]) : null;
  let draft: { id: string; data: unknown } | null = null;
  try {
    draft = draftRow ? { id: draftRow.id, data: JSON.parse(draftRow.data) } : null;
  } catch {
    draft = null;
  }
  // Stages (every desk's, merged by key) and sources come from Settings, custom ones included.
  const [conn, meta, stages, sources, agents, tags, listings, clientLocalities] = await Promise.all([
    whatsappConnection(),
    metaTemplates(),
    stagesForView(null),
    allSources(),
    // For the CRM leads filters: who works leads, tags, and the listings people enquired about.
    db.all<{ id: string; name: string | null }>(
      "SELECT id, name FROM users WHERE role IN ('admin', 'agent') AND is_active = 1 AND (agent_type IS NULL OR agent_type = 'agent') ORDER BY name",
    ),
    db.all<{ id: number; label: string }>("SELECT id, label FROM lead_tags WHERE is_active = 1 ORDER BY position, label"),
    // Leads per listing (its own lead, or an enquiry about it). No FROM (SELECT …) here: MariaDB,
    // the live database, can't see p.id inside a derived table.
    db.all<{ id: string; reference_no: string; title: string; locality: string; listing_type: "sale" | "rent"; price: number; status: string; leads: number }>(
      `SELECT p.id, p.reference_no, p.title, p.locality, p.listing_type, p.price, p.status,
              (SELECT COUNT(*) FROM clients c WHERE c.deleted_at IS NULL
                  AND (c.property_id = p.id OR EXISTS (SELECT 1 FROM enquiries e WHERE e.client_id = c.id AND e.property_id = p.id))) AS leads
         FROM properties p WHERE p.status <> 'draft' ORDER BY leads DESC, p.created_at DESC LIMIT 500`,
    ),
    db.all<{ localities: string }>("SELECT localities FROM clients WHERE deleted_at IS NULL AND localities IS NOT NULL AND localities <> ''"),
  ]);
  // Localities people want or enquired in, most common first.
  const localityCount = new Map<string, number>();
  const bump = (l: string) => {
    const k = l.trim();
    if (k.length > 1) localityCount.set(k, (localityCount.get(k) ?? 0) + 1);
  };
  for (const r of clientLocalities) r.localities.split(/[,;/]/).forEach(bump);
  for (const l of listings) if (l.leads) bump(l.locality);
  const localities = [...localityCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40).map(([l]) => l);

  // Broadcasts can only use approved templates; login codes (AUTHENTICATION) can't be
  // broadcast, and a LOCATION header needs coordinates the wizard doesn't collect.
  const templates = (meta ?? [])
    .filter((t) => t.status === "APPROVED" && t.category !== "AUTHENTICATION" && t.headerFormat !== "LOCATION")
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name) || a.language.localeCompare(b.language));

  const problem = !conn
    ? "WhatsApp isn't connected, so broadcasts can't be sent."
    : !meta
      ? "Your templates couldn't be loaded from Meta. Check that the WhatsApp Business Account ID is set and the token is still valid."
      : !templates.length
        ? "There are no approved marketing or utility templates in Meta yet. Create one in WhatsApp Manager and wait for Meta to approve it."
        : null;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow={
          <Link href="/admin/broadcasts" className="hover:text-[var(--s-text)]">
            ← Broadcasts
          </Link>
        }
        title="New broadcast"
        description="Send one approved WhatsApp template to many people, personalised for each of them."
      />
      {problem && (
        <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[color-mix(in_srgb,var(--s-late)_25%,transparent)] bg-[color-mix(in_srgb,var(--s-late)_6%,#fff)] p-5">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-[var(--s-late)]">Broadcasts are unavailable</p>
            <p className="mt-0.5 text-sm text-[var(--s-text-2)]">{problem}</p>
          </div>
          <Link href="/admin/settings?section=whatsapp" className="btn-secondary px-4 py-2 text-sm">
            Open WhatsApp settings
          </Link>
        </div>
      )}
      {draftId && !draft && (
        <p role="status" className="mb-6 rounded-2xl bg-[var(--s-brand-soft)] px-4 py-3 text-sm text-[var(--s-text-2)]">
          That draft was deleted or already sent. You&apos;re starting a new broadcast.
        </p>
      )}
      <NewBroadcast
        draft={draft}
        templates={templates}
        disabled={Boolean(problem)}
        maxRecipients={MAX_RECIPIENTS}
        clientTypes={CLIENT_TYPES.map(({ value, label }) => ({ value, label }))}
        clientStatuses={stages.map(({ key, label }) => ({ value: key, label }))}
        clientSources={sources.map(({ key, label }) => ({ value: key, label }))}
        agents={agents.map((a) => ({ value: a.id, label: a.name || "Unnamed" }))}
        tags={tags.map((t) => ({ value: String(t.id), label: t.label }))}
        localities={localities}
        propertyTypes={PROPERTY_TYPES.map(({ value, label }) => ({ value, label }))}
        listings={listings.map((l) => ({
          value: l.id,
          label: `${l.reference_no} · ${l.title}`,
          hint: `${l.locality} · ${formatPrice(l.price, l.listing_type)}${l.leads ? ` · ${l.leads} lead${l.leads === 1 ? "" : "s"}` : ""}${l.status === "approved" ? "" : ` · ${l.status.replace("_", " ")}`}`,
          live: l.status === "approved",
          leads: Number(l.leads),
        }))}
      />
    </div>
  );
}
