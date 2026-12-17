import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { deskLabel, ownerSideDeskFilter } from "@/lib/desks";
import { activeDesk } from "@/lib/desks-server";
import { db, likeEscape } from "@/lib/db";
import { AddPropertyButtons } from "@/components/admin/AddPropertyButtons";
import { Empty, PageHeader, Pagination, Tabs, pageFrom } from "@/components/admin/ui";
import { PROPERTY_ROW_SELECT, PropertyTable, type PropertyRow } from "@/components/admin/PropertyTable";
import { SortSelect } from "@/components/admin/SortSelect";
import { sortKey, sortSql } from "@/components/admin/property-sorts";

export const metadata: Metadata = { title: "Submissions" };

// The two-step approval as simple stages: new → site audit booked → pending final approval.
const IN_REVIEW = "p.status IN ('pending', 'under_review')";
const HAD_ISSUES = "EXISTS (SELECT 1 FROM site_verifications v WHERE v.property_id = p.id AND v.status = 'completed' AND v.result = 'issues')";
const VISIT_BOOKED = "EXISTS (SELECT 1 FROM site_verifications v WHERE v.property_id = p.id AND v.status = 'scheduled')";
const NOT_AUDITED = `${IN_REVIEW} AND p.verified_at IS NULL AND NOT ${HAD_ISSUES}`;

const TABS = [
  { key: "new", label: "New", where: `${NOT_AUDITED} AND NOT ${VISIT_BOOKED}`, order: "ASC" },
  { key: "audit", label: "Site audit", where: `${NOT_AUDITED} AND ${VISIT_BOOKED}`, order: "ASC" },
  { key: "approval", label: "Pending approval", where: `${IN_REVIEW} AND p.verified_at IS NOT NULL`, order: "ASC" },
  { key: "issues", label: "List", where: `${IN_REVIEW} AND p.verified_at IS NULL AND ${HAD_ISSUES}`, order: "ASC" },
  { key: "rejected", label: "Rejected", where: "p.status = 'rejected'", order: "DESC" },
  { key: "all", label: "All", where: `(${IN_REVIEW} OR p.status = 'rejected')`, order: "DESC" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const PER_PAGE = 50;

export default async function SubmissionsPage({ searchParams }: PageProps<"/admin/submissions">) {
  const staff = await requireAdmin();
  const sp = await searchParams;
  // Sale desk: sale submissions; rent desk: rent ones; the buy desk has none.
  const desk = await activeDesk(staff);
  const onDesk = ownerSideDeskFilter(desk, "p");
  const tab = TABS.find((t) => t.key === sp.tab) ?? TABS[0];
  const page = pageFrom(sp.page);
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const sort = sortKey(sp.sort);

  const search: string[] = [onDesk.sql, "p.deleted_at IS NULL"];
  const values: unknown[] = [...onDesk.values];
  if (q) {
    const like = `%${likeEscape(q)}%`;
    const digits = q.replace(/\D/g, "");
    search.push(`(p.title LIKE ? OR p.reference_no LIKE ? OR p.locality LIKE ? OR u.name LIKE ?${digits.length >= 4 ? " OR u.phone LIKE ?" : ""})`);
    values.push(like, like, like, like, ...(digits.length >= 4 ? [`%${digits}%`] : []));
  }
  const and = search.length ? ` AND ${search.join(" AND ")}` : "";

  const [counts, rows] = await Promise.all([
    db.one<Record<TabKey, number>>(
      `SELECT ${TABS.map((t) => `SUM(${t.where}) AS \`${t.key}\``).join(", ")} FROM properties p LEFT JOIN users u ON u.id = p.owner_id WHERE 1 = 1${and}`,
      values,
    ),
    db.all<PropertyRow>(`${PROPERTY_ROW_SELECT} WHERE ${tab.where}${and} ORDER BY ${sortSql(sort, `p.submitted_at ${tab.order}`)} LIMIT ? OFFSET ?`, [
      ...values,
      PER_PAGE,
      (page - 1) * PER_PAGE,
    ]),
  ]);
  const href = (key: TabKey, pg = 1) =>
    `/admin/submissions?${new URLSearchParams({ tab: key, ...(q ? { q } : {}), ...(sort ? { sort } : {}), ...(pg > 1 ? { page: String(pg) } : {}) })}`;

  return (
    <>
      <PageHeader
        title="Submissions"
        eyebrow={desk ? deskLabel(desk) : undefined}
        description="New → Site audit (visit booked) → Pending approval. The auditor verifies on site, then a different admin gives the final approval."
        actions={
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <form className="flex w-full gap-2 sm:w-auto">
            {sort && <input type="hidden" name="sort" value={sort} />}
            <input type="hidden" name="tab" value={tab.key} />
            <input name="q" defaultValue={q} placeholder="Search ref, title, locality, owner" className="input w-full sm:w-72" />
            <button className="btn-secondary">Search</button>
          </form>
            <AddPropertyButtons desk={desk} />
          </div>
        }
      />
      <Tabs
        active={tab.key}
        tabs={TABS.map((t) => ({ key: t.key, label: t.label, href: href(t.key), count: Number(counts?.[t.key] ?? 0) }))}
        end={
          <form>
            <input type="hidden" name="tab" value={tab.key} />
            {q && <input type="hidden" name="q" value={q} />}
            <SortSelect value={sort} defaultLabel={tab.order === "DESC" ? "Newest first" : "Oldest first"} />
          </form>
        }
      />
      {rows.length ? (
        <PropertyTable rows={rows} />
      ) : (
        <Empty>
          {desk === "buy"
            ? "The buy desk has no owner submissions. Switch to the sale or rent desk to review them."
            : q
              ? `Nothing matches “${q}”.`
              : "Nothing here."}
        </Empty>
      )}
      <Pagination page={page} perPage={PER_PAGE} total={Number(counts?.[tab.key] ?? 0)} href={(pg) => href(tab.key, pg)} />
    </>
  );
}
