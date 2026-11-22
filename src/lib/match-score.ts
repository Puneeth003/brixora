import "server-only";
import { db } from "./db";
import { inPreferredLocality, isLooking, isNewListing, preferredLocalities } from "./match";
import { checkPrice, localityKey, MIN_SAMPLE, priceGroup, type PriceStats } from "./price-stats";
import { getPriceStats } from "./queries";
import type { Client, ListingType, PropertyType } from "./types";

// Ranked lead match score (feature: match). Scores every live listing for a client 0–100
// with plain-English reasons, so the agent sees the strongest few first instead of a flat list.
// Reads only the public_properties view: nothing here can carry owner details.

export type MatchTier = "best" | "good" | "worth_a_look";

/** Tier thresholds: Best matches ≥ 75, Good options 50–74, Worth a look 30–49 (below 30 is dropped). */
export const MATCH_TIERS: { value: MatchTier; label: string; min: number }[] = [
  { value: "best", label: "Best matches", min: 75 },
  { value: "good", label: "Good options", min: 50 },
  { value: "worth_a_look", label: "Worth a look", min: 30 },
];

/** A live listing as scored (public_properties data only). */
export type ScoredListing = {
  id: string;
  reference_no: string;
  title: string;
  price: number;
  listing_type: ListingType;
  property_type: PropertyType;
  locality: string;
  bedrooms: number | null;
  area_sqft: number | null;
  cover_path: string | null;
  approved_at: string | null;
  verified_at: string | null;
  /** 0–100. */
  score: number;
  tier: MatchTier;
  /** Short chips, e.g. "Within budget", "Preferred area", "Verified on site". */
  reasons: string[];
  /** Things to mention to the client, e.g. "8% over budget", "One bedroom short". */
  cautions?: string[];
};

type Row = Omit<ScoredListing, "score" | "tier" | "reasons" | "cautions"> & { featured: boolean };

// Points per factor (they add up to 100).
const W = { type: 20, budget: 30, bedrooms: 15, locality: 20, verified: 7, fresh: 5, value: 3 };

/** Hard limits: past these a listing is not worth showing at all. */
const MAX_OVER_BUDGET = 0.25;
const MAX_UNDER_BUDGET = 0.4;

export function tierFor(score: number): MatchTier | null {
  return MATCH_TIERS.find((t) => score >= t.min)?.value ?? null;
}

export function tierLabel(tier: MatchTier) {
  return MATCH_TIERS.find((t) => t.value === tier)?.label ?? tier;
}

/** The sale / rent side the client is after: stated, else implied by the client type (tenants rent). */
function wantedListingType(c: Client): ListingType | null {
  return c.listing_type ?? (c.type === "tenant" ? "rent" : null);
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const DAY = 86_400_000;

/** Score one listing for one client, or null when it is ruled out. Pure, so it can be reasoned about on its own. */
export function scoreListing(c: Client, l: Row, stats: PriceStats | null, now: number): ScoredListing | null {
  const want = wantedListingType(c);
  if (want && want !== l.listing_type) return null;

  const reasons: string[] = [];
  const cautions: string[] = [];
  let score = 0;
  const price = Number(l.price);

  // Property type: a different type is a different search, not a weaker match.
  const types = c.property_types ?? [];
  if (types.length) {
    if (!types.includes(l.property_type)) return null;
    score += W.type;
    reasons.push("Right property type");
  } else score += W.type * 0.6;

  // Budget: full marks inside the range, sliding down a little over (negotiation room) or well under.
  if (c.budget_max || c.budget_min) {
    const over = c.budget_max ? price / c.budget_max - 1 : 0;
    const under = c.budget_min ? 1 - price / c.budget_min : 0;
    if (over > MAX_OVER_BUDGET || under > MAX_UNDER_BUDGET) return null;
    if (over > 0) {
      score += over <= 0.05 ? W.budget * 0.8 : over <= 0.1 ? W.budget * 0.6 : W.budget * 0.2;
      cautions.push(`${pct(over)} over budget`);
    } else if (under > 0) {
      score += under <= 0.2 ? W.budget * 0.8 : W.budget * 0.4;
      reasons.push("Below budget");
    } else {
      score += W.budget;
      reasons.push("Within budget");
    }
  } else score += W.budget * 0.5;

  // Bedrooms: plots and shops have none, so they stay neutral.
  if (c.bedrooms && l.bedrooms !== null) {
    const diff = l.bedrooms - c.bedrooms;
    if (diff < -1) return null;
    if (diff === 0) {
      score += W.bedrooms;
      reasons.push(`${l.bedrooms} BHK as asked`);
    } else if (diff > 0) {
      score += diff === 1 ? W.bedrooms * 0.8 : W.bedrooms * 0.5;
      reasons.push(`${diff === 1 ? "One" : diff} bedroom${diff === 1 ? "" : "s"} more`);
    } else {
      score += W.bedrooms * 0.25;
      cautions.push("One bedroom short");
    }
  } else score += W.bedrooms * 0.5;

  // Locality: preferred areas rank first; a near miss on spelling ("Kadri" / "Kadri Hills") still counts a little.
  const prefs = preferredLocalities(c);
  if (prefs.length) {
    const where = localityKey(l.locality);
    if (inPreferredLocality(c, l)) {
      score += W.locality;
      reasons.push("Preferred area");
    } else if (prefs.some((p) => p.length >= 4 && (where.includes(p) || p.includes(where)))) {
      score += W.locality * 0.6;
      reasons.push("Near a preferred area");
    } else if (!c.property_types?.length && !c.budget_min && !c.budget_max && !c.bedrooms) {
      // The area is their only requirement (as in fitsClient): elsewhere isn't a match.
      return null;
    }
  } else score += W.locality * 0.5;

  if (l.verified_at) {
    score += W.verified;
    reasons.push("Verified on site");
  }

  const age = l.approved_at ? now - new Date(l.approved_at).getTime() : Infinity;
  if (isNewListing(l.approved_at, now)) {
    score += W.fresh;
    reasons.push("Newly listed");
  } else if (age < 45 * DAY) score += W.fresh * 0.6;
  else if (age < 90 * DAY) score += W.fresh * 0.2;

  // Value for money against others of its kind (sale: price per sq.ft; rent: homes' monthly rent).
  if (stats) {
    if (l.listing_type === "sale") {
      const check = checkPrice(stats, { ...l, price });
      if (check?.verdict === "below") {
        score += W.value;
        reasons.push(`Priced ${Math.abs(check.percent)}% under the ${check.scope === "locality" ? "area's" : "city's"} typical rate`);
      } else if (check?.verdict === "in_line") score += W.value * 0.6;
    } else if (priceGroup(l.property_type) === "homes") {
      const local = stats.homeRent[localityKey(l.locality)];
      const stat = local && local.count >= MIN_SAMPLE ? local : stats.homeRent["*"];
      if (stat && stat.count >= MIN_SAMPLE && stat.typical > 0) {
        const ratio = price / stat.typical - 1;
        if (ratio < -0.05) {
          score += W.value;
          reasons.push("Rent under the typical for the area");
        } else if (ratio <= 0.05) score += W.value * 0.6;
      }
    }
  }

  const final = Math.max(0, Math.min(100, Math.round(score)));
  const tier = tierFor(final);
  if (!tier) return null;
  return {
    id: l.id,
    reference_no: l.reference_no,
    title: l.title,
    price,
    listing_type: l.listing_type,
    property_type: l.property_type,
    locality: l.locality,
    bedrooms: l.bedrooms,
    area_sqft: l.area_sqft,
    cover_path: l.cover_path,
    approved_at: l.approved_at,
    verified_at: l.verified_at,
    score: final,
    tier,
    reasons,
    cautions,
  };
}

/** Enough stated to rank on. Like fitsClient(): with nothing but sale / rent every listing would "match". */
function hasRequirements(c: Client) {
  return Boolean(c.property_types?.length || c.budget_min || c.budget_max || c.bedrooms || preferredLocalities(c).length);
}

export type SuggestionBasis = { id: string; reference_no: string; title: string };

/**
 * What to match a lead on. Website leads rarely state requirements, so when they haven't,
 * the property they enquired about stands in: same sale / rent, kind, bedrooms and area,
 * and a price within ±25%. `basis` is that property (left out of the suggestions).
 */
export async function requirementsFor(client: Client): Promise<{ client: Client; basis: SuggestionBasis | null }> {
  if (hasRequirements(client) || !client.property_id) return { client, basis: null };
  const p = await db.one<{ id: string; reference_no: string; title: string; listing_type: Client["listing_type"]; property_type: string; bedrooms: number | null; price: number; locality: string }>(
    "SELECT id, reference_no, title, listing_type, property_type, bedrooms, price, locality FROM properties WHERE id = ?",
    [client.property_id],
  );
  if (!p) return { client, basis: null };
  return {
    client: {
      ...client,
      listing_type: client.listing_type ?? p.listing_type,
      property_types: [p.property_type] as Client["property_types"],
      bedrooms: p.bedrooms,
      budget_min: Math.round(p.price * 0.75),
      budget_max: Math.round(p.price * 1.25),
      localities: p.locality,
    },
    basis: { id: p.id, reference_no: p.reference_no, title: p.title },
  };
}

/** Live listings for a client, best first, scored and tiered. Empty for sellers / landlords and clients no longer looking. */
export async function bestSuggestions(lead: Client, opts: { limit?: number; now?: number } = {}): Promise<ScoredListing[]> {
  if (!isLooking(lead)) return [];
  const { client, basis } = await requirementsFor(lead);
  if (!hasRequirements(client)) return [];
  const limit = Math.max(1, Math.min(opts.limit ?? 12, 50));
  const now = opts.now ?? Date.now();

  // Narrow in SQL on the hard rules only; the rest is scored below.
  const where: string[] = [];
  const values: unknown[] = [];
  const want = wantedListingType(client);
  if (want) {
    where.push("listing_type = ?");
    values.push(want);
  }
  if (client.property_types?.length) {
    where.push("property_type IN (?)");
    values.push(client.property_types);
  }
  if (client.budget_max) {
    where.push("price <= ?");
    values.push(Math.round(client.budget_max * (1 + MAX_OVER_BUDGET)));
  }

  const [rows, stats] = await Promise.all([
    db.all<Row>(
      `SELECT id, reference_no, title, price, listing_type, property_type, locality, bedrooms, area_sqft, cover_path, approved_at, verified_at, featured
         FROM public_properties ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY approved_at DESC LIMIT 1000`,
      values,
    ),
    getPriceStats().catch(() => null),
  ]);

  const featured = new Set(rows.filter((r) => r.featured).map((r) => r.id));
  const scored: ScoredListing[] = [];
  for (const r of rows) {
    if (r.id === basis?.id) continue; // the one they asked about isn't a suggestion
    const s = scoreListing(client, r, stats, now);
    if (s) scored.push(s);
  }
  // Ties: featured, then verified, then newest.
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Number(featured.has(b.id)) - Number(featured.has(a.id)) ||
      Number(Boolean(b.verified_at)) - Number(Boolean(a.verified_at)) ||
      (b.approved_at ?? "").localeCompare(a.approved_at ?? ""),
  );
  return scored.slice(0, limit);
}
