import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { dealTotalsByStatus, DEAL_STATUSES, isDealStatus, listDeals, shareOf } from "@/lib/deals";
import { activeDesk } from "@/lib/desks-server";
import { DESKS, deskLabel, isDesk, type Desk } from "@/lib/desks";
import { formatDate, formatNumber, formatPrice } from "@/lib/format";
import { Empty, PageHeader, Pagination, pageFrom, StatCard, Table, Tabs } from "@/components/admin/ui";
import { Dropdown } from "@/components/Dropdown";
import { FeeStatusBadge } from "@/components/deals/DealBadges";
import type { DealStatus } from "@/lib/types";

export const metadata: Metadata = { title: "Deals" };

const PER_PAGE = 25;
const rs = (n: number) => `₹${formatNumber(n)}`;

export default async function DealsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireAdmin();
  await connection();
  const sp = await searchParams;
  const tab: DealStatus = isDealStatus(sp.tab) ? sp.tab : "in_progress";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const page = pageFrom(sp.page);
  // ?desk= narrows this list; otherwise the desk switcher's choice applies ("all" = every desk).
  const desk: Desk | null = sp.desk === "all" ? null : isDesk(sp.desk) ? sp.desk : await activeDesk(staff);

  const [{ rows, total }, totals] = await Promise.all([listDeals({ desk, status: tab, q, page, perPage: PER_PAGE }), dealTotalsByStatus(desk, q)]);
  const t = totals[tab];

  const qs = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...(q ? { q } : {}), ...(typeof sp.desk === "string" ? { desk: desk ?? "all" } : {}), tab, ...extra });
    if (p.get("page") === "1") p.delete("page");
    return `/admin/deals?${p}`;
  };

  return (
    <>
      <PageHeader
        title="Deals"
        description={`Deals in progress and closed, with the brokerage fee and commission. ${deskLabel(desk)}.`}
        actions={
          <Link href="/admin/deals/new" className="btn-primary">
            + New deal
          </Link>
        }
      />

      <form className="card mb-5 flex flex-wrap items-center gap-2.5 p-3 sm:p-4">
        <input type="hidden" name="tab" value={tab} />
        <input name="q" defaultValue={q} placeholder="Search deal, client or listing reference" className="input min-w-0 flex-1 sm:max-w-sm" />
        <Dropdown
          name="desk"
          label="Desk"
          variant="field"
          defaultValue={desk ?? "all"}
          submitOnChange
          options={[{ value: "all", label: "All desks" }, ...DESKS.map((d) => ({ value: d.value, label: d.label }))]}
          className="w-auto min-w-40"
        />
        <button className="btn-primary ml-auto px-5">Search</button>
      </form>

      <div className="s-stats mb-5">
        <StatCard label={tab === "closed" ? "Deals closed" : tab === "cancelled" ? "Deals cancelled" : "Deals in progress"} value={t.n} />
        <StatCard label="Brokerage fee" value={rs(t.fee)} />
        <StatCard label="Fee received" value={rs(t.received)} tone={tab !== "cancelled" && t.fee > t.received ? "warn" : "default"} />
        <StatCard label="Partner commission owed" value={rs(t.partner_owed)} />
      </div>

      <Tabs active={tab} tabs={DEAL_STATUSES.map((s) => ({ key: s.value, label: s.label, count: totals[s.value].n, href: qs({ tab: s.value, page: "1" }) }))} />

      {rows.length ? (
        <>
          <Table>
            <thead>
              <tr>
                <th>Deal</th>
                <th>Desk</th>
                <th>Value</th>
                <th>Fee</th>
                <th>Agent</th>
                <th>Partner</th>
                <th>{tab === "closed" ? "Closed" : "Updated"}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const partner = d.partner_id ? shareOf(d.fee_amount, d.partner_share_pct) : 0;
                return (
                  <tr key={d.id}>
                    <td className="min-w-56">
                      <Link href={`/admin/deals/${d.id}`} className="font-bold text-[var(--s-text)] hover:text-[var(--brand)]">
                        {d.title}
                      </Link>
                      <span className="block text-xs text-[var(--s-muted)]">{[d.client_name, d.reference_no].filter(Boolean).join(" · ") || "No client or listing linked"}</span>
                    </td>
                    <td className="whitespace-nowrap text-[var(--s-text-2)]">{deskLabel(d.desk)}</td>
                    <td className="whitespace-nowrap tabular-nums">{formatPrice(d.deal_value, d.deal_type)}</td>
                    <td className="whitespace-nowrap">
                      <div className="font-bold tabular-nums">{rs(d.fee_amount)}</div>
                      {d.status !== "cancelled" && (
                        <div className="mt-1 flex items-center gap-1.5">
                          <FeeStatusBadge status={d.fee_status} />
                          {d.fee_status === "partly_paid" && <span className="text-xs text-[var(--s-muted)] tabular-nums">{rs(d.fee_received)}</span>}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-[var(--s-text-2)]">{d.agent_name ?? <span className="text-[var(--s-muted)]">—</span>}</td>
                    <td className="whitespace-nowrap text-[var(--s-text-2)]">
                      {d.partner_id ? (
                        <>
                          {d.partner_name}
                          <span className="block text-xs text-[var(--s-muted)] tabular-nums">
                            {rs(partner)} · {d.partner_paid ? "paid" : "owed"}
                          </span>
                        </>
                      ) : (
                        <span className="text-[var(--s-muted)]">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-[var(--s-muted)]">{formatDate(tab === "closed" ? d.closed_at : d.updated_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <Pagination page={page} perPage={PER_PAGE} total={total} href={(n) => qs({ page: String(n) })} />
        </>
      ) : (
        <Empty>
          {q
            ? "No deals match that search."
            : tab === "in_progress"
              ? "No deals in progress. Start one from a client's page with Convert to deal, or with New deal."
              : tab === "closed"
                ? "No closed deals yet."
                : "No cancelled deals."}
        </Empty>
      )}
    </>
  );
}
