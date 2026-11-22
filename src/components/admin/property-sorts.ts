// Sort options for the admin property lists (Submissions, Listings). Keys come from the
// URL, so only these fixed ORDER BY clauses ever reach SQL. "p" is properties, "u" the owner.
export const PROPERTY_SORTS = [
  { key: "newest", label: "Newest first", sql: "p.submitted_at DESC" },
  { key: "oldest", label: "Oldest first", sql: "p.submitted_at ASC" },
  { key: "title_az", label: "Title A–Z", sql: "p.title ASC" },
  { key: "title_za", label: "Title Z–A", sql: "p.title DESC" },
  { key: "price_low", label: "Price: low to high", sql: "p.price ASC" },
  { key: "price_high", label: "Price: high to low", sql: "p.price DESC" },
  { key: "locality", label: "Locality A–Z", sql: "p.locality ASC, p.title ASC" },
  { key: "owner", label: "Owner name A–Z", sql: "u.name IS NULL, u.name ASC" },
] as const;

/** The chosen sort, or "" when the URL has none (or an unknown one). */
export function sortKey(v: string | string[] | undefined) {
  return PROPERTY_SORTS.find((s) => s.key === v)?.key ?? "";
}

/** ORDER BY for the chosen sort, else the page's own default. Ties keep a stable order. */
export function sortSql(key: string, fallback: string) {
  return `${PROPERTY_SORTS.find((s) => s.key === key)?.sql ?? fallback}, p.id`;
}
