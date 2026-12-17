import "server-only";
import { db } from "./db";
import { propertyDeskFilter, type Desk } from "./desks";

// Listing performance (feature owner_perf): public views per India day in
// property_view_stats, plus enquiries and site visits from the CRM tables.
// Enquiry and visit figures here are counts only: nothing says who enquired.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" in India for a moment in ms. */
export function istDay(ms: number) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole India days from a timestamp to now; 0 on the day itself. */
function daysSince(iso: string | Date | null, nowMs: number) {
  if (!iso) return null;
  const from = Date.parse(`${istDay(new Date(iso).getTime())}T00:00:00Z`);
  const to = Date.parse(`${istDay(nowMs)}T00:00:00Z`);
  return Math.max(0, Math.round((to - from) / DAY_MS));
}

/**
 * When the listing's current live spell began. approved_at is set only on the first approval,
 * so a restore to approved, or an extension of an already expired listing, starts a new spell.
 * Both are read from activity_log (see restoreProperty and extendExpiry in admin/actions.ts).
 */
const liveSinceSql = (alias: string) => `GREATEST(${alias}.approved_at, COALESCE((
  SELECT MAX(a.created_at) FROM activity_log a
   WHERE a.entity_type = 'property' AND a.entity_id = ${alias}.id
     AND ((a.action = 'restored' AND JSON_VALUE(a.diff, '$.status.to') = 'approved')
       OR (a.action = 'expiry_extended'
           AND REPLACE(LEFT(JSON_VALUE(a.diff, '$.expires_at.from'), 19), 'T', ' ') < a.created_at))
), ${alias}.approved_at))`;

/** An enquiry that came with a site visit request (see withVisitRequest in visit-request.ts). */
const VISIT_REQUEST_SQL = "e.message LIKE 'Requested site visit:%'";

/** Live listings that leads count as hot or cold against; shorter than this is too new to judge. */
export const COLD_AFTER_DAYS = 21;
/** Fewer views than this in the window says nothing about leads per view (shown as –). */
export const HOT_MIN_VIEWS = 10;
/** Hot and cold look at this many recent days. */
export const WINDOW_DAYS = 30;

/**
 * Counts one public view for today (India date). Only live listings in public_properties
 * count; anything else is ignored. Returns whether a view was recorded.
 */
export async function recordView(propertyId: string, nowMs: number) {
  const res = await db.run(
    `INSERT INTO property_view_stats (property_id, day, views)
     SELECT id, ?, 1 FROM public_properties WHERE id = ?
     ON DUPLICATE KEY UPDATE views = views + 1`,
    [istDay(nowMs), propertyId],
  );
  return res.affectedRows > 0;
}

export type ListingPerf = {
  status: string;
  listingType: "sale" | "rent";
  /** Whole days since it went live; null when it is not live now. */
  daysLive: number | null;
  views7: number;
  views30: number;
  viewsTotal: number;
  /** Views per day for the last 30 India days, oldest first. */
  daily: { day: string; views: number }[];
  enquiries: number;
  enquiries30: number;
  lastEnquiryAt: string | null;
  visitsRequested: number;
  visitsDone: number;
  photos: number;
  descriptionLength: number;
  price: number;
  areaSqft: number | null;
  propertyType: string;
  locality: string;
};

export async function listingPerformance(propertyId: string, nowMs: number): Promise<ListingPerf | null> {
  const p = await db.one<{
    status: string;
    listing_type: "sale" | "rent";
    property_type: string;
    locality: string;
    price: number;
    area_sqft: number | null;
    live_since: string | null;
    description_length: number;
    live: number;
  }>(
    `SELECT p.status, p.listing_type, p.property_type, p.locality, p.price, p.area_sqft, ${liveSinceSql("p")} AS live_since,
            CHAR_LENGTH(COALESCE(p.description, '')) AS description_length,
            EXISTS (SELECT 1 FROM public_properties pp WHERE pp.id = p.id) AS live
       FROM properties p WHERE p.id = ?`,
    [propertyId],
  );
  if (!p) return null;

  const from30 = istDay(nowMs - (WINDOW_DAYS - 1) * DAY_MS);
  const from7 = istDay(nowMs - 6 * DAY_MS);
  const since30 = new Date(nowMs - WINDOW_DAYS * DAY_MS);
  const [days, total, enq, visitsDone, photos] = await Promise.all([
    db.all<{ day: string | Date; views: number }>(
      "SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, views FROM property_view_stats WHERE property_id = ? AND day >= ? ORDER BY day",
      [propertyId, from30],
    ),
    db.count("SELECT COALESCE(SUM(views), 0) FROM property_view_stats WHERE property_id = ?", [propertyId]),
    db.one<{ total: number; recent: number; visits: number; last_at: string | null }>(
      `SELECT COUNT(*) AS total, COALESCE(SUM(e.created_at >= ?), 0) AS recent, COALESCE(SUM(${VISIT_REQUEST_SQL}), 0) AS visits, MAX(e.created_at) AS last_at
         FROM enquiries e WHERE e.property_id = ?`,
      [since30, propertyId],
    ),
    db.count("SELECT COUNT(*) FROM client_activities WHERE property_id = ? AND type = 'site_visit'", [propertyId]),
    db.count("SELECT COUNT(*) FROM property_images WHERE property_id = ? AND is_visible = 1 AND approved = 1", [propertyId]),
  ]);

  const byDay = new Map(days.map((d) => [String(d.day), Number(d.views)]));
  const daily = Array.from({ length: WINDOW_DAYS }, (_, i) => {
    const day = istDay(nowMs - (WINDOW_DAYS - 1 - i) * DAY_MS);
    return { day, views: byDay.get(day) ?? 0 };
  });
  const sum = (from: string) => daily.filter((d) => d.day >= from).reduce((n, d) => n + d.views, 0);

  return {
    status: p.status,
    listingType: p.listing_type,
    daysLive: Number(p.live) ? daysSince(p.live_since, nowMs) : null,
    views7: sum(from7),
    views30: sum(from30),
    viewsTotal: Number(total),
    daily,
    enquiries: Number(enq?.total ?? 0),
    enquiries30: Number(enq?.recent ?? 0),
    lastEnquiryAt: enq?.last_at ?? null,
    visitsRequested: Number(enq?.visits ?? 0),
    visitsDone,
    photos,
    descriptionLength: Number(p.description_length),
    price: Number(p.price),
    areaSqft: p.area_sqft === null ? null : Number(p.area_sqft),
    propertyType: p.property_type,
    locality: p.locality,
  };
}

// ---------------------------------------------------------------------------
// Hot & cold listings (admin)
// ---------------------------------------------------------------------------

export type HotColdRow = {
  id: string;
  reference_no: string;
  title: string;
  locality: string;
  listing_type: "sale" | "rent";
  price: number;
  approved_at: string | null;
  /** Start of the current live spell (see liveSinceSql). */
  live_since: string | null;
  views30: number;
  enquiries30: number;
  enquiries: number;
};

/**
 * Leads for a listing: website enquiries about it, plus leads in Leads linked to it that
 * didn't come from one of those enquiries (added by hand, WhatsApp, walk-in, ad forms…),
 * so nothing is counted twice. Trashed leads don't count. `since` limits both to a window.
 */
const leadCountSql = (since: boolean) => `(
  (SELECT COUNT(*) FROM enquiries e WHERE e.property_id = p.id${since ? " AND e.created_at >= ?" : ""})
  + (SELECT COUNT(*) FROM clients cl WHERE cl.property_id = p.id AND cl.deleted_at IS NULL${since ? " AND cl.created_at >= ?" : ""}
       AND NOT EXISTS (SELECT 1 FROM enquiries e2 WHERE e2.client_id = cl.id AND e2.property_id = p.id))
)`;

/** Any lead at all for the listing (see leadCountSql). */
const HAS_LEAD_SQL = `(EXISTS (SELECT 1 FROM enquiries e WHERE e.property_id = p.id)
  OR EXISTS (SELECT 1 FROM clients cl WHERE cl.property_id = p.id AND cl.deleted_at IS NULL))`;

const ROW_SELECT = (from30: string, since30: Date) => ({
  sql: `SELECT p.id, p.reference_no, p.title, p.locality, p.listing_type, p.price, p.approved_at, ${liveSinceSql("p")} AS live_since,
               COALESCE((SELECT SUM(v.views) FROM property_view_stats v WHERE v.property_id = p.id AND v.day >= ?), 0) AS views30,
               ${leadCountSql(true)} AS enquiries30,
               ${leadCountSql(false)} AS enquiries
          FROM public_properties p`,
  values: [from30, since30, since30] as unknown[],
});

const toRow = (r: HotColdRow): HotColdRow => ({
  ...r,
  price: Number(r.price),
  views30: Number(r.views30),
  enquiries30: Number(r.enquiries30),
  enquiries: Number(r.enquiries),
});

/**
 * Live listings with leads in the last 30 days, most leads first; listings with
 * HOT_MIN_VIEWS views or more then rank by leads per view (fewer views say little).
 */
export async function hotListings(desk: Desk | null, nowMs: number, limit: number, offset = 0) {
  const from30 = istDay(nowMs - (WINDOW_DAYS - 1) * DAY_MS);
  const since30 = new Date(nowMs - WINDOW_DAYS * DAY_MS);
  const f = propertyDeskFilter(desk, "p");
  const base = ROW_SELECT(from30, since30);
  const inner = `${base.sql} WHERE ${f.sql}`;
  const values = [...base.values, ...f.values];
  const where = "t.enquiries30 > 0";
  const [total, rows] = await Promise.all([
    db.count(`SELECT COUNT(*) FROM (${inner}) t WHERE ${where}`, values),
    db.all<HotColdRow>(
      `SELECT t.* FROM (${inner}) t WHERE ${where}
        ORDER BY t.enquiries30 DESC, CASE WHEN t.views30 >= ? THEN t.enquiries30 / t.views30 ELSE 0 END DESC, t.views30 DESC LIMIT ? OFFSET ?`,
      [...values, HOT_MIN_VIEWS, limit, offset],
    ),
  ]);
  return { total, rows: rows.map(toRow) };
}

/** Listings live for more than COLD_AFTER_DAYS with no lead at all (see leadCountSql), longest-waiting first. */
export async function coldListings(desk: Desk | null, nowMs: number, limit: number, offset = 0) {
  const from30 = istDay(nowMs - (WINDOW_DAYS - 1) * DAY_MS);
  const since30 = new Date(nowMs - WINDOW_DAYS * DAY_MS);
  const liveBefore = new Date(nowMs - COLD_AFTER_DAYS * DAY_MS);
  const f = propertyDeskFilter(desk, "p");
  const base = ROW_SELECT(from30, since30);
  const where = `${liveSinceSql("p")} < ? AND NOT ${HAS_LEAD_SQL} AND ${f.sql}`;
  const values = [liveBefore, ...f.values];
  const [total, rows] = await Promise.all([
    db.count(`SELECT COUNT(*) FROM public_properties p WHERE ${where}`, values),
    db.all<HotColdRow>(`${base.sql} WHERE ${where} ORDER BY live_since ASC LIMIT ? OFFSET ?`, [...base.values, ...values, limit, offset]),
  ]);
  return { total, rows: rows.map(toRow) };
}

export function daysLiveOf(liveSince: string | null, nowMs: number) {
  return daysSince(liveSince, nowMs);
}
