import { NextResponse, type NextRequest } from "next/server";
import { db, dbConfigured } from "@/lib/db";
import { slugify } from "@/lib/format";

// Real 404s for public pages whose subject doesn't exist (a listing, a locality, a shared
// shortlist). With Cache Components the page's own notFound() runs after the shell has
// been sent with a 200, so search engines saw "soft 404s". The check happens here, before
// rendering, with one small indexed query; the pages keep their own notFound() as well.
// Locality addresses are also made lowercase here, so /localities/KADRI works.

export const config = {
  matcher: ["/properties/:ref", "/localities/:slug", "/s/:token"],
};

/** Any address no route answers: Next renders the root not-found page with a 404 status. */
const NOT_FOUND_PATH = "/_missing-page";

const LOCALITY_TTL_MS = 60_000;
let localityCache: { slugs: Set<string>; until: number } | null = null;

async function localitySlugs() {
  if (localityCache && localityCache.until > Date.now()) return localityCache.slugs;
  const rows = await db.all<{ locality: string }>("SELECT DISTINCT locality FROM public_properties");
  const slugs = new Set(rows.map((r) => slugify(r.locality.trim())));
  localityCache = { slugs, until: Date.now() + LOCALITY_TTL_MS };
  return slugs;
}

async function exists(section: string, value: string): Promise<boolean> {
  if (section === "properties") {
    if (value.length > 40) return false;
    return Boolean(await db.one("SELECT 1 AS ok FROM public_properties WHERE reference_no = ? LIMIT 1", [value]));
  }
  if (section === "localities") return (await localitySlugs()).has(value);
  if (section === "s") {
    // Same shape check as isShortlistToken (lead-shortlist.ts).
    if (!/^[A-Za-z0-9_-]{22,48}$/.test(value)) return false;
    return Boolean(await db.one("SELECT 1 AS ok FROM lead_shortlists WHERE token = ? LIMIT 1", [value]));
  }
  return true;
}

export async function proxy(request: NextRequest) {
  const [, section, raw = ""] = request.nextUrl.pathname.split("/");
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url));
  }

  if (section === "localities" && value !== value.toLowerCase()) {
    const url = request.nextUrl.clone();
    url.pathname = `/localities/${encodeURIComponent(value.toLowerCase())}`;
    return NextResponse.redirect(url, 308);
  }

  // Demo mode (no database) or the database is unreachable: let the page decide.
  if (!dbConfigured) return NextResponse.next();
  try {
    if (await exists(section, value)) return NextResponse.next();
  } catch (error) {
    console.error("[proxy] existence check failed", error);
    return NextResponse.next();
  }
  return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url));
}
