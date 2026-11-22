import { Suspense } from "react";
import { connection } from "next/server";
import { listingPerformance, type ListingPerf } from "@/lib/listing-stats";
import { getPriceStats } from "@/lib/queries";
import { checkPrice, localityKey, MIN_SAMPLE, priceGroup, type PriceStats } from "@/lib/price-stats";
import { formatDate, formatNumber, formatPrice } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { Sparkline } from "./Sparkline";

// "How your listing is doing" (feature owner_perf): views in the last 7 / 30 days,
// enquiries, site visits, days live, a sparkline and tips. audience "owner" is the
// owner's /manage/[ref] page (counts only, never who enquired); "admin" is the admin
// property page. The caller has already checked access to the property.

type Audience = "owner" | "admin";

export async function ListingPerformance({ propertyId, audience }: { propertyId: string; audience: Audience }) {
  return (
    <Suspense fallback={<div className="card h-48 animate-pulse" />}>
      <Content propertyId={propertyId} audience={audience} />
    </Suspense>
  );
}

/** Photos below this count get a tip. */
const MIN_PHOTOS = 6;
/** A description shorter than this gets a tip. */
const MIN_DESCRIPTION = 200;
/** Views in 30 days with no enquiry before we suggest a change. */
const VIEWS_NO_ENQUIRY = 30;
/** Rent above the locality's typical by more than this share gets a tip. */
const RENT_ABOVE = 0.1;

async function Content({ propertyId, audience }: { propertyId: string; audience: Audience }) {
  await connection();
  let perf: ListingPerf | null = null;
  let stats: PriceStats | null = null;
  try {
    [perf, stats] = await Promise.all([listingPerformance(propertyId, nowMs()), getPriceStats()]);
  } catch (error) {
    console.error("[perf] listing performance", error);
  }
  const owner = audience === "owner";
  const title = owner ? "How your listing is doing" : "Performance";
  const card = owner ? "card p-5" : "card p-6 text-sm";
  const heading = owner ? "font-semibold" : "text-xl font-extrabold tracking-tight";
  const muted = owner ? "text-zinc-500" : "text-[var(--s-muted)]";

  if (!perf) {
    return (
      <section className={card}>
        <h2 className={heading}>{title}</h2>
        <p className={`mt-2 text-sm ${muted}`}>Figures are not available right now. Please try again later.</p>
      </section>
    );
  }

  const live = perf.daysLive !== null;
  if (!live && perf.viewsTotal === 0 && perf.enquiries === 0) {
    return (
      <section className={card}>
        <h2 className={heading}>{title}</h2>
        <p className={`mt-2 text-sm ${muted}`}>
          {owner ? "Views and enquiries show here once your listing is live on the website." : "Not live yet. Views and enquiries show here once it is."}
        </p>
      </section>
    );
  }

  const tips = tipsFor(perf, stats, owner);
  const perView = perf.views30 > 0 ? perf.enquiries30 / perf.views30 : null;
  const tiles: { label: string; value: string; note?: string }[] = [
    { label: "Views, last 7 days", value: formatNumber(perf.views7) },
    { label: "Views, last 30 days", value: formatNumber(perf.views30) },
    { label: "Enquiries", value: formatNumber(perf.enquiries), note: perf.enquiries30 ? `${perf.enquiries30} in the last 30 days` : undefined },
    { label: "Site visits asked for", value: formatNumber(perf.visitsRequested) },
    { label: "Site visits done", value: formatNumber(perf.visitsDone) },
    { label: "Days live", value: live ? formatNumber(perf.daysLive!) : "Not live", note: live ? undefined : statusNote(perf.status) },
  ];

  return (
    <section className={card}>
      <h2 className={heading}>{title}</h2>
      {owner && <p className={`mt-1 text-sm ${muted}`}>Views are counted once per visitor per day. Every enquiry comes to our team, who follow up with buyers for you.</p>}

      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <div key={t.label} className={owner ? "rounded-lg border border-zinc-200 p-3" : "rounded-2xl bg-[var(--s-seg)] p-3"}>
            <dt className={`text-xs ${muted}`}>{t.label}</dt>
            <dd className="mt-0.5 text-lg font-bold tabular-nums">{t.value}</dd>
            {t.note && <dd className={`text-xs ${muted}`}>{t.note}</dd>}
          </div>
        ))}
      </dl>

      <div className="mt-5">
        <div className={`mb-1 flex items-baseline justify-between text-xs ${muted}`}>
          <span>Daily views, last 30 days</span>
          <span className="tabular-nums">Best day: {formatNumber(Math.max(0, ...perf.daily.map((d) => d.views)))}</span>
        </div>
        <Sparkline points={perf.daily} label={`${perf.views30} views in the last 30 days`} />
        <div className={`mt-1 flex justify-between text-[11px] ${muted}`}>
          <span>{shortDay(perf.daily[0]?.day)}</span>
          <span>Today</span>
        </div>
      </div>

      {!owner && (
        <p className={`mt-4 text-xs ${muted}`}>
          {perView === null ? "No views in the last 30 days." : `${(perView * 100).toFixed(1)} enquiries per 100 views in the last 30 days.`}
          {" "}
          {formatNumber(perf.viewsTotal)} views in all. Last enquiry: {perf.lastEnquiryAt ? formatDate(perf.lastEnquiryAt) : "none yet"}.
        </p>
      )}

      {tips.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-semibold">{owner ? "Tips to get more enquiries" : "Suggestions"}</h3>
          <ul className="mt-2 space-y-2">
            {tips.map((t) => (
              <li key={t} className={owner ? "rounded-lg bg-amber-50 p-3 text-sm text-amber-900" : "rounded-2xl bg-amber-50 px-3 py-2.5 text-amber-900"}>
                {t}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function statusNote(status: string) {
  if (status === "pending" || status === "under_review") return "Under review";
  if (status === "expired") return "Listing expired";
  if (status === "sold" || status === "sold_pending") return "Marked sold";
  if (status === "archived") return "Withdrawn";
  if (status === "rejected") return "Not approved";
  return undefined;
}

function shortDay(day: string | undefined) {
  if (!day) return "";
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
}

/** Plain suggestions. Owners change details through a change request on this page. */
function tipsFor(p: ListingPerf, stats: PriceStats | null, owner: boolean): string[] {
  const tips: string[] = [];
  const you = owner ? "your" : "the";
  if (p.photos < MIN_PHOTOS) {
    tips.push(
      p.photos === 0
        ? `There are no photos on ${you} listing yet. Add at least ${MIN_PHOTOS}: listings without photos rarely get enquiries.`
        : `Only ${p.photos} photo${p.photos === 1 ? "" : "s"} so far. Add at least ${MIN_PHOTOS}, covering every room, the view and the entrance.`,
    );
  }

  if (stats) {
    const row = { listing_type: p.listingType, property_type: p.propertyType, locality: p.locality, price: p.price, area_sqft: p.areaSqft };
    if (p.listingType === "sale") {
      const check = checkPrice(stats, row);
      if (check?.verdict === "above") {
        const where = check.scope === "locality" ? p.locality : "Mangalore";
        tips.push(
          `The price works out ${check.percent}% above the typical asking rate in ${where} (₹${formatNumber(check.stat.typical)} per sq.ft across ${check.stat.count} listings). A price closer to that usually draws more enquiries.`,
        );
      }
    } else if (priceGroup(p.propertyType) === "homes") {
      // homeRent only holds apartments, villas and houses, so shops, offices and plots are not compared.
      const local = stats.homeRent[localityKey(p.locality)];
      if (local && local.count >= MIN_SAMPLE && local.typical > 0 && p.price > local.typical * (1 + RENT_ABOVE)) {
        const percent = Math.round((p.price / local.typical - 1) * 100);
        tips.push(
          `The rent is ${percent}% above the typical asking rent in ${p.locality} (${formatPrice(local.typical, "rent")} across ${local.count} homes). A rent closer to that usually draws more enquiries.`,
        );
      }
    }
  }

  if (p.views30 >= VIEWS_NO_ENQUIRY && p.enquiries30 === 0) {
    tips.push(`${p.views30} people looked at ${you} listing this month but nobody enquired. Clearer photos, a fuller description or a sharper price can help.`);
  } else if (p.descriptionLength < MIN_DESCRIPTION) {
    tips.push("The description is short. Mention what buyers ask about: parking, water supply, facing, nearby schools and how far the main road is.");
  }
  if (p.daysLive !== null && p.daysLive >= 21 && p.enquiries === 0 && p.views30 < VIEWS_NO_ENQUIRY) {
    tips.push(
      owner
        ? "Few people have found your listing so far. Share the public link with friends and family on WhatsApp; every enquiry still comes to our team."
        : "Live three weeks with no enquiries and few views. Consider featuring it or sharing it with matching clients.",
    );
  }
  return tips;
}
