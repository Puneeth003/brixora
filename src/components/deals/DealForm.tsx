"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Dropdown, type DropdownOption } from "@/components/Dropdown";
import { saveDeal, saveWonDeal } from "@/app/admin/deal-actions";
import type { CommissionDefaults } from "@/lib/commission-constants";
import { shareOf } from "@/lib/deal-constants";
import { STAFF_DESKS, deskForListingType, staffSideDesk, type Desk } from "@/lib/desks";
import { formatNumber } from "@/lib/format";
import type { ActionState, ListingType } from "@/lib/types";

// Create / edit a deal. The fee can be typed in rupees or worked out from a percentage of
// the deal value. Several staff can share a deal, each with their own %; every share is
// shown in rupees as you type.
//
// `won`: the "mark this lead Won" pop-up (WonDealDialog). The client is fixed, there is a
// closing date, and saving records the deal as Closed and moves the lead to Won.

export type DealFormValues = {
  id?: string;
  client_id: string;
  property_id: string;
  desk: Desk | "";
  deal_type: ListingType;
  title: string;
  deal_value: string;
  fee_pct: string;
  fee_amount: string;
  /** Staff on the deal, each with their share of the fee (%). */
  staff: { user_id: string; share_pct: string }[];
  partner_id: string;
  partner_share_pct: string;
  notes: string;
};

export type ListingOption = { id: string; label: string; hint: string; title: string; listing_type: ListingType; price: number };

const digits = (s: string) => {
  const n = Number(s.replace(/[,\s₹%]/g, ""));
  return s.trim() && Number.isFinite(n) && n >= 0 ? n : null;
};
const rs = (n: number) => `₹${formatNumber(Math.round(n))}`;

export function DealForm({
  initial,
  clients,
  listings,
  agents,
  partners,
  cancelHref,
  defaults,
  won,
}: {
  initial: DealFormValues;
  clients: DropdownOption[];
  listings: ListingOption[];
  agents: DropdownOption[];
  partners: DropdownOption[];
  cancelHref?: string;
  /** Standard fee and shares (Settings → Commission), filled in when a listing is picked. */
  defaults?: CommissionDefaults;
  won?: { clientName: string; today: string; onCancel: () => void; onDone: (message: string) => void };
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(async (prev, fd) => {
    if (!won) return saveDeal(prev, fd);
    const res = await saveWonDeal(prev, fd);
    if (res?.ok) won.onDone(res.message ?? "Deal saved.");
    return res;
  }, null);
  const [closedOn, setClosedOn] = useState(won?.today ?? "");
  const fid = useId();
  const [propertyId, setPropertyId] = useState(initial.property_id);
  const [dealType, setDealType] = useState<ListingType>(initial.deal_type);
  // Two desks: Sale (sellers, buyers and investors) and Rent. An old "buy" deal shows as Sale.
  const [desk, setDesk] = useState<string>(staffSideDesk(initial.desk || null) ?? "");
  const [title, setTitle] = useState(initial.title);
  const [value, setValue] = useState(initial.deal_value);
  const [feePct, setFeePct] = useState(initial.fee_pct);
  const [feeAmount, setFeeAmount] = useState(initial.fee_amount);
  // Rows get a local key so removing one doesn't shift the others' inputs.
  const [team, setTeam] = useState(() => (initial.staff.length ? initial.staff : [{ user_id: "", share_pct: "" }]).map((m, i) => ({ ...m, key: i })));
  const [nextKey, setNextKey] = useState(team.length);
  const setRow = (key: number, patch: Partial<{ user_id: string; share_pct: string }>) => setTeam((t) => t.map((m) => (m.key === key ? { ...m, ...patch } : m)));
  const [partnerId, setPartnerId] = useState(initial.partner_id);
  const [partnerShare, setPartnerShare] = useState(initial.partner_share_pct);

  // Picking a listing fills in what it knows, without overwriting what was typed.
  function pickListing(id: string) {
    setPropertyId(id);
    const l = listings.find((x) => x.id === id);
    if (!l) return;
    setDealType(l.listing_type);
    if (!desk) setDesk(deskForListingType(l.listing_type));
    if (!value.trim() && l.price) setValue(String(l.price));
    // The standard fee, when none has been typed yet.
    if (defaults && !feePct.trim() && !feeAmount.trim()) {
      if (l.listing_type === "sale" && defaults.sale_fee_pct) setFeePct(String(defaults.sale_fee_pct));
      const rent = digits(value) ?? l.price;
      if (l.listing_type === "rent" && rent && defaults.rent_fee_months) setFeeAmount(String(Math.round(rent * defaults.rent_fee_months)));
    }
    if (!title.trim()) setTitle(l.title);
  }

  const dealValue = digits(value) ?? 0;
  const pct = digits(feePct);
  const typedFee = digits(feeAmount);
  const fee = typedFee ?? (pct !== null ? Math.round((dealValue * pct) / 100) : 0);
  const staffAmount = team.reduce((t, m) => t + (m.user_id ? shareOf(fee, digits(m.share_pct)) : 0), 0);
  const staffPct = team.reduce((t, m) => t + (m.user_id ? (digits(m.share_pct) ?? 0) : 0), 0);
  const partnerAmount = partnerId ? shareOf(fee, digits(partnerShare)) : 0;
  const tooMuch = staffPct + (partnerId ? (digits(partnerShare) ?? 0) : 0) > 100;
  const picked = new Set(team.map((m) => m.user_id).filter(Boolean));

  const listingOptions: DropdownOption[] = [{ value: "", label: "No listing" }, ...listings.map((l) => ({ value: l.id, label: l.label, hint: l.hint }))];

  return (
    <form action={action} className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <Caption first>Who and what</Caption>
      {won ? (
        <div>
          <input type="hidden" name="client_id" value={initial.client_id} />
          <p className="label">Client</p>
          <p className="input flex items-center font-bold">{won.clientName}</p>
        </div>
      ) : (
        <Field label="Client" htmlFor={`${fid}-client`}>
          <Dropdown
            id={`${fid}-client`}
            variant="field"
            name="client_id"
            label="Client"
            defaultValue={initial.client_id}
            options={[{ value: "", label: "No client" }, ...clients]}
            searchable={clients.length > 8}
            searchPlaceholder="Search clients…"
          />
        </Field>
      )}
      <Field label="Listing" htmlFor={`${fid}-listing`}>
        <Dropdown
          id={`${fid}-listing`}
          variant="field"
          name="property_id"
          label="Listing"
          value={propertyId}
          onChange={pickListing}
          options={listingOptions}
          searchable={listings.length > 8}
          searchPlaceholder="Search by reference or title…"
        />
      </Field>
      <Field label="Deal title" className="sm:col-span-2">
        <input name="title" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={160} className="input" placeholder="e.g. 3 BHK at Kadri, sold to Rao family" />
      </Field>
      <Field label="Type" htmlFor={`${fid}-type`}>
        <Dropdown
          id={`${fid}-type`}
          variant="field"
          name="deal_type"
          label="Type"
          value={dealType}
          onChange={(v) => setDealType(v === "rent" ? "rent" : "sale")}
          options={[
            { value: "sale", label: "Sale" },
            { value: "rent", label: "Rental" },
          ]}
        />
      </Field>
      <Field label="Desk" htmlFor={`${fid}-desk`}>
        <Dropdown
          id={`${fid}-desk`}
          variant="field"
          name="desk"
          label="Desk"
          value={desk}
          onChange={setDesk}
          placeholder="Choose a desk"
          required
          options={STAFF_DESKS.map((d) => ({ value: d.value, label: d.label }))}
        />
      </Field>

      <Caption>Money</Caption>
      <Field label={dealType === "rent" ? "Monthly rent (₹)" : "Sale price (₹)"}>
        <input name="deal_value" value={value} onChange={(e) => setValue(e.target.value)} required inputMode="numeric" className="input" placeholder={dealType === "rent" ? "e.g. 25000" : "e.g. 7500000"} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Fee (%)">
          <input name="fee_pct" value={feePct} onChange={(e) => setFeePct(e.target.value)} inputMode="decimal" className="input" placeholder={dealType === "rent" ? "—" : "e.g. 2"} />
        </Field>
        <Field label="Fee (₹)">
          <input
            name="fee_amount"
            value={feeAmount}
            onChange={(e) => setFeeAmount(e.target.value)}
            inputMode="numeric"
            className="input"
            placeholder={pct !== null ? String(fee) : dealType === "rent" ? "e.g. one month" : "Amount"}
          />
        </Field>
      </div>
      <p className="-mt-2 text-xs text-[var(--s-muted)] sm:col-span-2">
        Leave the fee in rupees empty to work it out from the percentage. For a rental, the fee is usually one month&apos;s rent: type it in rupees.
      </p>

      <Caption>Commission</Caption>
      <div className="space-y-2 sm:col-span-2">
        <div className="grid grid-cols-[1fr_130px_96px_36px] items-end gap-2 text-xs font-bold text-[var(--s-muted)]">
          <span>Staff</span>
          <span>Share of fee (%)</span>
          <span className="text-right">Amount</span>
          <span />
        </div>
        {team.map((m, i) => (
          <div key={m.key} className="grid grid-cols-[1fr_130px_96px_36px] items-center gap-2">
            <Dropdown
              id={`${fid}-staff-${m.key}`}
              variant="field"
              name="staff_id"
              label={`Staff ${i + 1}`}
              value={m.user_id}
              onChange={(v) => setRow(m.key, { user_id: v })}
              options={[{ value: "", label: "Choose staff" }, ...agents.filter((a) => a.value === m.user_id || !picked.has(a.value))]}
              searchable={agents.length > 8}
            />
            <input
              name="staff_share_pct"
              value={m.share_pct}
              onChange={(e) => setRow(m.key, { share_pct: e.target.value })}
              inputMode="decimal"
              className="input"
              placeholder="e.g. 20"
              aria-label={`Staff ${i + 1} share (%)`}
            />
            <span className="text-right text-sm font-bold tabular-nums text-[var(--s-text-2)]">{m.user_id ? rs(shareOf(fee, digits(m.share_pct))) : "—"}</span>
            <button
              type="button"
              className="grid h-9 w-9 place-items-center rounded-xl text-[var(--s-muted)] hover:bg-[var(--s-seg)] hover:text-[var(--s-late)]"
              aria-label={`Remove staff ${i + 1}`}
              onClick={() => setTeam((t) => (t.length > 1 ? t.filter((x) => x.key !== m.key) : [{ user_id: "", share_pct: "", key: m.key }]))}
            >
              ×
            </button>
          </div>
        ))}
        {team.length < 10 && (
          <button
            type="button"
            className="btn-secondary px-3 py-1.5 text-sm"
            onClick={() => {
              setTeam((t) => [...t, { user_id: "", share_pct: "", key: nextKey }]);
              setNextKey((k) => k + 1);
            }}
          >
            + Add staff
          </button>
        )}
      </div>
      <Field label="Channel partner" htmlFor={`${fid}-partner`}>
        <Dropdown
          id={`${fid}-partner`}
          variant="field"
          name="partner_id"
          label="Channel partner"
          value={partnerId}
          onChange={setPartnerId}
          options={[{ value: "", label: "No partner" }, ...partners]}
          searchable={partners.length > 8}
        />
      </Field>
      <Field label="Partner's share of the fee (%)">
        <input name="partner_share_pct" value={partnerShare} onChange={(e) => setPartnerShare(e.target.value)} disabled={!partnerId} inputMode="decimal" className="input" placeholder="e.g. 25" />
      </Field>

      <div className="rounded-2xl bg-[var(--s-seg)] p-4 text-sm sm:col-span-2">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Sum label="Brokerage fee" value={rs(fee)} />
          <Sum label={`Staff${picked.size > 1 ? ` (${picked.size})` : ""}`} value={picked.size ? rs(staffAmount) : "—"} />
          <Sum label="Partner" value={partnerId ? rs(partnerAmount) : "—"} />
          <Sum label="We keep" value={rs(Math.max(0, fee - staffAmount - partnerAmount))} />
        </dl>
        {tooMuch && <p className="mt-3 text-xs font-bold text-[var(--s-late)]">The shares add up to more than 100% of the fee.</p>}
      </div>

      {won && (
        <>
          <Caption>Closing</Caption>
          <div>
            <label className="label" htmlFor={`${fid}-closed-on`}>
              Closing date
            </label>
            <DatePicker id={`${fid}-closed-on`} name="closed_on" value={closedOn} onChange={setClosedOn} max={won.today} required />
          </div>
          <p className="self-end pb-2 text-xs text-[var(--s-muted)]">
            {dealType === "sale" ? "Saved as a closed deal. A sale listing is marked sold and the owner is told." : "Saved as a closed deal. A rental listing stays as it is."}
          </p>
        </>
      )}

      <Caption>Notes</Caption>
      <Field label="Notes" className="sm:col-span-2">
        <textarea name="notes" rows={3} maxLength={4000} defaultValue={initial.notes} className="input" placeholder="Token amount, agreement date, anything worth remembering" />
      </Field>

      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--s-border)] pt-4 sm:col-span-2">
        <button className="btn-primary px-5" disabled={pending || tooMuch || (!!won && !closedOn)}>
          {pending ? "Saving…" : won ? "Save deal & mark Won" : initial.id ? "Save deal" : "Create deal"}
        </button>
        {won ? (
          <button type="button" className="btn-secondary px-4" onClick={won.onCancel} disabled={pending}>
            Cancel
          </button>
        ) : (
          <Link href={cancelHref ?? "/admin/deals"} className="btn-secondary px-4">
            Cancel
          </Link>
        )}
        {state && <p className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>{state.ok ? state.message : state.error}</p>}
      </div>
    </form>
  );
}

function Sum({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-bold text-[var(--s-muted)]">{label}</dt>
      <dd className="mt-0.5 font-extrabold tabular-nums text-[var(--s-text)]">{value}</dd>
    </div>
  );
}

function Caption({ children, first }: { children: React.ReactNode; first?: boolean }) {
  return (
    <p className={`text-[11px] font-extrabold uppercase tracking-[0.08em] text-[var(--s-muted)] sm:col-span-2 ${first ? "" : "mt-2 border-t border-[var(--s-border)] pt-4"}`}>
      {children}
    </p>
  );
}

function Field({ label, children, className = "", htmlFor }: { label: string; children: React.ReactNode; className?: string; htmlFor?: string }) {
  // A wrapping <label> would re-click a Dropdown's trigger when an option inside it is picked.
  if (htmlFor) {
    return (
      <div className={className}>
        <label htmlFor={htmlFor} className="label">
          {label}
        </label>
        {children}
      </div>
    );
  }
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}
