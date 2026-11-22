import Link from "next/link";
import type { Staff } from "@/lib/auth";
import { clientScope } from "@/lib/crm";
import { db } from "@/lib/db";
import { clientDeskFilter, deskLabel, type Desk } from "@/lib/desks";
import { formatPrice } from "@/lib/format";
import { bestSuggestions, type ScoredListing } from "@/lib/match-score";
import { requirementSummary } from "@/components/crm/ClientBadges";
import { TIER_BADGE } from "@/components/crm/BestSuggestions";
import { Empty } from "@/components/admin/ui";
import type { Client } from "@/lib/types";

// Dashboard card "Best suggestions for new leads" (feature: match): for the newest leads on
// the active desk (desk null = all desks) that this staff member may see, the top-scored live
// listings not yet on their timeline. Only Best and Good tiers, so the card stays short.

/** Leads created in this many days count as new. */
const NEW_LEAD_DAYS = 14;
const MAX_LEADS = 5;
const PER_LEAD = 3;

export async function NewLeadSuggestions({ staff, desk, now }: { staff: Staff; desk: Desk | null; now: number }) {
  const scope = clientScope(staff);
  const deskSql = clientDeskFilter(desk, "c");
  const since = new Date(now - NEW_LEAD_DAYS * 86_400_000).toISOString();
  const leads = await db.all<Client>(
    `SELECT c.* FROM clients c
      WHERE ${scope.sql} AND ${deskSql.sql}
        AND c.status IN ('new', 'contacted') AND c.type NOT IN ('seller', 'landlord') AND c.created_at >= ?
      ORDER BY c.created_at DESC LIMIT 20`,
    [...scope.values, ...deskSql.values, since],
  );

  // Listings already shared, enquired about or visited by these leads are left out.
  const seen = new Set<string>();
  if (leads.length) {
    const rows = await db.all<{ client_id: string; property_id: string }>(
      "SELECT DISTINCT client_id, property_id FROM client_activities WHERE client_id IN (?) AND property_id IS NOT NULL",
      [leads.map((l) => l.id)],
    );
    for (const r of rows) seen.add(`${r.client_id}:${r.property_id}`);
    for (const l of leads) if (l.property_id) seen.add(`${l.id}:${l.property_id}`);
  }

  const scored = await Promise.all(leads.map(async (lead) => ({ lead, picks: await bestSuggestions(lead, { limit: 10, now }) })));
  const rows = scored
    .map(({ lead, picks }) => ({ lead, picks: picks.filter((p) => p.tier !== "worth_a_look" && !seen.has(`${lead.id}:${p.id}`)).slice(0, PER_LEAD) }))
    .filter((r) => r.picks.length)
    .slice(0, MAX_LEADS);

  return (
    <section className="card p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-extrabold tracking-tight">Best suggestions for new leads</h2>
        <p className="text-xs text-[var(--s-muted)]">
          Top listings for {staff.role === "admin" ? "leads" : "your leads"} from the last {NEW_LEAD_DAYS} days{desk ? ` · ${deskLabel(desk)}` : ""}
        </p>
      </div>
      {rows.length ? (
        <ul className="divide-y divide-[var(--s-border)]">
          {rows.map(({ lead, picks }) => (
            <li key={lead.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
              <p className="truncate text-sm">
                <Link href={`/admin/clients/${lead.id}`} className="font-bold hover:text-[var(--brand)]">
                  {lead.name}
                </Link>
                <span className="text-[var(--s-muted)]"> · {requirementSummary(lead)}</span>
              </p>
              <ul className="flex flex-col gap-1.5">
                {picks.map((p) => (
                  <Pick key={p.id} p={p} />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>
          {leads.length
            ? "No strong matches for new leads right now. Fill in their requirements to get suggestions."
            : `No new leads in the last ${NEW_LEAD_DAYS} days${desk ? " on this desk" : ""}.`}
        </Empty>
      )}
    </section>
  );
}

function Pick({ p }: { p: ScoredListing }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-[var(--s-bg)] px-3 py-2">
      <span className={`badge shrink-0 tabular-nums ${TIER_BADGE[p.tier]}`} title="Match score out of 100">
        {p.score}
      </span>
      <div className="min-w-0 flex-1 basis-48 text-xs">
        <Link href={`/properties/${p.reference_no}`} target="_blank" className="block truncate font-bold text-[var(--brand)] hover:underline">
          {p.title}
        </Link>
        <p className="truncate text-[var(--s-muted)]">
          {formatPrice(p.price, p.listing_type)} · {p.locality}
          {p.reasons.length ? ` · ${p.reasons.slice(0, 3).join(", ")}` : ""}
        </p>
      </div>
    </li>
  );
}
