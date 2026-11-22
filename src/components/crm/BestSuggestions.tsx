import Image from "next/image";
import Link from "next/link";
import type { Staff } from "@/lib/auth";
import { formatPrice } from "@/lib/format";
import { isLooking, isNewListing } from "@/lib/match";
import { bestSuggestions, requirementsFor, MATCH_TIERS, type MatchTier, type ScoredListing } from "@/lib/match-score";
import { publicImageUrl } from "@/lib/site";
import { ShareListingActions } from "@/components/crm/MatchActions";
import { ShortlistCheckbox } from "@/components/crm/shortlist/selection";
import type { Client } from "@/lib/types";

// "Best suggestions" on the client page (feature: match): live listings scored 0–100 against
// the client's requirements (match-score.ts), grouped into tiers with the reasons behind each
// score. Each card can be ticked into the shortlist or shared on WhatsApp.

const TIER_HINT: Record<MatchTier, string> = {
  best: "Fit almost everything the client asked for",
  good: "Fit most of it; worth sending",
  worth_a_look: "A stretch on one or two points",
};

/** Score badge colours by tier. */
export const TIER_BADGE: Record<MatchTier, string> = {
  best: "bg-emerald-100 text-emerald-800",
  good: "bg-[var(--s-brand-soft)] text-[var(--brand)]",
  worth_a_look: "bg-[var(--s-seg)] text-[var(--s-text-2)]",
};

export async function BestSuggestions({ client: c, staff, onTimeline, now }: { client: Client; staff: Staff; onTimeline: string[]; now: number }) {
  void staff; // the page has already checked this staff member may see the client
  if (!isLooking(c)) return null;
  const [suggestions, { basis }] = await Promise.all([bestSuggestions(c, { limit: 15, now }), requirementsFor(c)]);
  const shared = new Set(onTimeline);

  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
        Best suggestions
        {suggestions.length > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold tabular-nums">{suggestions.length}</span>}
      </h2>
      {basis && (
        <p className="text-xs text-[var(--s-muted)]">
          No requirements saved yet, so these are similar to <span className="font-mono font-semibold">{basis.reference_no}</span>, the property they
          enquired about. Add their budget and areas under Edit details for sharper picks.
        </p>
      )}

      {suggestions.length ? (
        MATCH_TIERS.map((t) => {
          const rows = suggestions.filter((s) => s.tier === t.value);
          if (!rows.length) return null;
          return (
            <div key={t.value} className="space-y-2">
              <p className="px-1 text-xs">
                <span className="font-extrabold tracking-wide text-[var(--s-text-2)] uppercase">{t.label}</span>
                <span className="text-[var(--s-muted)]"> · {TIER_HINT[t.value]}</span>
              </p>
              <ul className="flex flex-col gap-2.5">
                {rows.map((m) => (
                  <SuggestionCard key={m.id} m={m} client={c} shared={shared.has(m.id)} now={now} />
                ))}
              </ul>
            </div>
          );
        })
      ) : (
        <p className="rounded-[20px] bg-white p-4 text-sm text-[var(--s-muted)] shadow-[var(--s-shadow)]">
          No live listing fits yet. Add a budget, property type, bedrooms or preferred areas in Edit details, and suggestions appear here as listings go live.
        </p>
      )}

      {suggestions.length > 0 && (
        <p className="px-1 text-xs text-[var(--s-muted)]">
          Scored on the requirements in Edit details. Tick listings to build a shortlist, or share one on WhatsApp and mark it as shared to log it.
        </p>
      )}
    </section>
  );
}

function SuggestionCard({ m, client, shared, now }: { m: ScoredListing; client: Client; shared: boolean; now: number }) {
  const img = publicImageUrl(m.cover_path);
  return (
    <li className="rounded-[20px] bg-white p-2.5 shadow-[var(--s-shadow)] transition hover:shadow-[var(--s-shadow-lg)]">
      <Link href={`/properties/${m.reference_no}`} target="_blank" className="flex items-center gap-3 pr-1.5">
        <div className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl bg-[var(--s-seg)]">
          {img && <Image src={img} alt="" fill sizes="80px" className="object-cover" />}
        </div>
        <div className="min-w-0 flex-1 text-sm">
          <p className="flex items-center gap-1.5 font-bold">
            <span className="truncate">{m.title}</span>
            {isNewListing(m.approved_at, now) && <span className="badge shrink-0 bg-[var(--s-brand-soft)] text-[var(--brand)]">New</span>}
          </p>
          <p className="truncate text-[var(--s-muted)]">
            {formatPrice(m.price, m.listing_type)} · {m.locality}
            {m.bedrooms ? ` · ${m.bedrooms} BHK` : ""}
          </p>
        </div>
        <span className={`badge shrink-0 tabular-nums ${TIER_BADGE[m.tier]}`} title="Match score out of 100">
          {m.score}
        </span>
      </Link>

      {(m.reasons.length > 0 || (m.cautions?.length ?? 0) > 0) && (
        <ul className="mt-2 flex flex-wrap gap-1.5 px-1" aria-label="Why it matches">
          {m.reasons.map((r) => (
            <li key={r} className="rounded-full bg-[var(--s-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--s-text-2)]">
              {r}
            </li>
          ))}
          {m.cautions?.map((r) => (
            <li key={r} className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              {r}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--s-border)] px-1 pt-2.5">
        <ShortlistCheckbox propertyId={m.id} />
        {shared ? <p className="text-xs font-semibold text-[var(--s-muted)]">Already on this client&apos;s timeline</p> : <ShareListingActions client={client} listing={m} />}
      </div>
    </li>
  );
}
