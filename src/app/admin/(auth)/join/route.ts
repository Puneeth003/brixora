import type { NextRequest } from "next/server";

/**
 * The link in staff invites (email and WhatsApp): forwards to the set-password page with
 * the email filled in. A neutral address on purpose: Meta files a WhatsApp template whose
 * link says "forgot-password" as an authentication message, which can't carry a link.
 *
 * The redirect is relative: behind the host's proxy, request.nextUrl.origin is the
 * internal address (https://0.0.0.0:3000), not brixora.in.
 */
export function GET(request: NextRequest) {
  const email = request.nextUrl.searchParams.get("email") ?? "";
  const ok = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const to = `/admin/forgot-password${ok ? `?email=${encodeURIComponent(email)}` : ""}`;
  return new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store" } });
}
