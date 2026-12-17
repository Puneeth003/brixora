import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { CLIENT_TYPES, label } from "@/lib/crm-constants";
import { ClientStatusBadge } from "@/components/crm/ClientStageBadge";
import { partnerDeals } from "@/lib/deals";
import { displayPhone, formatDate, formatPrice } from "@/lib/format";
import { DEAL_STATUS_LABEL, conversionRate, partnerClientsForAdmin, partnerOverview, partnerProperties } from "@/lib/partner";
import { statusLabel } from "@/lib/constants";
import { Empty, PageHeader, Pagination, SectionHeading, StatCard, Table, pageFrom } from "@/components/admin/ui";

export const metadata: Metadata = { title: "Partner" };

const PER_PAGE = 50;

export default async function PartnerAdminPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin();
  const { id } = await params;
  const page = pageFrom((await searchParams).page);
  const p = await partnerOverview(id);
  if (!p) notFound();
  const [leads, deals, props] = await Promise.all([partnerClientsForAdmin(p.id, PER_PAGE, (page - 1) * PER_PAGE), partnerDeals(p.id), partnerProperties(p.id, 200)]);

  return (
    <>
      <Link href="/admin/partners" className="mb-3 inline-block text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
        ← Partners
      </Link>
      <PageHeader
        title={p.name ?? p.email ?? "Partner"}
        description={[p.company, p.email ?? "No login", p.work_phone ? displayPhone(p.work_phone) : null, p.commission_pct != null ? `Default share ${p.commission_pct}%` : null]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <Link href={`/admin/users/${p.id}`} className="btn-secondary">
            Edit partner
          </Link>
        }
      />
      {!p.is_active && (
        <p className="mb-5 rounded-2xl bg-zinc-100 px-4 py-3 text-sm font-semibold text-zinc-700">This partner is blocked and cannot sign in.</p>
      )}
      {p.is_active && (!p.email || !p.has_password) && (
        <p className="mb-5 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">
          This partner has no login yet. Add an email and send an invite from{" "}
          <Link href={`/admin/users/${p.id}`} className="underline">
            Users
          </Link>{" "}
          so they can submit leads themselves.
        </p>
      )}

      <div className="s-stats mb-8">
        <StatCard label="Leads referred" value={p.leads} />
        <StatCard label="Active leads" value={p.open_leads} />
        <StatCard label="Conversions" value={`${p.won} (${conversionRate(p.won, p.leads)})`} />
        <StatCard label="Properties given" value={p.properties} />
        <StatCard label="Deals" value={p.deals} />
        <StatCard label="Commission owed" value={formatPrice(p.owed)} tone={p.owed > 0 ? "warn" : "default"} />
        <StatCard label="Commission paid" value={formatPrice(p.paid)} />
        <StatCard label="Expected from open deals" value={formatPrice(p.expected)} />
      </div>

      <SectionHeading count={deals.length || undefined}>Deals</SectionHeading>
      {deals.length ? (
        <Table>
          <thead>
            <tr>
              <th>Deal</th>
              <th className="hidden md:table-cell">Value</th>
              <th>Status</th>
              <th className="text-right">Partner share</th>
              <th>Payout</th>
            </tr>
          </thead>
          <tbody>
            {deals.map((d) => (
              <tr key={d.id} className="relative">
                <td>
                  <Link href={`/admin/deals/${d.id}`} className="font-bold text-[var(--s-text)] after:absolute after:inset-0 hover:text-[var(--brand)]">
                    {d.title}
                  </Link>
                  <span className="block text-xs text-[var(--s-muted)]">{[d.client_name, d.reference_no].filter(Boolean).join(" · ")}</span>
                </td>
                <td className="hidden whitespace-nowrap md:table-cell">{formatPrice(d.deal_value, d.deal_type)}</td>
                <td className="whitespace-nowrap">
                  {DEAL_STATUS_LABEL[d.status]}
                  {d.closed_at && <span className="block text-xs text-[var(--s-muted)]">{formatDate(d.closed_at)}</span>}
                </td>
                <td className="text-right whitespace-nowrap tabular-nums">
                  <span className="font-bold">{d.status === "cancelled" ? "—" : formatPrice(d.partner_amount)}</span>
                  {d.partner_share_pct != null && <span className="block text-xs text-[var(--s-muted)]">{d.partner_share_pct}%</span>}
                </td>
                <td>
                  {d.status === "cancelled" ? (
                    <span className="badge bg-zinc-200 text-zinc-700">Cancelled</span>
                  ) : d.status === "in_progress" ? (
                    <span className="badge bg-sky-100 text-sky-800">Not due yet</span>
                  ) : d.partner_paid ? (
                    <span className="badge bg-emerald-100 text-emerald-800">Paid</span>
                  ) : (
                    <span className="badge bg-amber-100 text-amber-800">Owed</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty>No deals linked to this partner yet. Set the partner on a deal to track their share.</Empty>
      )}

      <SectionHeading count={props.total || undefined} className="mt-10">
        Properties given
      </SectionHeading>
      {props.rows.length ? (
        <Table>
          <thead>
            <tr>
              <th>Property</th>
              <th className="hidden md:table-cell">Price</th>
              <th>Status</th>
              <th className="hidden sm:table-cell">Submitted</th>
            </tr>
          </thead>
          <tbody>
            {props.rows.map((x) => (
              <tr key={x.id} className="relative">
                <td>
                  <Link href={`/admin/properties/${x.id}`} className="font-bold text-[var(--s-text)] after:absolute after:inset-0 hover:text-[var(--brand)]">
                    {x.title}
                  </Link>
                  <span className="block text-xs text-[var(--s-muted)]">{[x.reference_no, x.listing_type === "rent" ? "Rental" : "Sale", x.locality].filter(Boolean).join(" · ")}</span>
                </td>
                <td className="hidden whitespace-nowrap tabular-nums md:table-cell">{x.price ? formatPrice(x.price, x.listing_type) : "—"}</td>
                <td className="whitespace-nowrap text-[var(--s-text-2)]">{statusLabel(x.status, x.listing_type)}</td>
                <td className="hidden whitespace-nowrap text-[var(--s-muted)] sm:table-cell">{formatDate(x.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty>No properties from this partner yet. Partners can submit one from their own area.</Empty>
      )}

      <SectionHeading count={p.leads || undefined} className="mt-10">
        Referred leads
      </SectionHeading>
      {leads.length ? (
        <>
          <Table>
            <thead>
              <tr>
                <th>Client</th>
                <th>Status</th>
                <th className="hidden md:table-cell">Agent</th>
                <th className="hidden sm:table-cell">Referred</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((c) => (
                <tr key={c.id} className="relative">
                  <td>
                    <Link href={`/admin/clients/${c.id}`} className="font-bold text-[var(--s-text)] after:absolute after:inset-0 hover:text-[var(--brand)]">
                      {c.name}
                    </Link>
                    <span className="block text-xs text-[var(--s-muted)]">{[label(CLIENT_TYPES, c.type), c.localities].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td>
                    <ClientStatusBadge status={c.status} desk={c.desk} />
                  </td>
                  <td className="hidden text-[var(--s-text-2)] md:table-cell">{c.agent_name ?? "Unassigned"}</td>
                  <td className="hidden whitespace-nowrap text-[var(--s-muted)] sm:table-cell">{formatDate(c.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={page} perPage={PER_PAGE} total={p.leads} href={(n) => (n > 1 ? `/admin/partners/${p.id}?page=${n}` : `/admin/partners/${p.id}`)} />
        </>
      ) : (
        <Empty>No leads from this partner yet.</Empty>
      )}
    </>
  );
}
