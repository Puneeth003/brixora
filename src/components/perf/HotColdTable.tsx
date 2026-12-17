import Link from "next/link";
import { HOT_MIN_VIEWS, type HotColdRow } from "@/lib/listing-stats";
import { formatNumber, formatPrice } from "@/lib/format";

// Shared list of hot or cold listings (feature owner_perf): admin card and insights page.

/** Leads per 100 views, once there are enough views for it to mean something. */
export function perHundred(r: HotColdRow) {
  return r.views30 >= HOT_MIN_VIEWS ? ((r.enquiries30 / r.views30) * 100).toFixed(1) : "–";
}

/** Compact rows for the dashboard card. */
export function HotColdList({ rows, kind, daysLive }: { rows: HotColdRow[]; kind: "hot" | "cold"; daysLive: (r: HotColdRow) => number | null }) {
  return (
    <ul className="divide-y divide-[var(--s-border)]">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
          <div className="min-w-0">
            <Link href={`/admin/properties/${r.id}`} className="block truncate text-sm font-bold hover:text-[var(--brand)]">
              {r.title}
            </Link>
            <p className="truncate text-xs text-[var(--s-muted)]">
              {r.reference_no} · {formatPrice(r.price, r.listing_type)} · {r.locality}
            </p>
          </div>
          <p className="shrink-0 text-right text-xs text-[var(--s-muted)] tabular-nums">
            {kind === "hot" ? (
              <>
                <span className="block text-sm font-bold text-[var(--s-text)]">
                  {r.enquiries30} lead{r.enquiries30 === 1 ? "" : "s"}
                </span>
                {formatNumber(r.views30)} views{perHundred(r) !== "–" ? ` · ${perHundred(r)} / 100` : ""}
              </>
            ) : (
              <>
                <span className="block text-sm font-bold text-[var(--s-text)]">{daysLive(r) ?? "–"} days live</span>
                {formatNumber(r.views30)} views in 30 days
              </>
            )}
          </p>
        </li>
      ))}
    </ul>
  );
}
