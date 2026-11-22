import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePartner } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { MATCH_TIERS } from "@/lib/match-score";
import { leadKind, listingsSharedWith, maskedPhone, partnerLead, stageOf, suggestionsFor } from "@/lib/partner";
import { Empty, SectionHeading } from "@/components/admin/ui";
import { ListingTile, StageBadge, StageSteps, requirementText } from "@/components/partner/ui";

export const metadata: Metadata = { title: "Lead" };

export default async function PartnerLeadPage({ params }: { params: Promise<{ id: string }> }) {
  const partner = await requirePartner();
  const { id } = await params;
  // Only the partner's own lead; anyone else's id is a plain 404.
  const lead = await partnerLead(partner.userId, id);
  if (!lead) notFound();
  const owner = lead.type === "seller" || lead.type === "landlord";
  const [shared, suggested] = await Promise.all([owner ? [] : listingsSharedWith(lead.id), owner ? [] : suggestionsFor(partner.userId, lead.id)]);
  const sharedIds = new Set(shared.map((s) => s.id));
  const more = suggested.filter((s) => !sharedIds.has(s.id));

  return (
    <div className="space-y-6">
      <Link href="/admin/partner/leads" className="text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
        ← My leads
      </Link>

      <header className="card flex flex-wrap items-start justify-between gap-4 p-6">
        <div className="min-w-0">
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight text-[var(--s-text)]">{lead.name}</h1>
          <p className="mt-1 text-sm text-[var(--s-muted)]">
            {leadKind(lead.type)} · {maskedPhone(lead.phone_tail)} · sent {formatDate(lead.created_at)}
          </p>
          <p className="mt-2 text-sm text-[var(--s-text-2)]">{requirementText(lead)}</p>
        </div>
        <StageBadge status={lead.status} />
      </header>

      <section className="card space-y-4 p-6">
        <SectionHeading className="mb-0!">Stage</SectionHeading>
        <StageSteps status={lead.status} />
        {lead.status !== "lost" && <p className="text-sm text-[var(--s-muted)]">{stageOf(lead.status).hint}</p>}
        <p className="text-xs text-[var(--s-muted)]">Last updated {formatDate(lead.updated_at)}. Questions about this lead? Call or WhatsApp our team.</p>
      </section>

      {owner ? (
        <section className="card p-6 text-sm text-[var(--s-text-2)]">
          <SectionHeading>Next steps</SectionHeading>
          <p>We&apos;ll contact the owner, visit and verify the property, and list it once they are ready. The stage above shows how far we have got.</p>
        </section>
      ) : (
        <>
          <section>
            <SectionHeading count={shared.length || undefined}>Properties we have shown them</SectionHeading>
            {shared.length ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {shared.map((l) => (
                  <ListingTile
                    key={l.id}
                    l={l}
                    extra={l.how.map((h) => (
                      <span key={h} className="rounded-md bg-[var(--s-brand-soft)] px-1.5 py-px text-[11px] font-bold text-[var(--brand)]">
                        {h}
                      </span>
                    ))}
                  />
                ))}
              </div>
            ) : (
              <Empty>Nothing shared yet. Listings our team sends them will show here.</Empty>
            )}
          </section>

          {more.length > 0 && (
            <section>
              <SectionHeading count={more.length}>Listings that may suit them</SectionHeading>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {more.map((l) => (
                  <ListingTile
                    key={l.id}
                    l={l}
                    extra={
                      <span className="rounded-md bg-[var(--s-seg)] px-1.5 py-px text-[11px] font-bold text-[var(--s-text-2)]">
                        {MATCH_TIERS.find((t) => t.value === l.tier)?.label ?? "Match"}
                      </span>
                    }
                  />
                ))}
              </div>
              <p className="mt-2 text-xs text-[var(--s-muted)]">Live listings that fit what they asked for. Our team decides what to show them.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
