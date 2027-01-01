"use client";

import { useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { saveFormProfile } from "@/app/admin/routing-actions";
import { PROPERTY_CATEGORIES } from "@/lib/routing-types";
import type { ActionState } from "@/lib/types";
import { Status } from "./RoutingRules";
import type { FormProfileView } from "./view-types";

// Automations → Lead routing → Facebook forms: every Facebook / Instagram lead form that has
// sent a lead, with what kind of lead it brings. Answers in the form itself (e.g. "Buy or
// rent?") still win; these fill in what the form doesn't ask. Saves on each change.

const CATEGORY = [{ value: "", label: "Work it out from the answers" }, ...PROPERTY_CATEGORIES];
const LISTING = [
  { value: "", label: "Work it out from the answers" },
  { value: "sale", label: "Buy / sell" },
  { value: "rent", label: "Rent" },
];
const CLIENT = [
  { value: "", label: "Work it out from the answers" },
  { value: "buyer", label: "Buyer" },
  { value: "tenant", label: "Tenant" },
  { value: "seller", label: "Seller (owner selling)" },
  { value: "landlord", label: "Landlord (owner renting out)" },
  { value: "investor", label: "Investor" },
];

export function FormProfiles({ forms }: { forms: FormProfileView[] }) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-xl font-extrabold tracking-tight text-[var(--s-text)]">Facebook and Instagram forms</h2>
        <p className="text-sm text-[var(--s-muted)]">
          Say what each form brings in, e.g. &ldquo;Commercial · Rent&rdquo;. New leads from it get that category and type, so rules like &ldquo;Property category is
          Commercial&rdquo; catch them. A form appears here after its first lead.
        </p>
      </div>
      {forms.length ? (
        <ul className="card divide-y divide-[var(--s-border)] p-0">
          {forms.map((f) => (
            <FormRow key={f.id} form={f} />
          ))}
        </ul>
      ) : (
        <div className="card p-6 text-sm text-[var(--s-muted)]">No Facebook or Instagram form has sent a lead yet. Connect one under Lead sources.</div>
      )}
    </section>
  );
}

function FormRow({ form }: { form: FormProfileView }) {
  const [values, setValues] = useState({ category: form.category, listingType: form.listingType, clientType: form.clientType });
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();

  function change(key: keyof typeof values, v: string) {
    const next = { ...values, [key]: v };
    setValues(next);
    start(async () => setState(await saveFormProfile({ id: form.id, ...next })));
  }

  return (
    <li className={`grid gap-3 px-4 py-4 sm:px-5 lg:grid-cols-[1fr_repeat(3,minmax(0,12rem))] lg:items-center ${pending ? "opacity-70" : ""}`}>
      <div className="min-w-0">
        <p className="truncate font-bold text-[var(--s-text)]">{form.formName || `Form ${form.formId}`}</p>
        <p className="text-xs text-[var(--s-muted)]">
          {form.integration} · {form.leads} {form.leads === 1 ? "lead" : "leads"}
          {form.lastSeen ? ` · last ${form.lastSeen}` : ""}
        </p>
        <div className="mt-1">
          <Status state={state} />
        </div>
      </div>
      <Dropdown label="Category" value={values.category} onChange={(v) => change("category", v)} options={CATEGORY} />
      <Dropdown label="Buy or rent" value={values.listingType} onChange={(v) => change("listingType", v)} options={LISTING} />
      <Dropdown label="Client type" value={values.clientType} onChange={(v) => change("clientType", v)} options={CLIENT} />
    </li>
  );
}
