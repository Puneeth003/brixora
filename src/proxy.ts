import { NextResponse, type NextRequest } from "next/server";
import { db, dbConfigured } from "@/lib/db";
import { slugify } from "@/lib/format";
import { hmac, sha256 } from "@/lib/crypto";
import { AGENT_DEFAULT, homeFor, parsePermissions, permissionForPath } from "@/lib/permissions";
import { ADMIN_PATH_HEADER } from "@/lib/safe-next";
import { PAGE_GRANT_HEADER } from "@/lib/page-grant";

// Real 404s for public pages whose subject doesn't exist (a listing, a locality, a shared
// shortlist). With Cache Components the page's own notFound() runs after the shell has
// been sent with a 200, so search engines saw "soft 404s". The check happens here, before
// rendering, with one small indexed query; the pages keep their own notFound() as well.
// Locality addresses are also made lowercase here, so /localities/KADRI works.

export const config = {
  matcher: ["/properties/:ref", "/localities/:slug", "/s/:token", "/admin", "/admin/:path*"],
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

/**
 * Tick-based page access (permissions.ts) for every /admin request. Admins and partners pass
 * (their pages guard themselves). An agent opening a page that isn't ticked for them is sent
 * to their first ticked page; a ticked page gets a signed grant header that lets requireAdmin
 * accept them on admin-only pages. Incoming copies of that header are always dropped.
 */
async function adminAccess(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const headers = new Headers(request.headers);
  headers.delete(PAGE_GRANT_HEADER);
  headers.set(ADMIN_PATH_HEADER, path + request.nextUrl.search);
  const pass = () => NextResponse.next({ request: { headers } });

  const key = permissionForPath(path);
  const token = request.cookies.get("brx_admin")?.value;
  if (!key || !token || !dbConfigured) return pass();
  const sessionId = sha256(token);
  let row: { role: string; agent_type: string | null; perms: string | null } | null;
  try {
    row = await db.one(
      `SELECT u.role, u.agent_type, (SELECT a.value FROM app_config a WHERE a.name = CONCAT('perms:', u.id)) AS perms
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ? AND s.kind = 'admin' AND s.expires_at > UTC_TIMESTAMP(3) AND u.is_active = 1`,
      [sessionId],
    );
  } catch (error) {
    // The page's own guard still runs; admin-only pages stay closed to agents without a grant.
    console.error("[proxy] access check failed", error);
    return pass();
  }
  if (!row || row.role !== "agent" || row.agent_type === "broker") return pass();

  const perms = parsePermissions(row.perms) ?? AGENT_DEFAULT;
  if (!perms.includes(key)) {
    const home = homeFor(perms);
    if (home === path) return pass();
    const url = request.nextUrl.clone();
    url.pathname = home;
    url.search = "";
    return NextResponse.redirect(url);
  }
  try {
    headers.set(PAGE_GRANT_HEADER, hmac("page-grant", sessionId));
  } catch {
    // No AUTH_SECRET: no grant, so admin-only pages stay admin-only.
  }
  return pass();
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/admin" || request.nextUrl.pathname.startsWith("/admin/")) return adminAccess(request);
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
