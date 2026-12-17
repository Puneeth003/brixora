import Link from "next/link";
import { connection } from "next/server";
import type { Staff } from "@/lib/auth";
import { autoAssignOn } from "@/lib/assign";
import { db } from "@/lib/db";
import { clientDesk, clientDeskFilter, deskLabel, DESKS, type Desk } from "@/lib/desks";
import { displayPhone } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { requirementSummary } from "@/components/crm/ClientBadges";
import type { Client } from "@/lib/types";
import { QueueAssignForm, RetryAutoAssignButton } from "./QueueForms";

// "Unassigned leads" safety queue on the clients page (feature: assign): open leads on
// the active desk that nobody holds (e.g. no one is on that desk). Admins only.

const SHOW = 8;

type Row = Pick<Client, "id" | "name" | "phone" | "type" | "desk" | "listing_type" | "bedrooms" | "budget_min" | "budget_max" | "localities" | "created_at" | "broker_id">;

function waited(ms: number) {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${Math.max(1, m)}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function unassignedBase(desk: Desk | null) {
  const filter = clientDeskFilter(desk, "c");
  return { sql: `FROM clients c WHERE c.assigned_to IS NULL AND c.status NOT IN ('won', 'lost') AND c.deleted_at IS NULL AND ${filter.sql}`, values: filter.values };
}

/** Open leads with no agent (the Leads page's "Unassigned" button). Admins only; 0 for others. */
export async function unassignedCount(staff: Staff, desk: Desk | null) {
  if (staff.role !== "admin") return 0;
  const base = unassignedBase(desk);
  return db.count(`SELECT COUNT(*) ${base.sql}`, base.values);
}

/** The unassigned leads queue. `inPopup`: shown inside the Leads page's popup, without its own card. */
export async function UnassignedLeads({ staff, desk, inPopup = false }: { staff: Staff; desk: Desk | null; inPopup?: boolean }) {
  if (staff.role !== "admin") return null;
  await connection();
  const { sql: base, values } = unassignedBase(desk);
  const total = await db.count(`SELECT COUNT(*) ${base}`, values);
  if (!total) return inPopup ? <p className="py-6 text-center text-sm text-[var(--s-muted)]">Every open lead has an agent. Nothing to assign.</p> : null;

  const [rows, people, autoOn] = await Promise.all([
    db.all<Row>(
      `SELECT c.id, c.name, c.phone, c.type, c.desk, c.listing_type, c.bedrooms, c.budget_min, c.budget_max, c.localities, c.created_at, c.broker_id ${base}
        ORDER BY c.created_at ASC LIMIT ${SHOW}`,
      values,
    ),
    // Who can take a lead: in-house agents and admins (never channel partners or auditors).
    db.all<{ id: string; name: string | null; email: string | null; role: string; desk: Desk | null }>(
      `SELECT id, name, email, role, desk FROM users
        WHERE is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type = 'agent')
        ORDER BY role DESC, name`,
    ),
    autoAssignOn(),
  ]);
  const now = nowMs();
  const onDesk = (d: Desk) => people.filter((p) => p.role === "agent" && p.desk === d).length;
  const emptyDesks = (desk ? [desk] : DESKS.map((d) => d.value)).filter((d) => !onDesk(d));

  const options = people.map((p) => ({
    value: p.id,
    label: p.name ?? p.email ?? "Staff",
    hint: p.role === "admin" ? "Admin" : p.desk ? deskLabel(p.desk) : "No desk",
  }));

  const reason = !autoOn
    ? "Automatic assignment is switched off in Automations → Lead routing, so new leads wait here."
    : emptyDesks.length
      ? `No agent is on the ${emptyDesks.map((d) => deskLabel(d)).join(", ")} yet, so those leads can't be assigned automatically. Give an agent a desk on their staff page, or assign by hand.`
      : "These leads arrived before anyone could take them. Try the round-robin again, or assign by hand.";

  return (
    <section className={inPopup ? "" : "card mb-5 border border-amber-200 p-4 sm:p-5"} aria-labelledby="unassigned-leads-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="unassigned-leads-heading" className="flex items-center gap-2 text-base font-extrabold text-[var(--s-text)]">
            Unassigned leads
            <span className="badge bg-amber-100 text-amber-800">{total}</span>
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-[var(--s-muted)]">{reason}</p>
        </div>
        {autoOn && <RetryAutoAssignButton desk={desk} />}
      </div>

      <ul className="mt-4 divide-y divide-[var(--s-border)]">
        {rows.map((c) => {
          const d = clientDesk(c);
          const age = now - new Date(c.created_at).getTime();
          return (
            <li key={c.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/admin/clients/${c.id}`} className="font-bold text-[var(--s-text)] hover:text-[var(--brand)]">
                    {c.name}
                  </Link>
                  <span className="badge bg-zinc-100 text-zinc-700">{deskLabel(d)}</span>
                  {c.broker_id && <span className="badge bg-sky-50 text-sky-700">Partner lead</span>}
                  <span className={`text-xs font-bold ${age > 2 * 3_600_000 ? "text-[var(--s-late)]" : "text-[var(--s-muted)]"}`}>Waiting {waited(age)}</span>
                </div>
                <p className="mt-0.5 truncate text-xs text-[var(--s-muted)]">
                  {displayPhone(c.phone)} · {requirementSummary(c)}
                </p>
              </div>
              <QueueAssignForm clientId={c.id} options={options} />
            </li>
          );
        })}
      </ul>
      {total > rows.length && (
        <p className="mt-2 text-xs text-[var(--s-muted)]">
          Showing the {rows.length} oldest of {total}.{" "}
          <Link href="/admin/clients?agent=none" className="font-bold text-[var(--brand)] hover:underline">
            See all unassigned
          </Link>
        </p>
      )}
    </section>
  );
}
