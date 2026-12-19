import { greetName } from "./names";
import "server-only";
import { db } from "./db";
import { hmac } from "./crypto";
import { site } from "./site";
import type { ListingCard } from "./queries";

// Lead shortlists (feature: shortlist): listings an agent hand-picks for one client and
// sends as a private link, /s/<token>. The public side reads listings only through the
// public_properties view, so owner details never reach the page. Not to be confused with
// shortlist.ts, the visitor's own saved list.

/** Most listings one shortlist can hold. */
export const SHORTLIST_MAX_ITEMS = 20;

/** How long a new link works, in days. */
export const SHORTLIST_EXPIRY_DAYS = [14, 30, 60, 90] as const;
export const SHORTLIST_DEFAULT_EXPIRY_DAYS = 30;

/** Repeat views from the same address within this window count once. */
const VIEW_DEDUPE_MINUTES = 30;

/** randomToken() is 43 base64url chars; anything else is not a link we made. */
export const isShortlistToken = (t: string) => /^[A-Za-z0-9_-]{22,48}$/.test(t);

export const shortlistUrl = (token: string) => `${site.url}/s/${token}`;

export const firstName = (name: string) => greetName(name);

/** The WhatsApp message the agent sends with the link. */
export function shortlistMessage(clientName: string, brand: string, url: string, count: number) {
  const homes = count === 1 ? "a property" : `${count} properties`;
  return `Hi ${firstName(clientName)}, I've picked ${homes} that may suit you. Have a look and tap "I'm interested" on any you like: ${url}\n\n– ${brand}`;
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

// ---------------------------------------------------------------------------
// Public page
// ---------------------------------------------------------------------------

export type PublicShortlist = {
  id: string;
  clientId: string;
  clientFirstName: string;
  title: string | null;
  note: string | null;
  createdAt: string;
  expired: boolean;
  agent: { name: string | null; phone: string | null } | null;
  items: ListingCard[];
};

/** The shortlist behind a link, with its live listings in the agent's order. Null if no such link. */
export async function loadPublicShortlist(token: string): Promise<PublicShortlist | null> {
  if (!isShortlistToken(token)) return null;
  const s = await db.one<{
    id: string;
    client_id: string;
    client_name: string;
    title: string | null;
    note: string | null;
    created_at: string;
    expired: number;
    agent_name: string | null;
    agent_phone: string | null;
  }>(
    `SELECT s.id, s.client_id, c.name AS client_name, s.title, s.note, s.created_at,
            ((s.expires_at IS NOT NULL AND s.expires_at <= UTC_TIMESTAMP(3)) OR c.deleted_at IS NOT NULL) AS expired,
            u.name AS agent_name, u.work_phone AS agent_phone
       FROM lead_shortlists s JOIN clients c ON c.id = s.client_id LEFT JOIN users u ON u.id = s.created_by AND u.is_active = 1
      WHERE s.token = ?`,
    [token],
  );
  if (!s) return null;
  // A lead in Trash ends its links too: shown as "ended", with no listings.
  const expired = Boolean(Number(s.expired));
  // Only what the public view exposes: never the owner's name, phone or address.
  const items = expired
    ? []
    : await db.all<ListingCard>(
        `SELECT p.id, p.reference_no, p.listing_type, p.property_type, p.title, p.price, p.price_negotiable, p.locality, p.city,
                p.bedrooms, p.bathrooms, p.area_sqft, p.furnishing, p.featured, p.approved_at, p.cover_path, p.verified_at
           FROM lead_shortlist_items i JOIN public_properties p ON p.id = i.property_id
          WHERE i.shortlist_id = ? ORDER BY i.sort_order, p.reference_no`,
        [s.id],
      );
  return {
    id: s.id,
    clientId: s.client_id,
    clientFirstName: firstName(s.client_name),
    title: s.title,
    note: s.note,
    createdAt: iso(s.created_at)!,
    expired,
    agent: s.agent_name || s.agent_phone ? { name: s.agent_name ? firstName(s.agent_name) : null, phone: s.agent_phone } : null,
    items: items.map((p) => ({ ...p, price: Number(p.price), featured: Boolean(p.featured), price_negotiable: Boolean(p.price_negotiable) })),
  };
}

/**
 * Records that the list (propertyId null) or one listing on it was looked at. Returns true
 * the first time the list is ever opened, so the caller can log it on the client's timeline.
 */
export async function recordShortlistView(shortlistId: string, propertyId: string | null, ip: string | null) {
  // Keyed hash: a plain SHA-256 of an IPv4 address can be reversed by trying them all.
  const ipHash = ip ? hmac("shortlist-view", ip) : null;
  const recent = await db.count(
    `SELECT COUNT(*) FROM lead_shortlist_views
      WHERE shortlist_id = ? AND property_id <=> ? AND ip_hash <=> ? AND viewed_at > UTC_TIMESTAMP(3) - INTERVAL ${VIEW_DEDUPE_MINUTES} MINUTE`,
    [shortlistId, propertyId, ipHash],
  );
  if (!recent) await db.insert("lead_shortlist_views", { shortlist_id: shortlistId, property_id: propertyId, ip_hash: ipHash });
  // Conditional, so two tabs opening at once still log "first opened" only once.
  const first = await db.run("UPDATE lead_shortlists SET first_viewed_at = UTC_TIMESTAMP(3) WHERE id = ? AND first_viewed_at IS NULL", [shortlistId]);
  return first.affectedRows === 1;
}

// ---------------------------------------------------------------------------
// Client page (admin)
// ---------------------------------------------------------------------------

export type ShortlistItemSummary = { id: string; reference_no: string; title: string; live: boolean; views: number; lastViewedAt: string | null };

export type ShortlistSummary = {
  id: string;
  url: string;
  title: string | null;
  createdAt: string;
  creatorName: string | null;
  sentAt: string | null;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
  opens: number;
  expiresAt: string | null;
  expired: boolean;
  items: ShortlistItemSummary[];
};

/** Past shortlists for one client, newest first. Callers check the staff member may see the client. */
export async function clientShortlists(clientId: string, limit = 20): Promise<ShortlistSummary[]> {
  const lists = await db.all<{
    id: string;
    token: string;
    title: string | null;
    created_at: string;
    creator_name: string | null;
    sent_at: string | null;
    first_viewed_at: string | null;
    expires_at: string | null;
    expired: number;
  }>(
    `SELECT s.id, s.token, s.title, s.created_at, u.name AS creator_name, s.sent_at, s.first_viewed_at, s.expires_at,
            (s.expires_at IS NOT NULL AND s.expires_at <= UTC_TIMESTAMP(3)) AS expired
       FROM lead_shortlists s LEFT JOIN users u ON u.id = s.created_by
      WHERE s.client_id = ? ORDER BY s.created_at DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
    [clientId],
  );
  if (!lists.length) return [];
  const ids = lists.map((l) => l.id);
  const [items, views] = await Promise.all([
    db.all<{ shortlist_id: string; id: string; reference_no: string; title: string; live: number }>(
      `SELECT i.shortlist_id, p.id, p.reference_no, p.title, (pp.id IS NOT NULL) AS live
         FROM lead_shortlist_items i JOIN properties p ON p.id = i.property_id LEFT JOIN public_properties pp ON pp.id = p.id
        WHERE i.shortlist_id IN (?) ORDER BY i.sort_order`,
      [ids],
    ),
    db.all<{ shortlist_id: string; property_id: string | null; n: number; last_at: string }>(
      `SELECT shortlist_id, property_id, COUNT(*) AS n, MAX(viewed_at) AS last_at
         FROM lead_shortlist_views WHERE shortlist_id IN (?) GROUP BY shortlist_id, property_id`,
      [ids],
    ),
  ]);
  const viewOf = (sid: string, pid: string | null) => views.find((v) => v.shortlist_id === sid && v.property_id === pid);
  return lists.map((l) => {
    const opened = viewOf(l.id, null);
    return {
      id: l.id,
      url: shortlistUrl(l.token),
      title: l.title,
      createdAt: iso(l.created_at)!,
      creatorName: l.creator_name,
      sentAt: iso(l.sent_at),
      firstViewedAt: iso(l.first_viewed_at),
      lastViewedAt: iso(opened?.last_at),
      opens: Number(opened?.n ?? 0),
      expiresAt: iso(l.expires_at),
      expired: Boolean(Number(l.expired)),
      items: items
        .filter((i) => i.shortlist_id === l.id)
        .map((i) => {
          const v = viewOf(l.id, i.id);
          return { id: i.id, reference_no: i.reference_no, title: i.title, live: Boolean(Number(i.live)), views: Number(v?.n ?? 0), lastViewedAt: iso(v?.last_at) };
        }),
    };
  });
}
