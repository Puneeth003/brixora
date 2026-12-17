import { NextResponse, type NextRequest } from "next/server";

/**
 * The link in staff invites (email and WhatsApp): forwards to the set-password page with
 * the email filled in. A neutral address on purpose: Meta files a WhatsApp template whose
 * link says "forgot-password" as an authentication message, which can't carry a link.
 */
export function GET(request: NextRequest) {
  const email = request.nextUrl.searchParams.get("email") ?? "";
  const ok = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const to = new URL("/admin/forgot-password", request.nextUrl.origin);
  if (ok) to.searchParams.set("email", email);
  return NextResponse.redirect(to, 302);
}
