import Image from "next/image";
import { propertyTypeLabel } from "@/lib/constants";
import { formatPrice } from "@/lib/format";
import { PARTNER_STAGES, stageOf, type PartnerLeadRow, type PartnerListing } from "@/lib/partner";
import { publicImageUrl } from "@/lib/site";
import type { ClientStatus } from "@/lib/types";

// Small pieces shared by the partner portal pages (server components).

export function StageBadge({ status }: { status: ClientStatus }) {
  const s = stageOf(status);
  return <span className={`badge ${s.color}`}>{s.label}</span>;
}

/** The pipeline as a row of steps, the current one highlighted. "Not going ahead" replaces the steps. */
export function StageSteps({ status }: { status: ClientStatus }) {
  if (status === "lost") {
    return <p className="rounded-2xl bg-[var(--s-seg)] px-4 py-3 text-sm font-semibold text-[var(--s-text-2)]">{stageOf("lost").hint}</p>;
  }
  const steps = PARTNER_STAGES.filter((s) => s.value !== "lost");
  const at = steps.findIndex((s) => s.value === status);
  return (
    <ol className="grid gap-2 sm:grid-cols-5">
      {steps.map((s, i) => {
        const done = i < at;
        const current = i === at;
        return (
          <li
            key={s.value}
            aria-current={current ? "step" : undefined}
            className={`rounded-2xl px-3 py-2.5 text-sm ${
              current ? "bg-[var(--brand)] text-white" : done ? "bg-[var(--s-brand-soft)] text-[var(--brand)]" : "bg-[var(--s-seg)] text-[var(--s-muted)]"
            }`}
          >
            <span className="block text-[11px] font-extrabold tracking-[0.06em] uppercase opacity-80">Step {i + 1}</span>
            <span className="block font-bold">{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** "2 BHK · Apartment · up to ₹80 L · Kadri, Bejai" */
export function requirementText(l: Pick<PartnerLeadRow, "type" | "listing_type" | "property_types" | "bedrooms" | "budget_min" | "budget_max" | "localities">) {
  const lt = l.listing_type ?? undefined;
  const owner = l.type === "seller" || l.type === "landlord";
  const budget =
    owner || (!l.budget_min && !l.budget_max)
      ? null
      : l.budget_min && l.budget_max
        ? `${formatPrice(l.budget_min, lt)} – ${formatPrice(l.budget_max, lt)}`
        : l.budget_max
          ? `up to ${formatPrice(l.budget_max, lt)}`
          : `from ${formatPrice(l.budget_min!, lt)}`;
  return (
    [l.bedrooms ? `${l.bedrooms} BHK` : null, (l.property_types ?? []).map(propertyTypeLabel).join(" / ") || null, budget, l.localities].filter(Boolean).join(" · ") ||
    "No details yet"
  );
}

/** A live listing card (public data only), opening the public listing page. */
export function ListingTile({ l, extra }: { l: PartnerListing; extra?: React.ReactNode }) {
  const img = publicImageUrl(l.cover_path);
  return (
    <a
      href={`/properties/${l.reference_no}`}
      target="_blank"
      rel="noopener"
      className="group flex gap-3 rounded-2xl bg-white p-3 shadow-[var(--s-shadow)] transition hover:bg-[var(--s-hover)]"
    >
      <div className="relative h-20 w-24 shrink-0 overflow-hidden rounded-xl bg-[var(--s-seg)]">
        {img ? (
          <Image src={img} alt="" fill sizes="96px" className="object-cover" />
        ) : (
          <span className="grid h-full place-items-center text-[11px] font-semibold text-[var(--s-muted)]">No photo</span>
        )}
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <p className="truncate font-bold text-[var(--s-text)] group-hover:text-[var(--brand)]">{l.title}</p>
        <p className="mt-0.5 font-extrabold text-[var(--s-text)]">{formatPrice(l.price, l.listing_type)}</p>
        <p className="mt-0.5 truncate text-xs text-[var(--s-muted)]">
          {[l.bedrooms ? `${l.bedrooms} BHK` : null, propertyTypeLabel(l.property_type), l.locality, l.verified_at ? "Verified" : null].filter(Boolean).join(" · ")}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-1.5">
          <span className="rounded-md bg-[var(--s-seg)] px-1.5 py-px font-mono text-[11px] font-bold text-[var(--s-text-2)]">{l.reference_no}</span>
          {extra}
        </p>
      </div>
    </a>
  );
}
