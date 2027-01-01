import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { deskLabel, type Desk } from "@/lib/desks";
import { allSources } from "@/lib/lead-sources";
import { wants } from "@/lib/lead-routing";
import { staffName } from "@/lib/teams";
import { nowMs } from "@/lib/time";
import { PageHeader } from "@/components/admin/ui";
import { TakeOfferButton } from "./TakeOfferButton";

export const metadata: Metadata = { title: "Leads to claim" };

// Leads to claim: leads a routing rule offered to several people at once ("Offer to all:
// first to take it", Automations → Lead routing). Each person sees the open offers made to
// them, with what the lead wants but not their number until they take it. Admins see every
// open offer and the latest outcomes.

type OfferRow = {
  id: string;
  client_id: string;
  expires_at: string;
  created_at: string;
  status: "open" | "claimed" | "expired" | "cancelled";
  outcome: string | null;
  claimed_at: string | null;
  rule_name: string | null;
  c_name: string;
  desk: Desk | null;
  type: string;
  listing_type: string | null;
  bedrooms: number | null;
  budget_max: number | null;
  localities: string | null;
  source: string | null;
  mine: number;
  cb_name: string | null;
  cb_email: string | null;
};

const SELECT = `SELECT o.id, o.client_id, o.expires_at, o.created_at, o.status, o.outcome, o.claimed_at, ar.name AS rule_name,
                       c.name AS c_name, c.desk, c.type, c.listing_type, c.bedrooms, c.budget_max, c.localities, c.source,
                       EXISTS (SELECT 1 FROM lead_offer_recipients x WHERE x.offer_id = o.id AND x.user_id = ?) AS mine,
                       cb.name AS cb_name, cb.email AS cb_email
                  FROM lead_offers o
                  JOIN clients c ON c.id = o.client_id AND c.deleted_at IS NULL
                  LEFT JOIN assignment_rules ar ON ar.id = o.rule_id
                  LEFT JOIN users cb ON cb.id = o.claimed_by`;

const time = (v: string) => new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default async function ClaimsPage() {
  const staff = await requireStaff();
  await connection();
  const isAdmin = staff.role === "admin";

  const [open, recent, recipients, sources] = await Promise.all([
    db
      .all<OfferRow>(
        `${SELECT} WHERE o.status = 'open'${isAdmin ? "" : " AND EXISTS (SELECT 1 FROM lead_offer_recipients r WHERE r.offer_id = o.id AND r.user_id = ?)"} ORDER BY o.expires_at`,
        isAdmin ? [staff.userId] : [staff.userId, staff.userId],
      )
      .catch(() => [] as OfferRow[]),
    isAdmin ? db.all<OfferRow>(`${SELECT} WHERE o.status <> 'open' ORDER BY o.created_at DESC LIMIT 20`, [staff.userId]).catch(() => [] as OfferRow[]) : ([] as OfferRow[]),
    isAdmin
      ? db
          .all<{ offer_id: string; name: string | null; email: string | null }>(
            "SELECT r.offer_id, u.name, u.email FROM lead_offer_recipients r JOIN lead_offers o ON o.id = r.offer_id JOIN users u ON u.id = r.user_id WHERE o.status = 'open'",
          )
          .catch(() => [])
      : [],
    allSources(),
  ]);
  const sourceLabel = (k: string | null) => sources.find((s) => s.key === k)?.label ?? k ?? "";
  // Server render time, used only to say how long an offer has left.
  const now = nowMs();

  return (
    <>
      <PageHeader
        title="Leads to claim"
        description="New leads offered to several people at once. The first to take one owns it: call them straight away."
      />

      {open.length ? (
        <ul className="space-y-3">
          {open.map((o) => {
            const left = Math.max(0, Math.round((new Date(o.expires_at).getTime() - now) / 60000));
            const to = recipients.filter((r) => r.offer_id === o.id).map((r) => staffName(r));
            return (
              <li key={o.id} className="card flex flex-wrap items-center gap-4 p-4 sm:p-5">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-extrabold text-[var(--s-text)]">
                    {isAdmin || !o.mine ? o.c_name : o.c_name.split(/\s+/)[0]}
                    {o.desk && <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">{deskLabel(o.desk)}</span>}
                    <span className={`badge ${left <= 2 ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>{left ? `${left} min left` : "Closing"}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--s-text-2)]">Looking {wants(o)}</p>
                  <p className="mt-0.5 text-xs text-[var(--s-muted)]">
                    {[sourceLabel(o.source), o.rule_name ? `Rule: ${o.rule_name}` : null, `Offered ${time(o.created_at)}`].filter(Boolean).join(" · ")}
                  </p>
                  {isAdmin && to.length > 0 && <p className="mt-1 text-xs text-[var(--s-muted)]">Offered to {to.join(", ")}</p>}
                </div>
                {o.mine ? (
                  <TakeOfferButton offerId={o.id} />
                ) : (
                  isAdmin && (
                    <Link href={`/admin/clients/${o.client_id}`} className="btn-secondary px-3 py-1.5 text-sm">
                      Open lead
                    </Link>
                  )
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="card p-6 text-sm text-[var(--s-muted)]">Nothing waiting. When a routing rule offers a lead to you, it shows here and you get a WhatsApp alert.</div>
      )}

      {isAdmin && recent.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 text-lg font-extrabold tracking-tight text-[var(--s-text)]">Recent offers</h2>
          <ul className="card divide-y divide-[var(--s-border)] p-0">
            {recent.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm sm:px-5">
                <Link href={`/admin/clients/${o.client_id}`} className="font-bold text-[var(--s-text)] hover:underline">
                  {o.c_name}
                </Link>
                <span className="text-[var(--s-muted)]">{time(o.created_at)}</span>
                <span className="ml-auto text-[var(--s-text-2)]">
                  {o.status === "claimed"
                    ? `Taken by ${staffName({ name: o.cb_name, email: o.cb_email })}${o.claimed_at ? ` after ${Math.max(1, Math.round((new Date(o.claimed_at).getTime() - new Date(o.created_at).getTime()) / 60000))} min` : ""}`
                    : o.status === "expired"
                      ? `Nobody took it${o.outcome ? `: ${o.outcome}` : ""}`
                      : `Closed${o.outcome ? `: ${o.outcome}` : ""}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
