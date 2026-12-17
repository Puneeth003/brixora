"use client";

import { useActionState, useState } from "react";
import { saveCommissionSettings } from "@/app/admin/deal-actions";
import type { CommissionDefaults } from "@/lib/commission-constants";
import { formatNumber } from "@/lib/format";

const num = (s: string) => {
  const n = Number(s.replace(/[,\s%₹]/g, ""));
  return s.trim() && Number.isFinite(n) && n >= 0 ? n : 0;
};
const rs = (n: number) => `₹${formatNumber(Math.round(n))}`;

export function CommissionForm({ initial }: { initial: CommissionDefaults }) {
  const [state, action, pending] = useActionState(saveCommissionSettings, null);
  const [sale, setSale] = useState(String(initial.sale_fee_pct));
  const [months, setMonths] = useState(String(initial.rent_fee_months));
  const [staff, setStaff] = useState(String(initial.staff_share_pct));
  const [partner, setPartner] = useState(String(initial.partner_share_pct));
  const tooMuch = num(staff) + num(partner) > 100;

  // Worked examples, so the numbers are easy to check.
  const saleFee = (75_00_000 * num(sale)) / 100;
  const rentFee = 25_000 * num(months);
  const split = (fee: number) => `staff ${rs((fee * num(staff)) / 100)} · partner ${rs((fee * num(partner)) / 100)} · we keep ${rs(Math.max(0, fee * (1 - (num(staff) + num(partner)) / 100)))}`;

  return (
    <form action={action} className="card space-y-6 p-6">
      <section className="space-y-3">
        <h2 className="text-base font-extrabold tracking-tight">Brokerage fee</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">Sale: % of the sale price</span>
            <input name="sale_fee_pct" value={sale} onChange={(e) => setSale(e.target.value)} inputMode="decimal" className="input" placeholder="e.g. 2" />
          </label>
          <label className="block">
            <span className="label">Rental: months of rent</span>
            <input name="rent_fee_months" value={months} onChange={(e) => setMonths(e.target.value)} inputMode="decimal" className="input" placeholder="e.g. 1" />
          </label>
        </div>
      </section>

      <section className="space-y-3 border-t border-[var(--s-border)] pt-5">
        <h2 className="text-base font-extrabold tracking-tight">Commission split</h2>
        <p className="text-sm text-[var(--s-muted)]">Shares of the brokerage fee. The staff share goes to the agent handling the lead; the partner share only applies when a channel partner brought the client or the listing.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">Staff share (% of fee)</span>
            <input name="staff_share_pct" value={staff} onChange={(e) => setStaff(e.target.value)} inputMode="decimal" className="input" placeholder="e.g. 20" />
          </label>
          <label className="block">
            <span className="label">Channel partner share (% of fee)</span>
            <input name="partner_share_pct" value={partner} onChange={(e) => setPartner(e.target.value)} inputMode="decimal" className="input" placeholder="e.g. 25" />
          </label>
        </div>
        {tooMuch && <p className="text-xs font-bold text-[var(--s-late)]">The staff and partner shares add up to more than 100% of the fee.</p>}
      </section>

      <section className="space-y-1.5 rounded-2xl bg-[var(--s-seg)] p-4 text-sm">
        <p className="font-bold text-[var(--s-text)]">Example</p>
        <p className="text-[var(--s-text-2)]">
          Sale at ₹75,00,000 → fee {rs(saleFee)}: {split(saleFee)}
        </p>
        <p className="text-[var(--s-text-2)]">
          Rent ₹25,000/month → fee {rs(rentFee)}: {split(rentFee)}
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--s-border)] pt-4">
        <button className="btn-primary px-5" disabled={pending || tooMuch}>
          {pending ? "Saving…" : "Save"}
        </button>
        {state && <p className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>{state.ok ? state.message : state.error}</p>}
      </div>
    </form>
  );
}
