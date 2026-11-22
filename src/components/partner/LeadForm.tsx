"use client";

import Link from "next/link";
import { startTransition, useActionState, useId, useState } from "react";
import { Dropdown } from "@/components/Dropdown";
import { submitPartnerLead } from "@/app/admin/partner-actions";
import { BHK_OPTIONS, PROPERTY_TYPES } from "@/lib/constants";
import { formatPrice } from "@/lib/format";

// Partner "Submit a lead" form. Four kinds of lead: someone looking to buy or rent, or an
// owner who wants to sell or rent out. Submitted by hand (not via the form action prop) so
// a validation error never clears what the partner typed.

type Kind = "buy" | "rent" | "sell" | "let";

const KINDS: { value: Kind; label: string; hint: string }[] = [
  { value: "buy", label: "Looking to buy", hint: "A buyer for a home, plot or commercial space" },
  { value: "rent", label: "Looking to rent", hint: "A tenant looking for a place" },
  { value: "sell", label: "Owner selling", hint: "An owner who wants to sell their property" },
  { value: "let", label: "Owner renting out", hint: "An owner who wants a tenant" },
];

const chip =
  "cursor-pointer rounded-full border border-[var(--s-border-strong)] bg-white px-3 py-1.5 text-sm font-semibold text-[var(--s-text-2)] transition hover:bg-[var(--s-hover)] has-[:checked]:border-[var(--brand)] has-[:checked]:bg-[var(--s-brand-soft)] has-[:checked]:text-[var(--brand)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand)]";

const amount = (v: string) => {
  const n = Number(v.replace(/[,\s₹]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

export function LeadForm() {
  // Remounting the form (new key) clears it for the next lead.
  const [round, setRound] = useState(0);
  return <Form key={round} onAnother={() => setRound((r) => r + 1)} />;
}

function Form({ onAnother }: { onAnother: () => void }) {
  const [state, action, pending] = useActionState(submitPartnerLead, null);
  const [kind, setKind] = useState<Kind>("buy");
  const [budgetMin, setBudgetMin] = useState("");
  const [budgetMax, setBudgetMax] = useState("");
  const id = useId();
  const owner = kind === "sell" || kind === "let";
  const listingType = kind === "rent" || kind === "let" ? "rent" : "sale";

  if (state?.ok) {
    return (
      <div className="card space-y-4 p-6 text-center sm:p-8" role="status">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--s-brand-soft)] text-xl font-extrabold text-[var(--brand)]" aria-hidden>
          ✓
        </span>
        <div>
          <p className="text-lg font-extrabold text-[var(--s-text)]">Lead received</p>
          <p className="mt-1 text-sm text-[var(--s-muted)]">{state.message}</p>
          <p className="mt-2 text-xs text-[var(--s-muted)]">
            If this person is already working with us, they won&apos;t show in My leads. We&apos;ll still note that you referred them.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" onClick={onAnother} className="btn-primary px-5">
            Submit another lead
          </button>
          <Link href="/admin/partner/leads" className="btn-secondary px-5">
            See my leads
          </Link>
        </div>
      </div>
    );
  }

  const minHint = amount(budgetMin);
  const maxHint = amount(budgetMax);

  return (
    <form
      className="card grid gap-x-4 gap-y-4 p-5 sm:grid-cols-2 sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <fieldset className="sm:col-span-2">
        <legend className="label">What kind of lead is this?</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {KINDS.map((k) => (
            <label
              key={k.value}
              className="cursor-pointer rounded-2xl border border-[var(--s-border-strong)] bg-white p-3.5 transition hover:bg-[var(--s-hover)] has-[:checked]:border-[var(--brand)] has-[:checked]:bg-[var(--s-brand-soft)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand)]"
            >
              <input type="radio" name="kind" value={k.value} checked={kind === k.value} onChange={() => setKind(k.value)} className="sr-only" />
              <span className={`block text-sm font-extrabold ${kind === k.value ? "text-[var(--brand)]" : "text-[var(--s-text)]"}`}>{k.label}</span>
              <span className="mt-0.5 block text-xs text-[var(--s-muted)]">{k.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <Caption>{owner ? "Owner" : "Contact"}</Caption>
      <Field label="Name">
        <input name="name" required minLength={2} maxLength={120} autoComplete="off" className="input" />
      </Field>
      <Field label="Mobile number">
        <input name="phone" required inputMode="tel" autoComplete="off" maxLength={16} className="input" placeholder="98765 43210" />
      </Field>

      <Caption>{owner ? "Property" : "What they are looking for"}</Caption>
      {owner ? (
        <>
          <Field label="Locality">
            <input name="localities" required maxLength={80} className="input" placeholder="e.g. Kadri" />
          </Field>
          <Field label="Property type" htmlFor={`${id}-ptype`}>
            <Dropdown
              id={`${id}-ptype`}
              variant="field"
              name="property_types"
              label="Property type"
              required
              placeholder="Choose a type"
              options={PROPERTY_TYPES.map((t) => ({ value: t.value, label: t.label }))}
            />
          </Field>
          <Field label="Bedrooms (if a home)" htmlFor={`${id}-bhk`}>
            <Dropdown
              id={`${id}-bhk`}
              variant="field"
              name="bedrooms"
              label="Bedrooms"
              options={[{ value: "", label: "Not sure / not a home" }, ...BHK_OPTIONS.map((n) => ({ value: String(n), label: `${n} BHK` }))]}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label="Preferred localities" className="sm:col-span-2">
            <input name="localities" required maxLength={255} className="input" placeholder="Kadri, Bejai, Kodialbail" />
          </Field>
          <Field label={listingType === "rent" ? "Rent from (₹ a month)" : "Budget from (₹)"} hint={minHint ? formatPrice(minHint, listingType) : "Optional"}>
            <input
              name="budget_min"
              inputMode="numeric"
              value={budgetMin}
              onChange={(e) => setBudgetMin(e.target.value)}
              className="input"
              placeholder={listingType === "rent" ? "e.g. 15000" : "e.g. 5000000"}
            />
          </Field>
          <Field label={listingType === "rent" ? "Rent up to (₹ a month)" : "Budget up to (₹)"} hint={maxHint ? formatPrice(maxHint, listingType) : "Optional"}>
            <input
              name="budget_max"
              inputMode="numeric"
              value={budgetMax}
              onChange={(e) => setBudgetMax(e.target.value)}
              className="input"
              placeholder={listingType === "rent" ? "e.g. 30000" : "e.g. 8000000"}
            />
          </Field>
          <Field label="Bedrooms" htmlFor={`${id}-bhk`}>
            <Dropdown
              id={`${id}-bhk`}
              variant="field"
              name="bedrooms"
              label="Bedrooms"
              options={[{ value: "", label: "Any" }, ...BHK_OPTIONS.map((n) => ({ value: String(n), label: `${n} BHK${n === BHK_OPTIONS[BHK_OPTIONS.length - 1] ? " or more" : ""}` }))]}
            />
          </Field>
          <fieldset className="sm:col-span-2">
            <legend className="label">Property types (optional)</legend>
            <div className="flex flex-wrap gap-2">
              {PROPERTY_TYPES.map((t) => (
                <label key={t.value} className={chip}>
                  <input type="checkbox" name="property_types" value={t.value} className="sr-only" />
                  {t.label}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}

      <Field label="Notes for our team (optional)" className="sm:col-span-2">
        <textarea
          name="notes"
          rows={3}
          maxLength={2000}
          className="input"
          placeholder={owner ? "Expected price, best time to call, anything else we should know" : "Timeline, must-haves, best time to call"}
        />
      </Field>

      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--s-border)] pt-4 sm:col-span-2">
        <button className="btn-primary px-5" disabled={pending}>
          {pending ? "Sending…" : "Submit lead"}
        </button>
        {state && !state.ok && (
          <p role="alert" className="text-xs font-bold text-[var(--s-late)]">
            {state.error}
          </p>
        )}
        <p className="w-full text-xs text-[var(--s-muted)]">Please make sure the person is happy for us to call them.</p>
      </div>
    </form>
  );
}

function Caption({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 border-t border-[var(--s-border)] pt-4 text-[11px] font-extrabold tracking-[0.08em] text-[var(--s-muted)] uppercase sm:col-span-2">{children}</p>
  );
}

function Field({ label, children, className = "", htmlFor, hint }: { label: string; children: React.ReactNode; className?: string; htmlFor?: string; hint?: string }) {
  const hintEl = hint ? <span className="mt-1 block text-xs text-[var(--s-muted)]">{hint}</span> : null;
  // A wrapping <label> would re-click a Dropdown's trigger when an option inside it is picked.
  if (htmlFor) {
    return (
      <div className={className}>
        <label htmlFor={htmlFor} className="label">
          {label}
        </label>
        {children}
        {hintEl}
      </div>
    );
  }
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
      {hintEl}
    </label>
  );
}
