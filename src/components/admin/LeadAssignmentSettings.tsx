import { requireAdmin } from "@/lib/auth";
import { autoAssignOn } from "@/lib/assign";
import { db } from "@/lib/db";
import { DESKS, type Desk } from "@/lib/desks";
import { AutoAssignSwitch } from "@/components/crm/assign/AutoAssignSwitch";

// Automations → Lead routing card (feature: assign): the "Assign new leads automatically"
// switch (app_config auto_assign_leads, '1' = on). Admin only.

export async function LeadAssignmentSettings() {
  await requireAdmin();
  const [on, desks] = await Promise.all([
    autoAssignOn(),
    db.all<{ desk: Desk; n: number }>(
      `SELECT desk, COUNT(*) AS n FROM users
        WHERE is_active = 1 AND role = 'agent' AND desk IS NOT NULL AND (agent_type IS NULL OR agent_type = 'agent')
        GROUP BY desk`,
    ),
  ]);
  const count = (d: Desk) => Number(desks.find((r) => r.desk === d)?.n ?? 0);

  return (
    <section className="card p-6 sm:p-7">
      <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">Lead assignment</h2>
      <p className="mt-1 text-sm text-[var(--s-muted)]">
        New website enquiries, requirements and partner leads go to the right desk and, when this is on, to the next agent on that desk in turn (whoever has the
        fewest open clients). A first callback is planned 2 hours out.
      </p>
      <div className="mt-5">
        <AutoAssignSwitch on={on} />
        <ul className="mt-4 grid gap-2 sm:grid-cols-3">
          {DESKS.map((d) => {
            const n = count(d.value);
            return (
              <li key={d.value} className="rounded-xl border border-[var(--s-border)] px-3 py-2.5">
                <p className="text-sm font-bold text-[var(--s-text)]">{d.label}</p>
                <p className={`text-xs ${n ? "text-[var(--s-muted)]" : "font-bold text-amber-700"}`}>
                  {n ? `${n} agent${n === 1 ? "" : "s"} taking leads` : "No one yet: leads wait in Unassigned"}
                </p>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs text-[var(--s-muted)]">Set each agent&apos;s desk on their staff page. Channel partners and auditors never get leads automatically.</p>
      </div>
    </section>
  );
}
