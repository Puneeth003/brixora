import type { Metadata } from "next";
import { isCommissionPending } from "@/lib/deal-constants";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { dealTotalsByStatus, DEAL_STATUSES, isDealStatus, listDeals, moneySummary, partnerEarnings, shareOf, staffEarnings, staffNamesFor } from "@/lib/deals";
import { parsePeriod } from "@/lib/deal-period";
import { activeDesk } from "@/lib/desks-server";
import { deskLabel, isDesk, type Desk } from "@/lib/desks";
import { formatDate, formatNumber, formatPrice } from "@/lib/format";
import { Empty, Pagination, pageFrom, Table, Tabs } from "@/components/admin/ui";
import { FeeStatusBadge } from "@/components/deals/DealBadges";
import { PeriodPicker } from "@/components/deals/PeriodPicker";
import { nowMs } from "@/lib/time";
import type { DealStatus } from "@/lib/types";

export const metadata: Metadata = { title: "Deals" };

const PER_PAGE = 25;
const rs = (n: number) => `₹${formatNumber(n)}`;
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

// Deals: the money view. Top: what deals closed in the period brought in and how the fee
// was shared (staff, partners, us), and what is still owed now. Then who earned what (staff
// and partners) and the deals themselves. Follows the Sale / Rent / All switch.
export default async function DealsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireAdmin();
  await connection();
  const sp = await searchParams;
  const tab: DealStatus = isDealStatus(sp.tab) ? sp.tab : "in_progress";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const page = pageFrom(sp.page);
  const period = parsePeriod(sp, nowMs());
  // The Sale / Rent / All switch; an old ?desk= link still works.
  const desk: Desk | null = sp.desk === "all" ? null : isDesk(sp.desk) ? sp.desk : await activeDesk(staff);

  const [{ rows, total }, totals, money, team, partners] = await Promise.all([
    listDeals({ desk, status: tab, q, page, perPage: PER_PAGE }),
    dealTotalsByStatus(desk, q),
    moneySummary(desk, period),
    staffEarnings(desk, period),
    partnerEarnings(desk, period),
  ]);
  const names = await staffNamesFor(rows.map((d) => d.id));

  const keep = (extra: Record<string, string>) => {
    const p = new URLSearchParams({
      ...(q ? { q } : {}),
      ...(period.key !== "month" ? { period: period.key } : {}),
      ...(period.key === "custom" && period.fromDay ? { from: period.fromDay } : {}),
      ...(period.key === "custom" && period.toDay ? { to: period.toDay } : {}),
      tab,
      ...extra,
    });
    if (p.get("page") === "1") p.delete("page");
    return `/admin/deals?${p}`;
  };
  const today = new Date(nowMs() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const split = [
    { label: "Staff", value: money.staff, color: "#2563eb" },
    { label: "Partners", value: money.partner, color: "#d97706" },
    { label: "We keep", value: money.ours, color: "var(--brand)" },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-tight font-extrabold tracking-tight text-[var(--s-text)]">Deals</h1>
          <p className="mt-1 text-sm text-[var(--s-muted)]">
            Revenue, who earned what, and what is still owed · {desk ? deskLabel(desk) : "All desks"} · {period.label}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodPicker value={period.key} from={period.fromDay} to={period.toDay} today={today} />
          <Link href="/admin/deals/new" className="btn-primary">
            + New deal
          </Link>
        </div>
      </header>

      {/* Revenue in the period and how the fee was shared. */}
      <section className="grid gap-4 xl:grid-cols-[1.25fr_1fr]">
        <div className="card p-6">
          <p className="text-xs font-extrabold uppercase tracking-[0.08em] text-[var(--s-muted)]">Brokerage earned · {period.label}</p>
          <p className="mt-2 text-[34px] leading-none font-extrabold tracking-tight tabular-nums text-[var(--s-text)]">{rs(money.fee)}</p>
          <p className="mt-2 text-sm text-[var(--s-muted)]">
            {money.closed} deal{money.closed === 1 ? "" : "s"} closed worth {formatPrice(money.value)} · {rs(money.received)} received ({pct(money.received, money.fee)}%)
          </p>
          <div className="mt-5 flex h-3 overflow-hidden rounded-full bg-[var(--s-seg)]" aria-hidden>
            {money.fee > 0 && split.map((x) => <div key={x.label} style={{ width: `${pct(x.value, money.fee)}%`, background: x.color }} />)}
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-3">
            {split.map((x) => (
              <div key={x.label}>
                <dt className="flex items-center gap-1.5 text-xs font-bold text-[var(--s-muted)]">
                  <span className="h-2 w-2 rounded-full" style={{ background: x.color }} />
                  {x.label}
                </dt>
                <dd className="mt-1 text-lg font-extrabold tabular-nums text-[var(--s-text)]">{rs(x.value)}</dd>
                <dd className="text-xs text-[var(--s-muted)]">{pct(x.value, money.fee)}% of the fee</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Tile label="Our revenue" value={rs(money.ours)} hint="Fee after staff and partner shares" strong />
          <Tile label="Deals in progress" value={String(money.open)} hint={`${rs(money.openFee)} fee expected`} />
          <Tile label="Staff who closed deals" value={String(money.staffWhoClosed)} hint={`${rs(money.staff)} earned`} />
          <Tile label="Partners who closed deals" value={String(money.partnersWhoClosed)} hint={`${rs(money.partner)} earned`} />
        </div>
      </section>

      {/* Owed right now, whenever the deal closed. */}
      <section className="grid gap-4 sm:grid-cols-3">
        <Tile label="Fee still to collect" value={rs(money.feeToCollect)} hint="From clients, on closed deals" warn={money.feeToCollect > 0} />
        <Tile label="Staff payouts owed" value={rs(money.staffOwed)} hint="Closed deals not marked paid" warn={money.staffOwed > 0} />
        <Tile label="Partner payouts owed" value={rs(money.partnerOwed)} hint="Closed deals not marked paid" warn={money.partnerOwed > 0} />
      </section>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-5 pb-3">
          <h2 className="text-lg font-extrabold tracking-tight">Staff earnings</h2>
          <p className="text-xs font-bold text-[var(--s-muted)]">Deals closed · {period.label}</p>
        </div>
        {team.length ? (
          <Table>
            <thead>
              <tr>
                <th>Staff</th>
                <th className="text-right">Deals closed</th>
                <th className="text-right">Fee brought in</th>
                <th className="text-right">Earned</th>
                <th className="text-right">Paid</th>
                <th className="text-right">Owed</th>
              </tr>
            </thead>
            <tbody>
              {team.map((m) => (
                <tr key={m.id}>
                  <td className="font-bold text-[var(--s-text)]">{m.name}</td>
                  <td className="text-right tabular-nums">{m.deals}</td>
                  <td className="text-right whitespace-nowrap tabular-nums">{rs(m.fee)}</td>
                  <td className="text-right font-bold whitespace-nowrap tabular-nums">{rs(m.earned)}</td>
                  <td className="text-right whitespace-nowrap tabular-nums text-[var(--s-text-2)]">{rs(m.paid)}</td>
                  <td className={`text-right font-bold whitespace-nowrap tabular-nums ${m.owed > 0 ? "text-amber-700" : "text-[var(--s-muted)]"}`}>{rs(m.owed)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <p className="px-6 pb-6 text-sm text-[var(--s-muted)]">No staff closed a deal in this period.</p>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-5 pb-3">
          <h2 className="text-lg font-extrabold tracking-tight">Partner earnings</h2>
          <Link href="/admin/partners" className="text-xs font-bold text-[var(--brand)] hover:underline">
            All partners →
          </Link>
        </div>
        {partners.length ? (
          <Table>
            <thead>
              <tr>
                <th>Partner</th>
                <th className="text-right">Leads referred</th>
                <th className="text-right">Won</th>
                <th className="text-right">Properties given</th>
                <th className="text-right">Deals closed</th>
                <th className="text-right">Earned</th>
                <th className="text-right">Paid</th>
                <th className="text-right">Owed</th>
              </tr>
            </thead>
            <tbody>
              {partners.map((p) => (
                <tr key={p.id} className="relative">
                  <td>
                    <Link href={`/admin/partners/${p.id}`} className="font-bold text-[var(--s-text)] after:absolute after:inset-0 hover:text-[var(--brand)]">
                      {p.name}
                    </Link>
                    {p.company && <span className="block text-xs text-[var(--s-muted)]">{p.company}</span>}
                  </td>
                  <td className="text-right tabular-nums">{p.leads}</td>
                  <td className="text-right tabular-nums">{p.won}</td>
                  <td className="text-right tabular-nums">{p.properties}</td>
                  <td className="text-right tabular-nums">{p.deals}</td>
                  <td className="text-right font-bold whitespace-nowrap tabular-nums">{rs(p.earned)}</td>
                  <td className="text-right whitespace-nowrap tabular-nums text-[var(--s-text-2)]">{rs(p.paid)}</td>
                  <td className={`text-right font-bold whitespace-nowrap tabular-nums ${p.owed > 0 ? "text-amber-700" : "text-[var(--s-muted)]"}`}>{rs(p.owed)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <p className="px-6 pb-6 text-sm text-[var(--s-muted)]">No partner leads, properties or deals in this period.</p>
        )}
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold tracking-tight">All deals</h2>
          <form className="flex gap-2">
            <input type="hidden" name="tab" value={tab} />
            {period.key !== "month" && <input type="hidden" name="period" value={period.key} />}
            {period.key === "custom" && period.fromDay && <input type="hidden" name="from" value={period.fromDay} />}
            {period.key === "custom" && period.toDay && <input type="hidden" name="to" value={period.toDay} />}
            <input name="q" defaultValue={q} placeholder="Search deal, client or listing" className="input w-full sm:w-72" />
            <button className="btn-secondary px-4">Search</button>
          </form>
        </div>
        <Tabs active={tab} tabs={DEAL_STATUSES.map((s) => ({ key: s.value, label: s.label, count: totals[s.value].n, href: keep({ tab: s.value, page: "1" }) }))} />

        {rows.length ? (
          <>
            <Table>
              <thead>
                <tr>
                  <th>Deal</th>
                  <th>Value</th>
                  <th>Fee</th>
                  <th>Staff</th>
                  <th>Partner</th>
                  <th>{tab === "closed" ? "Closed" : "Updated"}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const partner = d.partner_id ? shareOf(d.fee_amount, d.partner_share_pct) : 0;
                  const who = names.get(d.id) ?? [];
                  return (
                    <tr key={d.id}>
                      <td className="min-w-56">
                        <Link href={`/admin/deals/${d.id}`} className="font-bold text-[var(--s-text)] hover:text-[var(--brand)]">
                          {d.title}
                        </Link>
                        {isCommissionPending(d.status, d.client_status) && <span className="badge ml-2 bg-amber-100 text-amber-800">Commission pending</span>}
                        <span className="block text-xs text-[var(--s-muted)]">
                          {[d.client_name, d.reference_no, deskLabel(d.desk)].filter(Boolean).join(" · ")}
                        </span>
                      </td>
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
                      <td className="text-[var(--s-text-2)]">{who.length ? who.join(", ") : <span className="text-[var(--s-muted)]">—</span>}</td>
                      <td className="whitespace-nowrap text-[var(--s-text-2)]">
                        {d.partner_id ? (
                          <>
                            {d.partner_name}
                            <span className="block text-xs text-[var(--s-muted)] tabular-nums">
                              {rs(partner)} · {d.status !== "closed" ? "not due yet" : d.partner_paid ? "paid" : "owed"}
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
            <Pagination page={page} perPage={PER_PAGE} total={total} href={(n) => keep({ page: String(n) })} />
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
      </section>
    </div>
  );
}

function Tile({ label, value, hint, strong, warn }: { label: string; value: string; hint?: string; strong?: boolean; warn?: boolean }) {
  return (
    <div className={`card p-5 ${strong ? "ring-2 ring-[var(--brand)]/25" : ""}`}>
      <p className="text-xs font-bold text-[var(--s-muted)]">{label}</p>
      <p className={`mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums ${warn ? "text-amber-700" : strong ? "text-[var(--brand)]" : "text-[var(--s-text)]"}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-[var(--s-muted)]">{hint}</p>}
    </div>
  );
}
