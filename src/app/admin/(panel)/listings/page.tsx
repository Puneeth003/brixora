import type { Metadata } from "next";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { deskLabel, propertyDeskFilter } from "@/lib/desks";
import { activeDesk } from "@/lib/desks-server";
import { daysFromNowIso } from "@/lib/time";
import { db, likeEscape } from "@/lib/db";
import { AddPropertyButtons } from "@/components/admin/AddPropertyButtons";
import { Empty, PageHeader, Pagination, Tabs, pageFrom } from "@/components/admin/ui";
import { PROPERTY_ROW_SELECT, PropertyTable, type PropertyRow } from "@/components/admin/PropertyTable";
import { SortSelect } from "@/components/admin/SortSelect";
import { sortKey, sortSql } from "@/components/admin/property-sorts";

export const metadata: Metadata = { title: "Listings" };

const TABS = [
  { key: "approved", label: "Live" },
  { key: "reaudit", label: "Live, needs re-audit" },
  { key: "skipped", label: "Live, audit skipped" },
  { key: "expiring", label: "Expiring soon" },
  { key: "sold_pending", label: "Sold / rented – pending" },
  { key: "sold", label: "Sold / rented out" },
  { key: "expired", label: "Expired" },
  { key: "archived", label: "Archived" },
] as const;

/** Sale view says Sold, Rent view Rented out, All both. */
function tabLabel(key: string, label: string, desk: string | null) {
  if (key === "sold") return desk === "rent" ? "Rented out" : desk ? "Sold" : label;
  if (key === "sold_pending") return desk === "rent" ? "Rented out – pending" : desk ? "Sold – pending" : label;
  return label;
}

const PER_PAGE = 50;

export default async function ListingsPage({ searchParams }: PageProps<"/admin/listings">) {
  const staff = await requireAdmin();
  await connection();
  const sp = await searchParams;
  // Sale and buy desks see sale listings; the rent desk rent listings.
  const desk = await activeDesk(staff);
  const onDesk = propertyDeskFilter(desk, "p");
  const active = TABS.find((t) => t.key === sp.tab)?.key ?? "approved";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const page = pageFrom(sp.page);

  // Listings in the bin show only in the Bin.
  const where: string[] = [onDesk.sql, "p.deleted_at IS NULL"];
  const values: unknown[] = [...onDesk.values];
  // Past expires_at is off the website already, even before the expiry job flips the status:
  // such listings count as Expired, not Live.
  const notPastExpiry = "(p.expires_at IS NULL OR p.expires_at > UTC_TIMESTAMP(3))";
  if (active === "expiring") {
    where.push("p.status = 'approved'", notPastExpiry, "p.expires_at <= ?");
    values.push(daysFromNowIso(7));
  } else if (active === "reaudit") {
    // Changed since the site audit (big edit, new photos, price jump): the Verified badge is off.
    where.push("p.status = 'approved'", notPastExpiry, "p.verified_at IS NULL", "p.audit_skipped_at IS NULL");
  } else if (active === "skipped") {
    // An admin approved it without the site visit on purpose.
    where.push("p.status = 'approved'", notPastExpiry, "p.verified_at IS NULL", "p.audit_skipped_at IS NOT NULL");
  } else if (active === "approved") {
    where.push("p.status = 'approved'", notPastExpiry);
  } else if (active === "expired") {
    where.push("(p.status = 'expired' OR (p.status = 'approved' AND p.expires_at <= UTC_TIMESTAMP(3)))");
  } else {
    where.push("p.status = ?");
    values.push(active);
  }
  if (q) {
    const like = `%${likeEscape(q)}%`;
    const digits = q.replace(/\D/g, "");
    where.push(`(p.title LIKE ? OR p.reference_no LIKE ? OR p.locality LIKE ? OR u.name LIKE ?${digits.length >= 4 ? " OR u.phone LIKE ?" : ""})`);
    values.push(like, like, like, like, ...(digits.length >= 4 ? [`%${digits}%`] : []));
  }
  const sort = sortKey(sp.sort);
  const defaultOrder = active === "expiring" ? "p.expires_at ASC" : active === "approved" ? "p.approved_at DESC" : "p.updated_at DESC";
  const defaultLabel = active === "expiring" ? "Expiring soonest" : active === "approved" ? "Recently approved" : "Recently updated";
  const order = sortSql(sort, defaultOrder);
  const [total, rows] = await Promise.all([
    db.count(`SELECT COUNT(*) FROM properties p LEFT JOIN users u ON u.id = p.owner_id WHERE ${where.join(" AND ")}`, values),
    db.all<PropertyRow>(`${PROPERTY_ROW_SELECT} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`, [...values, PER_PAGE, (page - 1) * PER_PAGE]),
  ]);
  const href = (pg: number) => `/admin/listings?${new URLSearchParams({ tab: active, ...(q ? { q } : {}), ...(sort ? { sort } : {}), ...(pg > 1 ? { page: String(pg) } : {}) })}`;

  return (
    <>
      <PageHeader
        title={desk === "rent" ? "Rent listings" : desk ? "Sale listings" : "Listings"}
        eyebrow={desk ? deskLabel(desk) : undefined}
        actions={
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <form className="flex w-full gap-2 sm:w-auto">
            {sort && <input type="hidden" name="sort" value={sort} />}
            <input type="hidden" name="tab" value={active} />
            <input name="q" defaultValue={q} placeholder="Search ref, title, locality, owner" className="input w-full sm:w-72" />
            <button className="btn-secondary">Search</button>
          </form>
            <AddPropertyButtons desk={desk} />
          </div>
        }
      />
      {typeof sp.removed === "string" && (
        <p className="mb-4 rounded-2xl bg-[var(--s-brand-soft)] px-4 py-3 text-sm font-semibold text-[var(--brand)]">
          {sp.removed} was deleted permanently.
        </p>
      )}
      <Tabs
        active={active}
        tabs={TABS.map((t) => ({ key: t.key, label: tabLabel(t.key, t.label, desk), href: `/admin/listings?tab=${t.key}${sort ? `&sort=${sort}` : ""}` }))}
        end={
          <form>
            <input type="hidden" name="tab" value={active} />
            {q && <input type="hidden" name="q" value={q} />}
            <SortSelect value={sort} defaultLabel={defaultLabel} />
          </form>
        }
      />
      {rows.length ? (
        <>
          <h2 className="mb-3 flex items-center gap-2 text-xl font-extrabold tracking-tight">
            {q ? `Results for “${q}”` : tabLabel(active, TABS.find((t) => t.key === active)!.label, desk)}
            <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold">{total}</span>
          </h2>
          <PropertyTable rows={rows} actions dateField={active === "approved" || active === "expiring" || active === "expired" ? "expires_at" : "approved_at"} />
        </>
      ) : (
        <Empty>No listings.</Empty>
      )}
      <Pagination page={page} perPage={PER_PAGE} total={total} href={href} />
    </>
  );
}
