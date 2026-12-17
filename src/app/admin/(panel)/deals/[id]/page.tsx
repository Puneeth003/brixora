import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { dealStaff, getDeal, shareOf } from "@/lib/deals";
import { isCommissionPending } from "@/lib/deal-constants";
import { deskLabel } from "@/lib/desks";
import { formatDate, formatNumber, formatPrice } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { DealStatusBadge, FeeStatusBadge } from "@/components/deals/DealBadges";
import { DealForm } from "@/components/deals/DealForm";
import { DealStatusControls, FeeReceivedForm, PartnerPaidButton, StaffPaidButton } from "@/components/deals/DealControls";
import { dealFormOptions } from "../form-data";
import { BinButton } from "@/components/BinButton";
import { binDeal } from "@/app/admin/deal-actions";

export const metadata: Metadata = { title: "Deal" };

const rs = (n: number) => `₹${formatNumber(n)}`;
const pctText = (n: number | null) => (n === null ? "" : String(n));

export default async function DealPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  await connection();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const deal = await getDeal(id);
  if (!deal) notFound();
  const staff = await dealStaff(deal.id);
  const options = await dealFormOptions({ clientId: deal.client_id, propertyId: deal.property_id, staffIds: staff.map((m) => m.user_id), partnerId: deal.partner_id });
  const today = new Date(nowMs() + 5.5 * 3_600_000).toISOString().slice(0, 10);

  const staffAmount = staff.reduce((t, m) => t + shareOf(deal.fee_amount, m.share_pct), 0);
  const partnerAmount = deal.partner_id ? shareOf(deal.fee_amount, deal.partner_share_pct) : 0;
  const due = Math.max(0, deal.fee_amount - deal.fee_received);
  const received = deal.fee_amount ? Math.min(100, Math.round((deal.fee_received / deal.fee_amount) * 100)) : 0;

  return (
    <div className="space-y-6">
      <Link href="/admin/deals" className="inline-flex items-center gap-1 text-sm font-bold text-[var(--s-muted)] hover:text-[var(--brand)]">
        ← Deals
      </Link>

      <header className="card flex flex-wrap items-start justify-between gap-4 p-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">{deal.title}</h1>
            <DealStatusBadge status={deal.status} clientStatus={deal.client_status} />
            {deal.status !== "cancelled" && <FeeStatusBadge status={deal.fee_status} />}
          </div>
          <p className="mt-1 text-sm text-[var(--s-muted)]">
            {deskLabel(deal.desk)} · {deal.deal_type === "rent" ? "Rental" : "Sale"} · {formatPrice(deal.deal_value, deal.deal_type)}
            {deal.closed_at ? ` · closed ${formatDate(deal.closed_at)}` : ` · started ${formatDate(deal.created_at)}`}
          </p>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {deal.client_id && (
              <Link href={`/admin/clients/${deal.client_id}`} className="font-bold text-[var(--brand)] hover:underline">
                Client: {deal.client_name}
              </Link>
            )}
            {deal.property_id && (
              <Link href={`/admin/properties/${deal.property_id}`} className="font-bold text-[var(--brand)] hover:underline">
                Listing: {deal.reference_no}
                {deal.property_status === "sold" ? " (sold)" : ""}
              </Link>
            )}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {sp.saved === "1" && <p className="text-xs font-bold text-[var(--brand)]">Deal created.</p>}
          <BinButton name={deal.title} action={binDeal.bind(null, deal.id)} redirectTo="/admin/deals" extra="Its staff shares go with it. Totals on the Deals page leave it out." />
        </div>
      </header>

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <section className="card min-w-0 p-6">
          <h2 className="mb-4 text-lg font-extrabold tracking-tight">Details</h2>
          <DealForm
            cancelHref="/admin/deals"
            initial={{
              id: deal.id,
              client_id: deal.client_id ?? "",
              property_id: deal.property_id ?? "",
              desk: deal.desk,
              deal_type: deal.deal_type,
              title: deal.title,
              deal_value: String(deal.deal_value),
              fee_pct: pctText(deal.fee_pct),
              fee_amount: String(deal.fee_amount),
              staff: staff.map((m) => ({ user_id: m.user_id, share_pct: pctText(m.share_pct) })),
              partner_id: deal.partner_id ?? "",
              partner_share_pct: pctText(deal.partner_share_pct),
              notes: deal.notes ?? "",
            }}
            {...options}
          />
        </section>

        <aside className="min-w-0 space-y-6">
          {deal.status !== "closed" && (
            <section className="card p-6">
              <h2 className="mb-3 text-lg font-extrabold tracking-tight">
                {deal.status === "cancelled" ? "Cancelled" : isCommissionPending(deal.status, deal.client_status) ? "Commission pending" : "Close the deal"}
              </h2>
              {isCommissionPending(deal.status, deal.client_status) && (
                <ol className="mb-4 list-decimal space-y-1 rounded-2xl bg-amber-50 py-3 pr-3 pl-8 text-sm text-amber-900">
                  <li>Check the deal value, the fee and each person&apos;s share in Details, and save.</li>
                  <li>Close the deal below.</li>
                  <li>Then mark each person paid as you pay them.</li>
                </ol>
              )}
              <DealStatusControls id={deal.id} status={deal.status} dealType={deal.deal_type} hasClient={Boolean(deal.client_id)} hasListing={Boolean(deal.property_id)} today={today} />
            </section>
          )}

          <section className="card space-y-4 p-6">
            <div>
              <h2 className="text-lg font-extrabold tracking-tight">Brokerage fee</h2>
              <p className="mt-0.5 text-sm text-[var(--s-muted)]">
                {rs(deal.fee_received)} of {rs(deal.fee_amount)} received{due > 0 && deal.fee_amount > 0 ? ` · ${rs(due)} to come` : ""}
              </p>
              <div className="mt-3 h-2 rounded-full bg-[var(--s-seg)]" aria-hidden>
                <div className="h-2 rounded-full bg-[var(--brand)]" style={{ width: `${received}%` }} />
              </div>
            </div>
            {deal.status === "cancelled" ? (
              <p className="text-sm text-[var(--s-muted)]">Reopen the deal to record a fee.</p>
            ) : deal.fee_amount > 0 ? (
              <FeeReceivedForm id={deal.id} feeAmount={deal.fee_amount} feeReceived={deal.fee_received} />
            ) : (
              <p className="text-sm text-[var(--s-muted)]">Set the fee in the details first.</p>
            )}
          </section>

          <section className="card space-y-3 p-6">
            <h2 className="text-lg font-extrabold tracking-tight">Commission</h2>
            {staff.length ? (
              <ul className="space-y-3">
                {staff.map((m) => {
                  const amount = shareOf(deal.fee_amount, m.share_pct);
                  return (
                    <li key={m.user_id} className="space-y-1.5 border-b border-[var(--s-border)] pb-3 text-sm">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate font-bold text-[var(--s-text)]">
                          {m.name}
                          {!m.is_active && <span className="ml-1 text-xs font-semibold text-[var(--s-muted)]">(inactive)</span>}
                        </span>
                        <span className="font-bold tabular-nums text-[var(--s-text-2)]">
                          {rs(amount)}
                          {m.share_pct ? ` (${m.share_pct}%)` : ""}
                        </span>
                      </div>
                      {deal.status === "closed" && amount > 0 ? (
                        <StaffPaidButton id={deal.id} userId={m.user_id} paid={m.paid} paidAt={m.paid_at ? formatDate(m.paid_at) : null} amount={amount} name={m.name} />
                      ) : (
                        amount > 0 && <p className="text-xs text-[var(--s-muted)]">{deal.status === "cancelled" ? "Deal cancelled." : "Can be marked paid once the deal is closed."}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-[var(--s-muted)]">No staff on this deal.</p>
            )}
            <dl className="space-y-2 text-sm">
              <Row label={`Partner${deal.partner_name ? `: ${deal.partner_name}` : ""}`} value={deal.partner_id ? `${rs(partnerAmount)}${deal.partner_share_pct ? ` (${deal.partner_share_pct}%)` : ""}` : "None"} />
              <Row label="We keep" value={rs(Math.max(0, deal.fee_amount - staffAmount - partnerAmount))} strong />
            </dl>
            {deal.partner_id && (
              <div className="border-t border-[var(--s-border)] pt-3">
                <p className="mb-2 text-sm font-semibold text-[var(--s-text-2)]">
                  {deal.partner_paid ? `Partner paid${deal.partner_paid_at ? ` on ${formatDate(deal.partner_paid_at)}` : ""}.` : "Partner not paid yet."}
                </p>
                {deal.status === "closed" ? (
                  <PartnerPaidButton id={deal.id} paid={deal.partner_paid} amount={partnerAmount} partnerName={deal.partner_name ?? "the partner"} />
                ) : (
                  <p className="text-xs text-[var(--s-muted)]">The partner can be marked paid once the deal is closed.</p>
                )}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 truncate text-[var(--s-muted)]">{label}</dt>
      <dd className={`tabular-nums ${strong ? "font-extrabold text-[var(--s-text)]" : "font-bold text-[var(--s-text-2)]"}`}>{value}</dd>
    </div>
  );
}
