import type { Metadata } from "next";
import Link from "next/link";
import { requirePartner } from "@/lib/auth";
import { statusLabel } from "@/lib/constants";
import { formatDate, formatPrice } from "@/lib/format";
import { partnerProperties } from "@/lib/partner";
import { Empty, PageHeader, Pagination, Table, pageFrom } from "@/components/admin/ui";

export const metadata: Metadata = { title: "My properties" };

const PER_PAGE = 25;

const TONE: Record<string, string> = {
  approved: "bg-emerald-100 text-emerald-800",
  sold: "bg-zinc-200 text-zinc-700",
  rejected: "bg-red-100 text-red-700",
};

export default async function MyPropertiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const partner = await requirePartner();
  const sp = await searchParams;
  const page = pageFrom(sp.page);
  const { rows, total } = await partnerProperties(partner.userId, PER_PAGE, (page - 1) * PER_PAGE);

  return (
    <>
      <PageHeader
        title="My properties"
        count={total}
        description="Properties you gave us and where each one is: checked, live, sold or rented out."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/partner/properties/new" className="btn-primary">
              + Submit a property
            </Link>
            <Link href="/admin/partner/properties/new?type=rent" className="btn-secondary">
              + Submit a rental
            </Link>
          </div>
        }
      />
      {sp.sent === "1" && (
        <p role="status" className="mb-5 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900 ring-1 ring-emerald-200">
          Thank you. The property is with our team for the site check.
        </p>
      )}
      {rows.length ? (
        <>
          <Table>
            <thead>
              <tr>
                <th>Property</th>
                <th className="hidden md:table-cell">Price</th>
                <th>Status</th>
                <th className="hidden sm:table-cell">Sent</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td>
                    <span className="font-bold text-[var(--s-text)]">{p.title}</span>
                    <span className="block text-xs text-[var(--s-muted)]">
                      {[p.reference_no, p.listing_type === "rent" ? "Rental" : "Sale", p.locality].filter(Boolean).join(" · ")}
                    </span>
                  </td>
                  <td className="hidden whitespace-nowrap tabular-nums md:table-cell">{p.price ? formatPrice(p.price, p.listing_type) : "—"}</td>
                  <td>
                    <span className={`badge ${TONE[p.status] ?? "bg-amber-100 text-amber-800"}`}>{statusLabel(p.status, p.listing_type)}</span>
                  </td>
                  <td className="hidden whitespace-nowrap text-[var(--s-muted)] sm:table-cell">{formatDate(p.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={page} perPage={PER_PAGE} total={total} href={(n) => (n > 1 ? `/admin/partner/properties?page=${n}` : "/admin/partner/properties")} />
        </>
      ) : (
        <Empty>
          No properties yet.{" "}
          <Link href="/admin/partner/properties/new" className="text-[var(--brand)] underline">
            Submit your first property
          </Link>
          .
        </Empty>
      )}
    </>
  );
}
