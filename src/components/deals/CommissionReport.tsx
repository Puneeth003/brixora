import Link from "next/link";
import { commissionReport, type CommissionRow } from "@/lib/deals";
import { deskLabel, isDesk } from "@/lib/desks";
import { formatNumber } from "@/lib/format";
import { StatCard, Table } from "@/components/admin/ui";

// Commission section of /admin/reports: per desk and per agent, deals closed, fee earned,
// fee received and partner commission owed, for deals closed on or after `since`.
// Rendered inside the admin-only reports page (which checks requireAdmin).

const rs = (n: number) => `₹${formatNumber(n)}`;

export async function CommissionReport({ since, periodLabel }: { since: Date; periodLabel: string }) {
  const r = await commissionReport(since);
  const total = r.total;
  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">Commission</h2>
          <p className="mt-0.5 text-[13px] text-[var(--s-muted)]">Deals closed in the last {periodLabel}: the brokerage fee, what has come in, and what partners are owed.</p>
        </div>
        <Link href="/admin/deals?tab=closed&desk=all" className="text-sm font-bold text-[var(--brand)] hover:underline">
          All closed deals →
        </Link>
      </div>

      <div className="s-stats mt-5">
        <StatCard label="Deals closed" value={total?.deals ?? 0} />
        <StatCard label="Fee earned" value={rs(total?.fee ?? 0)} />
        <StatCard label="Fee received" value={rs(total?.received ?? 0)} />
        <StatCard label="Fee still due (all time)" value={rs(r.feeDueNow)} tone={r.feeDueNow > 0 ? "warn" : "default"} />
        <StatCard label="Partner commission owed (all time)" value={rs(r.partnerOwedNow)} tone={r.partnerOwedNow > 0 ? "warn" : "default"} />
      </div>

      {total && total.deals > 0 ? (
        <div className="mt-6 grid gap-6 xl:grid-cols-2">
          <Breakdown title="By desk" first="Desk" rows={r.byDesk.map((x) => ({ ...x, label: isDesk(x.key) ? deskLabel(x.key) : x.label }))} />
          <Breakdown title="By agent" first="Agent" rows={r.byAgent} showAgentShare />
        </div>
      ) : (
        <p className="mt-5 text-sm font-semibold text-[var(--s-muted)]">No deals closed in this period.</p>
      )}
    </section>
  );
}

function Breakdown({ title, first, rows, showAgentShare }: { title: string; first: string; rows: CommissionRow[]; showAgentShare?: boolean }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-3 text-sm font-extrabold text-[var(--s-text-2)]">{title}</h3>
      <Table>
        <thead>
          <tr>
            <th>{first}</th>
            <th className="text-right">Deals</th>
            <th className="text-right">Fee earned</th>
            <th className="text-right">Received</th>
            {showAgentShare && <th className="text-right">Agent share</th>}
            <th className="text-right">Partner owed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.key}>
              <td className="font-semibold whitespace-nowrap text-[var(--s-text)]">{x.label}</td>
              <td className="text-right tabular-nums">{x.deals}</td>
              <td className="text-right whitespace-nowrap tabular-nums">{rs(x.fee)}</td>
              <td className="text-right whitespace-nowrap tabular-nums">{rs(x.received)}</td>
              {showAgentShare && <td className="text-right whitespace-nowrap tabular-nums">{rs(x.agent_share)}</td>}
              <td className="text-right whitespace-nowrap tabular-nums">{rs(x.partner_owed)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
