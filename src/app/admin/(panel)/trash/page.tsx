import type { Metadata } from "next";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { BIN_DAYS, BIN_GROUPS, BIN_KINDS, binCounts, binItems, daysLeft, kindLabel, purgeExpired, type BinGroup } from "@/lib/bin";
import { formatDate } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { Empty, PageHeader, Table, Tabs } from "@/components/admin/ui";
import { BinRowActions, EmptyBinButton } from "./BinControls";

export const metadata: Metadata = { title: "Bin" };

// The Bin (feature: bin): everything moved to the bin, newest first, by group. It stays
// BIN_DAYS days, then the daily clean-up (and this page, when it opens) deletes it for good.
// Only admins restore or delete for good; agents with the Bin page ticked can look.
export default async function BinPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireAdmin();
  await connection();
  await purgeExpired();
  const sp = await searchParams;
  const group = (BIN_GROUPS.some((g) => g.key === sp.tab) ? sp.tab : "all") as BinGroup | "all";
  const kinds = group === "all" ? null : BIN_KINDS.filter((k) => k.group === group).map((k) => k.kind);
  const [items, counts] = await Promise.all([binItems(kinds), binCounts()]);
  const countOf = (g: BinGroup | "all") =>
    g === "all" ? Object.values(counts).reduce((a, b) => a + b, 0) : BIN_KINDS.filter((k) => k.group === g).reduce((a, k) => a + (counts[k.kind] ?? 0), 0);
  const isAdmin = staff.role === "admin";
  const now = nowMs();
  const groupLabel = BIN_GROUPS.find((g) => g.key === group)!.label.toLowerCase();

  return (
    <>
      <PageHeader
        title="Bin"
        description={`Anything deleted waits here for ${BIN_DAYS} days, then it is deleted for good. ${isAdmin ? "Restore it or delete it for good before then." : "Only an admin can restore it."}`}
        actions={isAdmin && countOf(group) > 0 ? <EmptyBinButton kinds={kinds} what={group === "all" ? "items" : groupLabel} count={countOf(group)} /> : undefined}
      />
      <Tabs
        active={group}
        tabs={BIN_GROUPS.map((g) => ({ key: g.key, label: g.label, count: countOf(g.key), href: g.key === "all" ? "/admin/trash" : `/admin/trash?tab=${g.key}` }))}
      />
      {items.length ? (
        <Table>
          <thead>
            <tr>
              <th>Item</th>
              <th>Type</th>
              <th className="hidden md:table-cell">Moved by</th>
              <th className="hidden sm:table-cell">Moved on</th>
              <th>Deleted for good in</th>
              {isAdmin && <th className="text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const left = daysLeft(it.deleted_at, now);
              return (
                <tr key={it.id}>
                  <td className="max-w-[340px]">
                    <span className="block truncate font-bold text-[var(--s-text)]">{it.label}</span>
                    {it.detail && <span className="block truncate text-xs text-[var(--s-muted)]">{it.detail}</span>}
                  </td>
                  <td className="whitespace-nowrap text-[var(--s-text-2)]">{kindLabel(it.kind)}</td>
                  <td className="hidden whitespace-nowrap text-[var(--s-text-2)] md:table-cell">{it.deleted_by_name ?? "—"}</td>
                  <td className="hidden whitespace-nowrap text-[var(--s-muted)] sm:table-cell">{formatDate(it.deleted_at)}</td>
                  <td className="whitespace-nowrap">
                    <span className={`badge ${left <= 3 ? "bg-red-50 text-red-700" : "bg-[var(--s-seg)] text-[var(--s-text-2)]"}`}>
                      {left === 0 ? "Today" : `${left} day${left === 1 ? "" : "s"}`}
                    </span>
                  </td>
                  {isAdmin && (
                    <td>
                      <BinRowActions id={it.id} label={it.label} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
      ) : (
        <Empty>{group === "all" ? "The bin is empty." : `No ${groupLabel} in the bin.`}</Empty>
      )}
    </>
  );
}
