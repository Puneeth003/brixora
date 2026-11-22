import type { Metadata } from "next";
import { requirePartner } from "@/lib/auth";
import { partnerDeals } from "@/lib/deals";
import { formatDate, formatPrice } from "@/lib/format";
import { DEAL_STATUS_LABEL, FEE_STATUS_LABEL, commissionTotals } from "@/lib/partner";
import { Empty, PageHeader, StatCard, Table } from "@/components/admin/ui";

export const metadata: Metadata = { title: "My commission" };

function PayoutBadge({ status, paid }: { status: "in_progress" | "closed" | "cancelled"; paid: boolean }) {
  if (status === "cancelled") return <span className="badge bg-zinc-200 text-zinc-700">Cancelled</span>;
  if (status === "in_progress") return <span className="badge bg-sky-100 text-sky-800">Not due yet</span>;
  return paid ? <span className="badge bg-emerald-100 text-emerald-800">Paid</span> : <span className="badge bg-amber-100 text-amber-800">Due</span>;
}

export default async function CommissionPage() {
  const partner = await requirePartner();
  const deals = await partnerDeals(partner.userId);
  const t = commissionTotals(deals);

  return (
    <>
      <PageHeader title="My commission" count={t.deals} description="Deals from your leads, your share and whether it has been paid." />

      <div className="s-stats mb-8">
        <StatCard label="Commission earned" value={formatPrice(t.earned)} />
        <StatCard label="Paid to you" value={formatPrice(t.paid)} />
        <StatCard label="Due to you" value={formatPrice(t.due)} tone={t.due > 0 ? "warn" : "default"} />
        <StatCard label="Expected from open deals" value={formatPrice(t.expected)} />
      </div>

      {deals.length ? (
        <Table>
          <thead>
            <tr>
              <th>Deal</th>
              <th className="hidden md:table-cell">Value</th>
              <th className="hidden sm:table-cell">Status</th>
              <th>Your share</th>
              <th>Payout</th>
            </tr>
          </thead>
          <tbody>
            {deals.map((d) => (
              <tr key={d.id}>
                <td>
                  <span className="block font-bold text-[var(--s-text)]">{d.title}</span>
                  <span className="block text-xs text-[var(--s-muted)]">
                    {[d.client_name, d.reference_no, d.deal_type === "rent" ? "Rental" : "Sale"].filter(Boolean).join(" · ")}
                  </span>
                  <span className="block text-xs text-[var(--s-muted)] sm:hidden">{DEAL_STATUS_LABEL[d.status]}</span>
                </td>
                <td className="hidden whitespace-nowrap text-[var(--s-text-2)] md:table-cell">{formatPrice(d.deal_value, d.deal_type)}</td>
                <td className="hidden sm:table-cell">
                  <span className="block font-semibold text-[var(--s-text-2)]">{DEAL_STATUS_LABEL[d.status]}</span>
                  {d.closed_at && <span className="block text-xs text-[var(--s-muted)]">{formatDate(d.closed_at)}</span>}
                </td>
                <td className="whitespace-nowrap">
                  <span className="block font-extrabold text-[var(--s-text)]">{d.status === "cancelled" ? "—" : formatPrice(d.partner_amount)}</span>
                  {d.partner_share_pct != null && <span className="block text-xs text-[var(--s-muted)]">{d.partner_share_pct}% of our fee</span>}
                </td>
                <td>
                  <PayoutBadge status={d.status} paid={d.partner_paid} />
                  {d.status === "closed" && !d.partner_paid && (
                    <span className="mt-1 block text-xs text-[var(--s-muted)]">Client fee: {FEE_STATUS_LABEL[d.fee_status].toLowerCase()}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty>No deals yet. When a lead you referred turns into a deal, it shows here with your share.</Empty>
      )}
      <p className="mt-4 text-xs text-[var(--s-muted)]">
        Your share is worked out on the brokerage fee we receive. Commission is usually paid once we have received our fee from the client.
      </p>
    </>
  );
}
