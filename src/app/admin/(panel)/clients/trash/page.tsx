import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { clientScope } from "@/lib/crm";
import { db, likeEscape } from "@/lib/db";
import { clientDesk, deskLabel } from "@/lib/desks";
import { displayPhone, normalizeIndianPhone } from "@/lib/format";
import { stageLabel, stageMap } from "@/lib/lead-stages";
import { Empty, PageHeader, Pagination, pageFrom } from "@/components/admin/ui";
import type { Client } from "@/lib/types";
import { TrashTable, type TrashRow } from "./TrashTable";

export const metadata: Metadata = { title: "Trash" };

const PER_PAGE = 50;

type Row = Pick<Client, "id" | "name" | "phone" | "type" | "desk" | "listing_type" | "status" | "deleted_at"> & {
  deleted_by_name: string | null;
  agent_name: string | null;
};

// Leads → Trash (feature: trash): leads moved to Trash, newest first. Kept until restored or emptied.
// Admins restore them or delete them for good; the daily cron removes the older ones.
export default async function TrashPage({ searchParams }: PageProps<"/admin/clients/trash">) {
  const staff = await requireAdmin();
  await connection();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const page = pageFrom(sp.page);

  const scope = clientScope(staff, { includeDeleted: true });
  const where = ["c.deleted_at IS NOT NULL", scope.sql];
  const values: unknown[] = [...scope.values];
  if (q) {
    const like = `%${likeEscape(q)}%`;
    const phone = normalizeIndianPhone(q);
    where.push("(c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?)");
    values.push(like, phone ? `%${phone}%` : like, like);
  }
  const [total, rows, stages] = await Promise.all([
    db.count(`SELECT COUNT(*) FROM clients c WHERE ${where.join(" AND ")}`, values),
    db.all<Row>(
      `SELECT c.id, c.name, c.phone, c.type, c.desk, c.listing_type, c.status, c.deleted_at,
              d.name AS deleted_by_name, u.name AS agent_name
         FROM clients c LEFT JOIN users d ON d.id = c.deleted_by LEFT JOIN users u ON u.id = c.assigned_to
        WHERE ${where.join(" AND ")}
        ORDER BY c.deleted_at DESC LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`,
      values,
    ),
    stageMap(),
  ]);

  const list: TrashRow[] = rows.map((c) => {
    const desk = clientDesk(c);
    return {
      id: c.id,
      name: c.name,
      phone: displayPhone(c.phone),
      desk: deskLabel(desk),
      stage: stageLabel(stages[desk], c.status),
      agent: c.agent_name,
      deletedBy: c.deleted_by_name,
      deletedAt: c.deleted_at,
    };
  });
  const href = (p: number) => `/admin/clients/trash?${new URLSearchParams({ ...(q ? { q } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`;

  return (
    <>
      <PageHeader
        title="Trash"
        description="Leads moved to Trash stay here until you restore them or delete them for good (Empty trash). Restore one to put it back on its desk."
        actions={
          <Link href="/admin/clients" className="btn-secondary">
            Back to clients
          </Link>
        }
      />
      <form className="card mb-5 flex flex-wrap items-center gap-2.5 p-3 sm:p-4">
        <input name="q" defaultValue={q} placeholder="Search name, phone, email" className="input min-w-0 flex-1 sm:max-w-sm" />
        <button className="btn-primary px-5">Search</button>
        {q && (
          <Link href="/admin/clients/trash" className="text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
            Clear
          </Link>
        )}
      </form>
      {list.length ? (
        <>
          <TrashTable rows={list} total={total} />
          <Pagination page={page} perPage={PER_PAGE} total={total} href={href} />
        </>
      ) : (
        <Empty>{q ? "No lead in Trash matches that search." : "Trash is empty."}</Empty>
      )}
    </>
  );
}
