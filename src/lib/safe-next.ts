// Where to send a staff member after they sign in (?next=…). Like the member login's
// SAFE_NEXT check (app/(site)/login), only paths we know are allowed: here, same-site
// /admin pages, never the sign-in screens themselves, so ?next= can't send anyone elsewhere.

/** Request header the proxy (src/proxy.ts) sets on /admin requests: the path being opened. */
export const ADMIN_PATH_HEADER = "x-brx-admin-path";

const ADMIN_PATH = /^\/admin(\/|\?|$)/;
const AUTH_PAGES = /^\/admin\/(login|mfa|forgot-password)(\/|\?|$)/;

export function safeAdminNext(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw || raw.length > 1000) return null;
  // No backslashes, "//", whitespace or control characters (browsers bend these into other URLs).
  if (/[\\\s\u0000-\u001f\u007f]|\/\//.test(raw)) return null;
  if (!ADMIN_PATH.test(raw) || AUTH_PAGES.test(raw)) return null;
  try {
    const base = "https://brixora.invalid";
    const url = new URL(raw, base);
    if (url.origin !== base || !ADMIN_PATH.test(url.pathname) || AUTH_PAGES.test(url.pathname)) return null;
  } catch {
    return null;
  }
  return raw;
}

/** "?next=…" for the login / 2FA pages, or "" when there is nothing worth carrying. */
export function nextQuery(raw: unknown): string {
  const next = safeAdminNext(raw);
  return next && next !== "/admin" ? `?next=${encodeURIComponent(next)}` : "";
}
