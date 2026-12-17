import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { displayPhone, formatDate, formatPrice } from "@/lib/format";
import { conversionRate, partnerProgrammeTotals, partnersOverview } from "@/lib/partner";
import { Empty, PageHeader, Pagination, StatCard, Table, Tabs, pageFrom } from "@/components/admin/ui";

export const metadata: Metadata = { title: "Partners" };

const PER_PAGE = 50;
const TABS = [
  { key: "active", label: "Active" },
  { key: "blocked", label: "Blocked" },
  { key: "all", label: "All" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export default async function PartnersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const tab: TabKey = TABS.find((t) => t.key === sp.tab)?.key ?? "active";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const page = pageFrom(sp.page);
  const [{ rows, counts }, totals] = await Promise.all([
    partnersOverview({ q, tab, limit: PER_PAGE, offset: (page - 1) * PER_PAGE }),
    partnerProgrammeTotals(),
  ]);
  const href = (t: TabKey, p = 1) => {
    const s = new URLSearchParams();
    if (t !== "active") s.set("tab", t);
    if (q) s.set("q", q);
    if (p > 1) s.set("page", String(p));
    const qs = s.toString();
    return qs ? `/admin/partners?${qs}` : "/admin/partners";
  };

  return (
    <>
      <PageHeader
        title="Partners"
        description="Channel partners (brokers): the leads and properties they bring, their deals and the commission earned, paid and owed."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <form className="flex gap-2">
              {tab !== "active" && <input type="hidden" name="tab" value={tab} />}
              <input name="q" defaultValue={q} placeholder="Search name, company or email" className="input w-full sm:w-64" />
              <button className="btn-secondary">Search</button>
            </form>
            <Link href="/admin/users/new?type=broker" className="btn-primary">
              + Invite a partner
            </Link>
          </div>
        }
      />

      <div className="s-stats mb-8">
        <StatCard label="Active partners" value={totals.partners} />
        <StatCard label="Leads referred" value={totals.leads} />
        <StatCard label="Conversions" value={`${totals.won} (${conversionRate(totals.won, totals.leads)})`} />
        <StatCard label="Properties given" value={totals.properties} />
        <StatCard label="Commission paid" value={formatPrice(totals.paid)} />
        <StatCard label="Commission owed" value={formatPrice(totals.owed)} tone={totals.owed > 0 ? "warn" : "default"} />
      </div>

      <Tabs active={tab} tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], href: href(t.key) }))} />

      {rows.length ? (
        <>
          <Table>
            <thead>
              <tr>
                <th>Partner</th>
                <th className="text-right">Leads</th>
                <th className="hidden text-right sm:table-cell">Active</th>
                <th className="text-right">Conversions</th>
                <th className="hidden text-right md:table-cell">Properties</th>
                <th className="hidden text-right md:table-cell">Deals</th>
                <th className="text-right">Owed</th>
                <th className="hidden text-right lg:table-cell">Paid</th>
                <th className="hidden lg:table-cell">Last sign-in</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className={`relative ${p.is_active ? "" : "opacity-60"}`}>
                  <td>
                    <Link href={`/admin/partners/${p.id}`} className="font-bold text-[var(--s-text)] after:absolute after:inset-0 hover:text-[var(--brand)]">
                      {p.name ?? p.email ?? "Unnamed partner"}
                    </Link>
                    <span className="block text-xs text-[var(--s-muted)]">
                      {[p.company, p.email ?? "No login", p.work_phone ? displayPhone(p.work_phone) : null].filter(Boolean).join(" · ")}
                    </span>
                    {!p.is_active && <span className="badge mt-1 bg-zinc-200 text-zinc-700">Blocked</span>}
                  </td>
                  <td className="text-right font-bold tabular-nums">{p.leads}</td>
                  <td className="hidden text-right tabular-nums sm:table-cell">{p.open_leads}</td>
                  <td className="text-right tabular-nums">
                    {p.won}
                    <span className="block text-xs text-[var(--s-muted)]">{conversionRate(p.won, p.leads)}</span>
                  </td>
                  <td className="hidden text-right tabular-nums md:table-cell">{p.properties}</td>
                  <td className="hidden text-right tabular-nums md:table-cell">{p.deals}</td>
                  <td className={`text-right font-bold whitespace-nowrap tabular-nums ${p.owed > 0 ? "text-amber-700" : ""}`}>{formatPrice(p.owed)}</td>
                  <td className="hidden text-right whitespace-nowrap tabular-nums lg:table-cell">{formatPrice(p.paid)}</td>
                  <td className="hidden whitespace-nowrap text-[var(--s-muted)] lg:table-cell">{p.last_seen ? formatDate(p.last_seen) : "Never"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={page} perPage={PER_PAGE} total={counts[tab]} href={(n) => href(tab, n)} />
        </>
      ) : (
        <Empty>
          {q ? (
            "No partners match that search."
          ) : (
            <>
              No partners yet.{" "}
              <Link href="/admin/users/new?type=broker" className="text-[var(--brand)] underline">
                Invite your first partner
              </Link>{" "}
              to give them a login for referring leads.
            </>
          )}
        </Empty>
      )}
      <p className="mt-4 text-xs text-[var(--s-muted)]">
        Owed is the partner&apos;s share of closed deals not yet paid out. Shares are set on each deal.
      </p>
    </>
  );
}
