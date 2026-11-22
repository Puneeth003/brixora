import { NextResponse } from "next/server";
import { checkStaff } from "@/lib/auth";
import { DESK_COOKIE, isDesk } from "@/lib/desks";

// Sidebar links for admins: /admin/go?desk=sale&to=/admin/listings sets the desk the lists
// show (For sale / For rent / all) and opens the page. Agents work a fixed desk, so for
// them it only redirects. `to` must be an /admin path on this site.

export async function GET(request: Request) {
  const url = new URL(request.url);
  const to = url.searchParams.get("to") ?? "/admin";
  const target = /^\/admin(\/[\w\-/]*)?(\?[\w=&%\-.]*)?$/.test(to) && !to.startsWith("//") ? to : "/admin";

  const check = await checkStaff();
  if (check.status !== "ok") return NextResponse.redirect(new URL("/admin/login", url), 303);

  const res = NextResponse.redirect(new URL(target, url), 303);
  const desk = url.searchParams.get("desk");
  if (check.role === "admin" && (isDesk(desk) || desk === "all")) {
    res.cookies.set(DESK_COOKIE, desk, {
      path: "/admin",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  return res;
}
