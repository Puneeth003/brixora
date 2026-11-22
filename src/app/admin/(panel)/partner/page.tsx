import type { Metadata } from "next";
import Link from "next/link";
import { requirePartner } from "@/lib/auth";
import { partnerDeals } from "@/lib/deals";
import { formatDate, formatPrice } from "@/lib/format";
import { commissionTotals, leadKind, partnerLeadCounts, partnerLeads } from "@/lib/partner";
import { Empty, PageHeader, SectionHeading, StatCard, Table } from "@/components/admin/ui";
import { StageBadge, requirementText } from "@/components/partner/ui";

export const metadata: Metadata = { title: "Dashboard" };

export default async function PartnerDashboard() {
  const partner = await requirePartner();
  const [counts, recent, deals] = await Promise.all([
    partnerLeadCounts(partner.userId),
    partnerLeads(partner.userId, { limit: 5 }),
    partnerDeals(partner.userId),
  ]);
  const money = commissionTotals(deals);
  const first = (partner.name ?? "").split(" ")[0];

  return (
    <>
      <PageHeader
        title={first ? `Welcome, ${first}` : "Dashboard"}
        description="Your referred leads and commission at a glance."
        actions={
          <Link href="/admin/partner/leads/new" className="btn-primary">
            + Submit a lead
          </Link>
        }
      />

      <div className="s-stats mb-8">
        <StatCard label="Leads referred" value={counts.all} href="/admin/partner/leads" />
        <StatCard label="Active leads" value={counts.open} href="/admin/partner/leads?tab=open" />
        <StatCard label="Conversions" value={counts.won} href="/admin/partner/leads?tab=won" />
        <StatCard label="Commission earned" value={formatPrice(money.earned)} href="/admin/partner/commission" />
        <StatCard label="Commission due to you" value={formatPrice(money.due)} href="/admin/partner/commission" tone={money.due > 0 ? "warn" : "default"} />
      </div>

      <SectionHeading count={counts.all || undefined}>Latest leads</SectionHeading>
      {recent.length ? (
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
              {recent.map((l) => (
                <tr key={l.id} className="relative">
                  <td>
                    <Link href={`/admin/partner/leads/${l.id}`} className="font-bold text-[var(--s-text)] after:absolute after:inset-0 hover:text-[var(--brand)]">
                      {l.name}
                    </Link>
                    <span className="block text-xs text-[var(--s-muted)]">{leadKind(l.type)}</span>
                  </td>
                  <td className="hidden max-w-[360px] truncate text-[var(--s-text-2)] md:table-cell">{requirementText(l)}</td>
                  <td>
                    <StageBadge status={l.status} />
                  </td>
                  <td className="hidden whitespace-nowrap text-[var(--s-muted)] sm:table-cell">{formatDate(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          {counts.all > recent.length && (
            <p className="mt-3 text-right text-sm">
              <Link href="/admin/partner/leads" className="font-bold text-[var(--brand)] hover:underline">
                See all {counts.all} leads →
              </Link>
            </p>
          )}
        </>
      ) : (
        <Empty>
          You haven&apos;t sent us a lead yet.{" "}
          <Link href="/admin/partner/leads/new" className="text-[var(--brand)] underline">
            Submit your first lead
          </Link>
          .
        </Empty>
      )}

      <section className="card mt-8 p-6">
        <SectionHeading>How it works</SectionHeading>
        <ol className="grid gap-4 text-sm sm:grid-cols-3">
          {[
            ["Send us a lead", "A buyer or tenant looking for a place, or an owner who wants to sell or rent out."],
            ["We take it from there", "Our team calls them, shows suitable verified listings and handles the deal. Follow each lead's stage in My leads."],
            ["You earn your share", "When a deal from your lead closes, your commission shows in My commission, with whether it has been paid."],
          ].map(([title, body], i) => (
            <li key={title} className="flex gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--s-brand-soft)] text-xs font-extrabold text-[var(--brand)]">{i + 1}</span>
              <span>
                <span className="block font-bold text-[var(--s-text)]">{title}</span>
                <span className="text-[var(--s-muted)]">{body}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
