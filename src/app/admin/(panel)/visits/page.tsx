import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientScope } from "@/lib/crm";
import { activeDesk } from "@/lib/desks-server";
import { clientDeskFilter, deskLabel } from "@/lib/desks";
import { displayPhone, formatDateTime } from "@/lib/format";
import { istInputValue, nowMs } from "@/lib/time";
import { VISIT_OUTCOMES, VISIT_STATUS, outcomeLabel, type LeadVisitOutcome, type LeadVisitStatus } from "@/lib/lead-visit-constants";
import { Empty, PageHeader, Pagination, Table, Tabs, pageFrom } from "@/components/admin/ui";
import { Dropdown } from "@/components/Dropdown";
import { DatePicker } from "@/components/DatePicker";
import { cancelVisit, completeVisit, confirmVisit, markNoShow } from "../../visit-actions";

export const metadata: Metadata = { title: "Site visits" };

// Leads → Site visits: buyers and tenants going to see a property. (The auditor's check of
// a property is the Site audit, under For sale / For rent.)

type Row = {
  id: string;
  client_id: string;
  client_name: string;
  client_phone: string;
  property_id: string | null;
  reference_no: string | null;
  title: string | null;
  scheduled_at: string;
  status: LeadVisitStatus;
  outcome: LeadVisitOutcome | null;
  notes: string | null;
  agent_name: string | null;
};

const TABS = [
  { key: "requested", label: "To confirm", where: "v.status = 'requested'", order: "v.scheduled_at ASC" },
  { key: "upcoming", label: "Upcoming", where: "v.status = 'confirmed'", order: "v.scheduled_at ASC" },
  { key: "done", label: "Done", where: "v.status IN ('done', 'no_show')", order: "v.scheduled_at DESC" },
  { key: "cancelled", label: "Cancelled", where: "v.status = 'cancelled'", order: "v.scheduled_at DESC" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const PER_PAGE = 50;

export default async function LeadVisitsPage({ searchParams }: PageProps<"/admin/visits">) {
  const staff = await requireStaff();
  await connection();
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === sp.tab) ?? TABS[0];
  const page = pageFrom(sp.page);
  const now = nowMs();
  // Admins: the sidebar's Sale / Rent / All switch narrows the visits by the lead's desk
  // (like the Leads list). Agents see their own leads' visits on any desk.
  const desk = staff.role === "admin" ? await activeDesk(staff) : null;
  const base = clientScope(staff);
  const onDesk = clientDeskFilter(desk, "c");
  const scope = { sql: `${base.sql} AND ${onDesk.sql}`, values: [...base.values, ...onDesk.values] };

  const FROM = `FROM lead_visits v JOIN clients c ON c.id = v.client_id
    LEFT JOIN properties p ON p.id = v.property_id LEFT JOIN users a ON a.id = v.assigned_to
    WHERE ${scope.sql}`;
  const [counts, rows] = await Promise.all([
    db.one<Record<TabKey, number | null>>(`SELECT ${TABS.map((t) => `SUM(${t.where}) AS ${t.key}`).join(", ")} ${FROM}`, scope.values),
    db.all<Row>(
      `SELECT v.id, v.client_id, c.name AS client_name, c.phone AS client_phone, v.property_id, p.reference_no, p.title,
              v.scheduled_at, v.status, v.outcome, v.notes, a.name AS agent_name
         ${FROM} AND ${tab.where} ORDER BY ${tab.order} LIMIT ? OFFSET ?`,
      [...scope.values, PER_PAGE, (page - 1) * PER_PAGE],
    ),
  ]);
  const href = (key: TabKey, pg = 1) => `/admin/visits?${new URLSearchParams({ tab: key, ...(pg > 1 ? { page: String(pg) } : {}) })}`;

  return (
    <>
      <PageHeader
        title="Site visits"
        description={`Buyers and tenants going to see a property${desk ? ` (${deskLabel(desk).toLowerCase()} leads)` : ""}. Visit times picked on the website arrive here to confirm; book more from a lead's page.`}
      />
      <Tabs active={tab.key} tabs={TABS.map((t) => ({ key: t.key, label: t.label, href: href(t.key), count: Number(counts?.[t.key] ?? 0) }))} />
      {rows.length ? (
        <Table>
          <thead>
            <tr>
              <th>When</th>
              <th>Client</th>
              <th>Property</th>
              <th>Status</th>
              <th className="w-[22rem]">Next step</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v) => {
              const past = new Date(v.scheduled_at).getTime() < now;
              return (
                <tr key={v.id} className="align-top">
                  <td className="whitespace-nowrap">
                    <span className="font-semibold">{formatDateTime(v.scheduled_at)}</span>
                    {v.status === "confirmed" && past && <span className="mt-0.5 block text-xs font-bold text-[var(--s-late)]">Needs the outcome</span>}
                    {v.agent_name && <span className="block text-xs text-[var(--s-muted)]">{v.agent_name}</span>}
                  </td>
                  <td>
                    <Link href={`/admin/clients/${v.client_id}`} className="font-semibold hover:text-[var(--brand)]">
                      {v.client_name}
                    </Link>
                    <a href={`tel:+${v.client_phone}`} className="block text-xs text-[var(--s-muted)] tabular-nums hover:text-[var(--brand)]">
                      {displayPhone(v.client_phone)}
                    </a>
                  </td>
                  <td className="max-w-56">
                    {v.property_id && v.reference_no ? (
                      <>
                        <Link href={`/properties/${v.reference_no}`} target="_blank" className="font-mono text-xs font-semibold text-[var(--brand)] hover:underline">
                          {v.reference_no} ↗
                        </Link>
                        <span className="block truncate text-xs text-[var(--s-muted)]">{v.title}</span>
                      </>
                    ) : (
                      <span className="text-[var(--s-muted)]">—</span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${VISIT_STATUS[v.status].cls}`}>{VISIT_STATUS[v.status].label}</span>
                    {v.outcome && <span className="mt-1 block text-xs font-semibold">{outcomeLabel(v.outcome)}</span>}
                    {v.notes && <span className="mt-0.5 block max-w-48 truncate text-xs text-[var(--s-muted)]" title={v.notes}>{v.notes}</span>}
                  </td>
                  <td>
                    {v.status === "requested" && (
                      <div className="space-y-2">
                        <form action={confirmVisit.bind(null, v.id)} className="flex flex-wrap items-center gap-2">
                          <DatePicker name="scheduled_at" withTime defaultValue={istInputValue(v.scheduled_at)} className="min-w-0 flex-1" />
                          <button className="btn-primary px-3 py-1.5 text-xs">Confirm</button>
                        </form>
                        <form action={cancelVisit.bind(null, v.id)}>
                          <button className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-late)]">Cancel request</button>
                        </form>
                      </div>
                    )}
                    {v.status === "confirmed" && (
                      <div className="space-y-2">
                        <form action={completeVisit.bind(null, v.id)} className="space-y-2">
                          <Dropdown name="outcome" label="How did it go?" variant="field" placeholder="How did it go?" required options={VISIT_OUTCOMES} />
                          <input name="notes" maxLength={2000} placeholder="Notes (optional)" className="input text-sm" />
                          <button className="btn-primary px-3 py-1.5 text-xs">Mark visited</button>
                        </form>
                        <div className="flex gap-3">
                          <form action={markNoShow.bind(null, v.id)}>
                            <button className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">No-show</button>
                          </form>
                          <form action={cancelVisit.bind(null, v.id)}>
                            <button className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-late)]">Cancel</button>
                          </form>
                        </div>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      ) : (
        <Empty>{tab.key === "requested" ? "No visit requests waiting. Buyers can pick a visit time when they enquire." : "Nothing here."}</Empty>
      )}
      <Pagination page={page} perPage={PER_PAGE} total={Number(counts?.[tab.key] ?? 0)} href={(pg) => href(tab.key, pg)} />
    </>
  );
}
