import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { MY_PROPERTY_SELECT } from "@/lib/owner";
import { formatDate, formatDateTime, formatPrice } from "@/lib/format";
import { CHANGE_TYPE_LABELS } from "@/lib/constants";
import { publicImageUrl } from "@/lib/site";
import { PropertyStatusBadge, RequestStatusBadge } from "@/components/StatusBadge";
import { OwnerRequests } from "@/components/public/OwnerRequests";
import { OwnerDocuments } from "@/components/public/OwnerDocuments";
import { ListingPerformance } from "@/components/perf/ListingPerformance";
import { withdrawListing } from "../actions";
import type { ChangeRequest, MyProperty, PropertyImage } from "@/lib/types";

export const metadata: Metadata = { title: "Manage listing", robots: { index: false } };

export default function ManageListingPage({ params }: PageProps<"/manage/[ref]">) {
  return (
    <>
      <Suspense fallback={<div className="card h-96 animate-pulse bg-zinc-50" />}>
        <Content params={params} />
      </Suspense>
    </>
  );
}

async function Content({ params }: Pick<PageProps<"/manage/[ref]">, "params">) {
  const { ref } = await params;
  const owner = await requireOwner(`/manage/${ref}`);

  const p = await db.one<MyProperty>(
    `SELECT ${MY_PROPERTY_SELECT} FROM properties p WHERE p.reference_no = ? AND p.owner_id = ? AND p.status <> 'draft'`,
    [ref, owner.id],
  );
  if (!p) notFound();

  const [imgs, requests, docs, visit, audit] = await Promise.all([
    db.all<Pick<PropertyImage, "id" | "watermarked_path" | "is_visible" | "is_cover" | "approved" | "change_request_id">>(
      "SELECT id, watermarked_path, is_visible, is_cover, approved, change_request_id FROM property_images WHERE property_id = ? ORDER BY is_cover DESC, sort_order, created_at",
      [p.id],
    ),
    db.all<ChangeRequest>(
      "SELECT id, property_id, type, proposed, status, requested_at, submitted, reviewed_at, admin_note, NULL AS reviewed_by FROM change_requests WHERE property_id = ? AND submitted = 1 ORDER BY requested_at DESC",
      [p.id],
    ),
    db.all<{ id: string; doc_type: string; original_name: string | null; status: "pending" | "accepted" | "rejected"; review_note: string | null; created_at: string }>(
      "SELECT id, doc_type, original_name, status, review_note, created_at FROM property_documents WHERE property_id = ? ORDER BY created_at",
      [p.id],
    ),
    db.one<{ scheduled_at: string | null }>("SELECT scheduled_at FROM site_verifications WHERE property_id = ? AND status = 'scheduled' LIMIT 1", [p.id]),
    db.one<{ verified_at: string | null }>("SELECT verified_at FROM properties WHERE id = ?", [p.id]),
  ]);
  // Where the listing is in our process, for the owner.
  const steps: { label: string; done: boolean; when?: string | null; note?: string }[] = [
    { label: "Submitted", done: true, when: p.submitted_at },
    {
      label: "Site visit",
      done: Boolean(audit?.verified_at) || p.status === "approved",
      when: audit?.verified_at ?? null,
      note: visit?.scheduled_at ? `Booked for ${formatDateTime(visit.scheduled_at)}` : audit?.verified_at ? undefined : "Our auditor will contact you to book it",
    },
    { label: "Final approval", done: Boolean(p.approved_at) && p.status !== "rejected", when: p.approved_at },
    { label: "Live on the website", done: p.status === "approved", note: p.expires_at ? `Until ${formatDate(p.expires_at)}` : undefined },
  ];
  const liveImages = imgs
    .filter((i) => !i.change_request_id || i.approved)
    .map((i) => ({ id: i.id, url: publicImageUrl(i.watermarked_path)!, is_visible: i.is_visible }));
  // Everything the owner uploaded, except photos from change requests we turned down.
  const gallery = imgs.filter((i) => !(i.change_request_id && !i.approved && !i.is_visible));
  const blocked = {
    price: requests.some((r) => r.type === "price" && r.status === "pending"),
    details: requests.some((r) => r.type === "details" && r.status === "pending"),
    sold: requests.some((r) => r.type === "sold" && r.status === "pending"),
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/manage" className="text-sm text-zinc-500 hover:text-brand-700">
          ← All my listings
        </Link>
        <Link href="/post" className="btn-primary">
          Post another property
        </Link>
      </div>

      <div className="card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <PropertyStatusBadge status={p.status} listingType={p.listing_type} />
          <span className="font-mono text-xs text-zinc-500">{p.reference_no}</span>
        </div>
        <h1 className="mt-2 text-xl font-semibold">{p.title}</h1>
        <p className="text-zinc-600">
          {formatPrice(p.price, p.listing_type)} · {p.locality}, {p.city}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-zinc-500">Submitted</dt>
            <dd>{formatDate(p.submitted_at)}</dd>
          </div>
          <div>
            <dt className="text-zinc-500">Approved</dt>
            <dd>{formatDate(p.approved_at)}</dd>
          </div>
          <div>
            <dt className="text-zinc-500">Live until</dt>
            <dd>{formatDate(p.expires_at)}</dd>
          </div>
          <div>
            <dt className="text-zinc-500">Address (private)</dt>
            <dd className="truncate">{p.private_address ?? "—"}</dd>
          </div>
        </dl>
        {p.status === "approved" && (
          <Link href={`/properties/${p.reference_no}`} className="mt-4 inline-block text-sm font-medium text-brand-700 hover:underline">
            View public listing →
          </Link>
        )}
        {p.status === "rejected" && p.rejected_reason && (
          <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">Not approved: {p.rejected_reason}</p>
        )}
        {(p.status === "pending" || p.status === "under_review") && (
          <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Our team is reviewing this listing. We&apos;ll message you on WhatsApp once it&apos;s live.
          </p>
        )}
        {!["rejected", "sold", "archived", "expired", "sold_pending"].includes(p.status) && (
          <ol className="mt-5 grid gap-3 sm:grid-cols-4">
            {steps.map((s, i) => (
              <li key={s.label} className={`rounded-lg border p-3 text-sm ${s.done ? "border-brand-200 bg-brand-50" : "border-zinc-200"}`}>
                <p className={`font-medium ${s.done ? "text-brand-800" : "text-zinc-700"}`}>
                  {s.done ? "✓" : `${i + 1}.`} {s.label}
                </p>
                {s.when && <p className="text-xs text-zinc-500">{formatDate(s.when)}</p>}
                {s.note && !s.done && <p className="text-xs text-zinc-500">{s.note}</p>}
              </li>
            ))}
          </ol>
        )}
        {(p.status === "pending" || p.status === "under_review") && (
          <form action={withdrawListing.bind(null, p.id)} className="mt-4">
            <label className="flex items-center gap-2 text-sm text-zinc-600">
              <input type="checkbox" required />
              I no longer want to list this property
            </label>
            <button className="mt-2 text-sm font-medium text-red-600 hover:underline">Withdraw listing</button>
          </form>
        )}
        {p.status === "archived" && <p className="mt-4 rounded-lg bg-zinc-100 p-3 text-sm text-zinc-700">This listing is withdrawn. Contact us to bring it back.</p>}
      </div>

      {/* Ownership checked above (owner_id = signed-in owner). */}
      <ListingPerformance propertyId={p.id} audience="owner" />

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">
          Photos <span className="font-normal text-zinc-500">({gallery.length})</span>
        </h2>
        {gallery.length === 0 ? (
          <p className="text-sm text-zinc-500">No photos yet.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {gallery.map((img) => {
              const url = publicImageUrl(img.watermarked_path);
              if (!url) return null;
              const waiting = Boolean(img.change_request_id && !img.approved);
              return (
                <a
                  key={img.id}
                  href={url}
                  target="_blank"
                  rel="noopener"
                  className={`relative block aspect-[4/3] overflow-hidden rounded-lg bg-zinc-100 ${img.is_visible || waiting ? "" : "opacity-50"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- owner's own uploads, already resized */}
                  <img src={url} alt="" loading="lazy" className="size-full object-cover" />
                  <span className="absolute top-1.5 left-1.5 flex flex-wrap gap-1">
                    {img.is_cover && img.is_visible && <span className="badge bg-brand-600 text-white">Cover</span>}
                    {waiting && <span className="badge bg-amber-400 text-amber-950">Waiting for review</span>}
                    {!img.is_visible && !waiting && <span className="badge bg-zinc-800 text-white">Hidden</span>}
                  </span>
                </a>
              );
            })}
          </div>
        )}
        <p className="mt-3 text-xs text-zinc-500">
          {p.status === "approved" ? "To add or remove photos, use “Update details” below." : "Tap a photo to see it full size."}
        </p>
      </section>

      {p.status === "approved" && (
        <OwnerRequests
          property={{
            id: p.id,
            price: p.price,
            price_negotiable: p.price_negotiable,
            description: p.description ?? "",
            available_from: p.available_from,
            listing_type: p.listing_type,
          }}
          images={liveImages}
          blocked={blocked}
        />
      )}

      <OwnerDocuments
        propertyId={p.id}
        docs={docs}
        canAdd={["pending", "under_review", "approved", "rejected", "expired"].includes(p.status)}
      />

      <section>
        <h2 className="mb-3 font-semibold">Request history</h2>
        {requests.length === 0 ? (
          <p className="text-sm text-zinc-500">No requests yet.</p>
        ) : (
          <ul className="card divide-y divide-zinc-100">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <div>
                  <p className="font-medium">{CHANGE_TYPE_LABELS[r.type]}</p>
                  <p className="text-zinc-500">
                    {formatDateTime(r.requested_at)}
                    {r.type === "price" && r.proposed.price ? ` · ${formatPrice(r.proposed.price, p.listing_type)}` : ""}
                  </p>
                  {r.status === "rejected" && r.admin_note && <p className="mt-1 text-red-700">Reason: {r.admin_note}</p>}
                </div>
                <RequestStatusBadge status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
