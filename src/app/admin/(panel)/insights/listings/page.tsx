import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { activeDesk } from "@/lib/desks-server";
import { COLD_AFTER_DAYS, HOT_MIN_VIEWS, WINDOW_DAYS, coldListings, daysLiveOf, hotListings } from "@/lib/listing-stats";
import { formatDate, formatNumber, formatPrice } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { Empty, PageHeader, Pagination, Table, Tabs, pageFrom } from "@/components/admin/ui";
import { perHundred } from "@/components/perf/HotColdTable";

// Hot & cold listings (feature owner_perf): live listings with the most leads (enquiries
// plus linked leads) in the last 30 days, and those live for weeks with no lead at all. Admin only,
// filtered by the desk switcher.

export const metadata: Metadata = { title: "Hot & cold listings" };

const PER_PAGE = 50;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function Page({ searchParams }: Props) {
  const admin = await requireAdmin();
  await connection();
  const desk = await activeDesk(admin);
  const sp = await searchParams;
  const tab = sp.tab === "cold" ? "cold" : "hot";
  const page = pageFrom(sp.page);
  const now = nowMs();
  const offset = (page - 1) * PER_PAGE;

  const [hot, cold] = await Promise.all([
    hotListings(desk, now, tab === "hot" ? PER_PAGE : 0, tab === "hot" ? offset : 0),
    coldListings(desk, now, tab === "cold" ? PER_PAGE : 0, tab === "cold" ? offset : 0),
  ]);
  const list = tab === "hot" ? hot : cold;
  const href = (pg: number) => `/admin/insights/listings?${new URLSearchParams({ ...(tab === "cold" ? { tab } : {}), ...(pg > 1 ? { page: String(pg) } : {}) })}`;

  return (
    <>
      <PageHeader
        title="Hot & cold listings"
        description={
          tab === "hot"
            ? `Live listings with leads in the last ${WINDOW_DAYS} days, most first. Leads are website enquiries plus leads in Leads linked to the listing. Per 100 views shows from ${HOT_MIN_VIEWS} views.`
            : `Listings live for more than ${COLD_AFTER_DAYS} days that have not had a single lead, longest first.`
        }
      />
      <Tabs
        active={tab}
        tabs={[
          { key: "hot", label: "Hot", href: "/admin/insights/listings", count: hot.total },
          { key: "cold", label: "Cold", href: "/admin/insights/listings?tab=cold", count: cold.total },
        ]}
      />
      {list.rows.length === 0 ? (
        <Empty>
          {tab === "hot"
            ? `No listing has had a lead in the last ${WINDOW_DAYS} days.`
            : `Nothing here: every listing live for ${COLD_AFTER_DAYS} days or more has had at least one lead.`}
        </Empty>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Listing</th>
              <th>Price</th>
              <th className="text-right">Views ({WINDOW_DAYS} days)</th>
              <th className="text-right">Leads ({WINDOW_DAYS} days)</th>
              {tab === "hot" ? <th className="text-right">Per 100 views</th> : <th>Live since</th>}
              <th className="text-right">Days live</th>
            </tr>
          </thead>
          <tbody>
            {list.rows.map((r) => (
              <tr key={r.id}>
                <td className="max-w-72">
                  <Link href={`/admin/properties/${r.id}`} className="block truncate font-bold hover:text-[var(--brand)]">
                    {r.title}
                  </Link>
                  <span className="block truncate text-xs text-[var(--s-muted)]">
                    {r.reference_no} · {r.locality}
                  </span>
                </td>
                <td className="whitespace-nowrap">{formatPrice(r.price, r.listing_type)}</td>
                <td className="text-right tabular-nums">{formatNumber(r.views30)}</td>
                <td className="text-right tabular-nums">{formatNumber(r.enquiries30)}</td>
                {tab === "hot" ? (
                  <td className="text-right font-bold tabular-nums">{perHundred(r)}</td>
                ) : (
                  <td className="whitespace-nowrap">{formatDate(r.live_since)}</td>
                )}
                <td className="text-right tabular-nums">{daysLiveOf(r.live_since, now) ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <Pagination page={page} perPage={PER_PAGE} total={list.total} href={href} />
    </>
  );
}
