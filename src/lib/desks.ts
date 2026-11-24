import type { ClientType, ListingType } from "./types";

// Desks split the brokerage's work three ways:
//   sale: owners selling, and sale listings (submissions, visits, change requests).
//   rent: rentals: rent listings, landlords and tenants.
//   buy:  buyers / investors looking for sale property, their enquiries, sale listings to show them.
// A staff ID with users.desk set sees only that desk. Admins see every desk and can narrow
// the lists with the desk switcher (remembered in the DESK_COOKIE cookie).
//
// Plain module (no server-only imports) so client components can use the labels too.
// The cookie reader lives in desks-server.ts.

export type Desk = "sale" | "rent" | "buy";

export const DESKS: { value: Desk; label: string; short: string; description: string }[] = [
  { value: "sale", label: "Sale desk", short: "Sale", description: "Owners selling and sale listings" },
  { value: "rent", label: "Rent desk", short: "Rent", description: "Rent listings, landlords and tenants" },
  { value: "buy", label: "Buy desk", short: "Buy", description: "Buyers and investors looking for sale property" },
];

/**
 * The desks a staff member can be put on: just Sale and Rent. The sale side covers the buy
 * desk too (owners selling, and buyers and investors), so an old "buy" desk counts as Sale.
 */
export const STAFF_DESKS: { value: "sale" | "rent"; label: string; description: string }[] = [
  { value: "sale", label: "Sale desk", description: "Owners selling, buyers and investors, sale listings" },
  { value: "rent", label: "Rent desk", description: "Landlords, tenants and rent listings" },
];

/** A staff member's desk as Sale or Rent (the old buy desk is part of Sale). */
export function staffSideDesk(desk: Desk | null | undefined): "sale" | "rent" | null {
  return desk === "rent" ? "rent" : desk === "sale" || desk === "buy" ? "sale" : null;
}

/** Admin desk switcher cookie: "sale" | "rent" | "buy" | "all" (missing = all). Scoped to /admin. */
export const DESK_COOKIE = "brx_desk";

export function isDesk(v: unknown): v is Desk {
  return v === "sale" || v === "rent" || v === "buy";
}

export function deskLabel(desk: Desk | null | undefined, empty = "All desks") {
  return DESKS.find((d) => d.value === desk)?.label ?? empty;
}

/**
 * The desk for a listing's sale / rent type.
 * side "owner" (default): the listing itself, its submission, visits and change requests: sale → sale, rent → rent.
 * side "seeker": someone enquiring about it: sale → buy, rent → rent.
 */
export function deskForListingType(listingType: ListingType, side: "owner" | "seeker" = "owner"): Desk {
  if (listingType === "rent") return "rent";
  return side === "seeker" ? "buy" : "sale";
}

/** The desk for a CRM client: sellers → sale; landlords and tenants → rent; buyers / investors → buy (rent when they want to rent). */
export function deskForClientType(type: ClientType, listingType?: ListingType | null): Desk {
  if (type === "seller") return "sale";
  if (type === "landlord" || type === "tenant") return "rent";
  return listingType === "rent" ? "rent" : "buy";
}

/** A client's desk: the stored clients.desk, else worked out from type and listing type. */
export function clientDesk(c: { desk?: Desk | null; type: ClientType; listing_type: ListingType | null }): Desk {
  return c.desk ?? deskForClientType(c.type, c.listing_type);
}

// ---------------------------------------------------------------------------
// SQL fragments. Each returns { sql, values } for a WHERE clause; desk null = every desk
// ("1 = 1"). Aliases are trusted constants written in code, never user input.
// ---------------------------------------------------------------------------

export type SqlFilter = { sql: string; values: unknown[] };
const ALL: SqlFilter = { sql: "1 = 1", values: [] };
const NONE: SqlFilter = { sql: "1 = 0", values: [] };

/** SQL expression for a client's desk (clients alias), matching clientDesk(). */
export function clientDeskExpr(alias = "c") {
  return `COALESCE(${alias}.desk, CASE WHEN ${alias}.type = 'seller' THEN 'sale' WHEN ${alias}.type IN ('landlord', 'tenant') THEN 'rent' WHEN ${alias}.listing_type = 'rent' THEN 'rent' ELSE 'buy' END)`;
}

/**
 * Clients on a desk. "sale" is the whole sale side: sellers (sale desk) and the buyers and
 * investors looking for sale property (buy desk), so the sidebar's Sale view shows both.
 */
export function clientDeskFilter(desk: Desk | null, alias = "c"): SqlFilter {
  if (!desk) return ALL;
  if (desk === "sale") return { sql: `${clientDeskExpr(alias)} IN ('sale', 'buy')`, values: [] };
  return { sql: `${clientDeskExpr(alias)} = ?`, values: [desk] };
}

/**
 * Listings a desk works with (Listings page, matching): sale and buy desks → sale listings,
 * rent desk → rent listings.
 */
export function propertyDeskFilter(desk: Desk | null, alias = "p"): SqlFilter {
  if (!desk) return ALL;
  return { sql: `${alias}.listing_type = ?`, values: [desk === "rent" ? "rent" : "sale"] };
}

/**
 * Owner-side work on listings (Submissions, Change requests, Site visits): sale desk → sale,
 * rent desk → rent. The buy desk has none.
 */
export function ownerSideDeskFilter(desk: Desk | null, alias = "p"): SqlFilter {
  if (!desk) return ALL;
  if (desk === "buy") return NONE;
  return { sql: `${alias}.listing_type = ?`, values: [desk] };
}

/**
 * Enquiries on a desk. Needs `properties` joined as `pAlias` (LEFT JOIN is fine) and
 * `clients` as `cAlias` (LEFT JOIN). A linked client on a seeker desk (rent / buy) decides;
 * otherwise the listing: rent → rent desk, sale → buy desk. A linked client on the sale
 * desk (an owner who is also enquiring) doesn't hide the enquiry from the seeker desks.
 * The Sale view shows the sale side's enquiries (those of the buy desk).
 */
export function enquiryDeskFilter(desk: Desk | null, pAlias = "p", cAlias = "c"): SqlFilter {
  if (!desk) return ALL;
  // The Sale view covers the sale side, so its enquiries are the buyers' (buy desk).
  if (desk === "sale") desk = "buy";
  const fromListing = `CASE WHEN ${pAlias}.listing_type = 'rent' THEN 'rent' ELSE 'buy' END`;
  const client = clientDeskExpr(cAlias);
  return { sql: `(CASE WHEN ${cAlias}.id IS NOT NULL AND ${client} <> 'sale' THEN ${client} ELSE ${fromListing} END) = ?`, values: [desk] };
}

/** Deals on a desk (deals alias). Like clientDeskFilter, "sale" is the whole sale side (sale + buy desks). */
export function dealDeskFilter(desk: Desk | null, alias = "d"): SqlFilter {
  if (!desk) return ALL;
  if (desk === "sale") return { sql: `${alias}.desk IN ('sale', 'buy')`, values: [] };
  return { sql: `${alias}.desk = ?`, values: [desk] };
}

/**
 * Stage-history rows (client_stage_changes alias `sc`, clients LEFT JOINed as `cAlias`) on a
 * desk, matching clientDeskFilter: "sale" covers sale + buy. Rows without a desk (older
 * history) follow the lead's desk; a lead deleted forever with no desk recorded only counts
 * in the all-desks view.
 */
export function stageChangeDeskFilter(desk: Desk | null, scAlias = "sc", cAlias = "c"): SqlFilter {
  if (!desk) return ALL;
  const expr = `COALESCE(${scAlias}.desk, CASE WHEN ${cAlias}.id IS NOT NULL THEN ${clientDeskExpr(cAlias)} END)`;
  if (desk === "sale") return { sql: `${expr} IN ('sale', 'buy')`, values: [] };
  return { sql: `${expr} = ?`, values: [desk] };
}
