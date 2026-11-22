"use client";

import { useActionState } from "react";
import { bookVisit } from "@/app/admin/visit-actions";
import { DatePicker } from "@/components/DatePicker";

/** Book a site visit for this lead: a live listing's reference and a time. */
export function BookVisitForm({ clientId, defaultWhen }: { clientId: string; defaultWhen: string }) {
  const [state, action, pending] = useActionState(bookVisit, null);
  return (
    <form action={action} className="space-y-2 border-t border-[var(--s-border)] pt-4">
      <input type="hidden" name="client_id" value={clientId} />
      <p className="text-xs font-bold tracking-wider text-[var(--s-muted)] uppercase">Book a visit</p>
      <input name="property_ref" required placeholder="Listing ref, e.g. BRX-2026-0012" className="input font-mono text-sm uppercase" autoComplete="off" />
      <DatePicker name="scheduled_at" withTime required defaultValue={defaultWhen} />
      {state && <p className={`text-sm font-medium ${state.ok ? "text-brand-700" : "text-[var(--s-late)]"}`}>{state.ok ? state.message : state.error}</p>}
      <button className="btn-primary w-full" disabled={pending}>
        {pending ? "Booking…" : "Book visit"}
      </button>
    </form>
  );
}
