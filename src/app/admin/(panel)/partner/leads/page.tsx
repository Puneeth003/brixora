import type { Metadata } from "next";
import Link from "next/link";
import { requirePartner } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { leadKind, maskedPhone, partnerLeadCounts, partnerLeads, stageOf, type LeadFilter } from "@/lib/partner";
import { Empty, PageHeader, Pagination, Table, Tabs, pageFrom } from "@/components/admin/ui";
import { StageBadge, requirementText } from "@/components/partner/ui";

export const metadata: Metadata = { title: "My leads" };

const PER_PAGE = 25;

const TABS: { key: LeadFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "open", label: "Active" },
  { key: "won", label: "Closed" },
  { key: "lost", label: "Not going ahead" },
];

export default async function MyLeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const partner = await requirePartner();
  const sp = await searchParams;
  const tab: LeadFilter = TABS.find((t) => t.key === sp.tab)?.key ?? "all";
  const page = pageFrom(sp.page);
  const [counts, rows] = await Promise.all([
    partnerLeadCounts(partner.userId),
    partnerLeads(partner.userId, { filter: tab, limit: PER_PAGE, offset: (page - 1) * PER_PAGE }),
  ]);
  const href = (t: LeadFilter, p = 1) => {
    const s = new URLSearchParams();
    if (t !== "all") s.set("tab", t);
    if (p > 1) s.set("page", String(p));
    const qs = s.toString();
    return qs ? `/admin/partner/leads?${qs}` : "/admin/partner/leads";
  };

  return (
    <>
      <PageHeader
        title="My leads"
        count={counts.all}
        description="Where each person you referred is in our process."
        actions={
          <Link href="/admin/partner/leads/new" className="btn-primary">
            + Submit a lead
          </Link>
        }
      />
      <Tabs active={tab} tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], href: href(t.key) }))} />

      {rows.length ? (
        <>
          <Table>
            <thead>
              <tr>
                <th>Lead</th>
                <th className="hidden md:table-cell">Requirement</th>
                <th>Stage</th>
                <th className="hidden sm:table-cell">Sent</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id} className="relative">
                  <td>
                    <Link href={`/admin/partner/leads/${l.id}`} className="font-bold text-[var(--s-text)] after:absolute after:inset-0 hover:text-[var(--brand)]">
                      {l.name}
                    </Link>
                    <span className="block text-xs text-[var(--s-muted)]">
                      {leadKind(l.type)} · {maskedPhone(l.phone_tail)}
                    </span>
                    <span className="mt-0.5 block max-w-[260px] truncate text-xs text-[var(--s-text-2)] md:hidden">{requirementText(l)}</span>
                  </td>
                  <td className="hidden max-w-[380px] truncate text-[var(--s-text-2)] md:table-cell">{requirementText(l)}</td>
                  <td>
                    <StageBadge status={l.status} />
                    <span className="mt-1 hidden text-xs text-[var(--s-muted)] lg:block">{stageOf(l.status).hint}</span>
                  </td>
                  <td className="hidden whitespace-nowrap text-[var(--s-muted)] sm:table-cell">{formatDate(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={page} perPage={PER_PAGE} total={counts[tab]} href={(p) => href(tab, p)} />
        </>
      ) : (
        <Empty>
          {tab === "all" ? (
            <>
              No leads yet.{" "}
              <Link href="/admin/partner/leads/new" className="text-[var(--brand)] underline">
                Submit your first lead
              </Link>
              .
            </>
          ) : (
            "Nothing here yet."
          )}
        </Empty>
      )}
      <p className="mt-4 text-xs text-[var(--s-muted)]">Only leads you sent us show here. If someone was already working with us, they are not listed.</p>
    </>
  );
}
