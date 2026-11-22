import Link from "next/link";
import { connection } from "next/server";
import type { Desk } from "@/lib/desks";
import { COLD_AFTER_DAYS, coldListings, daysLiveOf, hotListings } from "@/lib/listing-stats";
import { nowMs } from "@/lib/time";
import { HotColdList } from "./HotColdTable";

// Dashboard card "Hot & cold listings" (feature owner_perf): most enquiries per view, and
// listings live over 21 days with no enquiries, on the active desk. Links to
// /admin/insights/listings. Admin dashboard only (the dashboard renders it for admins).

const SHOW = 3;

export async function HotColdCard({ desk }: { desk: Desk | null }) {
  await connection();
  const now = nowMs();
  let hot, cold;
  try {
    [hot, cold] = await Promise.all([hotListings(desk, now, SHOW), coldListings(desk, now, SHOW)]);
  } catch (error) {
    console.error("[perf] hot & cold card", error);
    return null;
  }
  const daysLive = (r: { live_since: string | null }) => daysLiveOf(r.live_since, now);

  return (
    <section className="card p-6">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-extrabold tracking-tight">Hot &amp; cold listings</h2>
        <Link href="/admin/insights/listings" className="text-sm font-bold text-[var(--accent)] hover:underline">
          View all
        </Link>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-bold">
            Hot
            <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold tabular-nums">{hot.total}</span>
            <span className="font-normal text-[var(--s-muted)]">most enquiries per view, 30 days</span>
          </h3>
          {hot.rows.length ? (
            <HotColdList rows={hot.rows} kind="hot" daysLive={daysLive} />
          ) : (
            <p className="rounded-2xl bg-[var(--s-seg)] px-3 py-2.5 text-xs text-[var(--s-muted)]">No listing has enough views and enquiries this month yet.</p>
          )}
        </div>
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-bold">
            Cold
            <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold tabular-nums">{cold.total}</span>
            <span className="font-normal text-[var(--s-muted)]">live {COLD_AFTER_DAYS}+ days, no enquiries</span>
          </h3>
          {cold.rows.length ? (
            <HotColdList rows={cold.rows} kind="cold" daysLive={daysLive} />
          ) : (
            <p className="rounded-2xl bg-[var(--s-seg)] px-3 py-2.5 text-xs text-[var(--s-muted)]">Every listing live {COLD_AFTER_DAYS} days or more has had an enquiry.</p>
          )}
        </div>
      </div>
    </section>
  );
}
