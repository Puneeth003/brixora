import Link from "next/link";
import type { Staff } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { fromNow, istInputValue } from "@/lib/time";
import { VISIT_STATUS, outcomeLabel, type LeadVisitOutcome, type LeadVisitStatus } from "@/lib/lead-visit-constants";
import { BookVisitForm } from "./BookVisitForm";

/** A lead's site visits (newest first) and a form to book one. The caller has already checked access. */
export async function ClientVisits({ clientId }: { clientId: string; staff: Staff }) {
  const visits = await db.all<{ id: string; scheduled_at: string; status: LeadVisitStatus; outcome: LeadVisitOutcome | null; reference_no: string | null }>(
    `SELECT v.id, v.scheduled_at, v.status, v.outcome, p.reference_no
       FROM lead_visits v LEFT JOIN properties p ON p.id = v.property_id
      WHERE v.client_id = ? ORDER BY v.scheduled_at DESC LIMIT 20`,
    [clientId],
  );
  // Default: tomorrow at 11:00 India time.
  const defaultWhen = `${istInputValue(fromNow(86_400_000).toISOString()).slice(0, 10)}T11:00`;
  return (
    <section id="visits" className="card scroll-mt-24 space-y-4 p-6 text-sm">
      <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
        Site visits
        {visits.length > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold">{visits.length}</span>}
      </h2>
      {visits.length ? (
        <ul className="space-y-1">
          {visits.map((v) => (
            <li key={v.id} className="flex items-start justify-between gap-2 rounded-xl px-3 py-2 hover:bg-[var(--s-hover)]">
              <span className="min-w-0">
                <span className="block font-semibold">{formatDateTime(v.scheduled_at)}</span>
                <span className="block text-xs text-[var(--s-muted)]">
                  {v.reference_no ?? "—"}
                  {v.outcome && ` · ${outcomeLabel(v.outcome)}`}
                </span>
              </span>
              <span className={`badge shrink-0 ${VISIT_STATUS[v.status].cls}`}>{VISIT_STATUS[v.status].label}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[var(--s-muted)]">No visits yet.</p>
      )}
      {visits.some((v) => v.status === "requested" || v.status === "confirmed") && (
        <Link href="/admin/visits" className="block text-xs font-bold text-[var(--brand)] hover:underline">
          Confirm or record outcomes in Site visits →
        </Link>
      )}
      <BookVisitForm clientId={clientId} defaultWhen={defaultWhen} />
    </section>
  );
}
