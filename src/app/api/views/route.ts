import { connection } from "next/server";
import { dbConfigured } from "@/lib/db";
import { recordView } from "@/lib/listing-stats";

// Counts a view of a public listing (feature owner_perf). Called once per visitor per day
// by ViewTracker on /properties/[ref]. Only live listings count (checked against
// public_properties in recordView). The answer is always 204 so a caller learns nothing.

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|headless|lighthouse|curl|wget|python|httpclient|axios|node-fetch/i;

// Per-process limits: one IP may count each listing once a day, and at most
// IP_MAX views in IP_WINDOW_MS. Memory is bounded; it resets on restart, which is fine.
const IP_MAX = 60;
const IP_WINDOW_MS = 10 * 60_000;
const MAX_KEYS = 20_000;
const ipHits = new Map<string, number[]>();
const seen = new Map<string, number>(); // "ip|property|day" -> expiry ms

function prune(now: number) {
  if (seen.size > MAX_KEYS) for (const [k, exp] of seen) if (exp < now || seen.size > MAX_KEYS / 2) seen.delete(k);
  if (ipHits.size > MAX_KEYS) for (const [k, hits] of ipHits) if (!hits.length || hits[hits.length - 1] < now - IP_WINDOW_MS || ipHits.size > MAX_KEYS / 2) ipHits.delete(k);
}

function allowed(ip: string, propertyId: string, now: number) {
  prune(now);
  const day = new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const key = `${ip}|${propertyId}|${day}`;
  if ((seen.get(key) ?? 0) > now) return false;
  const hits = (ipHits.get(ip) ?? []).filter((t) => t > now - IP_WINDOW_MS);
  if (hits.length >= IP_MAX) {
    ipHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  ipHits.set(ip, hits);
  seen.set(key, now + 86_400_000);
  return true;
}

/**
 * The caller's address as the host's proxy saw it. The client can send any X-Forwarded-For
 * (and CF-Connecting-IP; the site is not behind Cloudflare), so only the proxy's own values
 * count: X-Real-IP, else the last X-Forwarded-For entry, which the proxy appends.
 */
function clientIp(h: Headers) {
  const real = h.get("x-real-ip")?.trim();
  if (real) return real;
  const last = h.get("x-forwarded-for")?.split(",").pop()?.trim();
  return last || "unknown";
}

const done = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  await connection();
  const h = request.headers;
  // Same-site browsers only: no cross-site posts, no obvious bots.
  // Modern browsers send Sec-Fetch-Site; the Origin check is only a fallback, because behind
  // the host's proxy the Host header may not be the public domain.
  // A request that sends neither header is not a browser fetch and is not counted.
  const site = h.get("sec-fetch-site");
  if (site && site !== "same-origin") return done();
  const origin = h.get("origin");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!site) {
    if (!origin || !host) return done();
    try {
      if (new URL(origin).host !== host) return done();
    } catch {
      return done();
    }
  }
  if (BOT_RE.test(h.get("user-agent") ?? "") || !h.get("user-agent")) return done();

  let id = "";
  try {
    const body = (await request.json()) as { propertyId?: unknown };
    id = typeof body?.propertyId === "string" ? body.propertyId : "";
  } catch {
    return done();
  }
  if (!ID_RE.test(id) || !dbConfigured) return done();

  const ip = clientIp(h);
  const now = Date.now();
  if (!allowed(ip, id.toLowerCase(), now)) return done();

  try {
    await recordView(id, now);
  } catch (error) {
    console.error("[views] record", error);
  }
  return done();
}
