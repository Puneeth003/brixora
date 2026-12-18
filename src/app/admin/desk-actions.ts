"use server";

import { cookies } from "next/headers";
import { requireFullAdmin } from "@/lib/auth";
import { DESK_COOKIE } from "@/lib/desks";

// The admin sidebar's Sale / Rent tab (and its "every desk" pages): remembers which desk
// the lists show. Agents work a fixed desk and never reach this (requireFullAdmin).

export async function setDeskView(value: string): Promise<{ ok: boolean }> {
  await requireFullAdmin();
  // Sale, Rent or All: the Sale view already covers the buy desk, so "buy" isn't a choice.
  const desk = value === "sale" || value === "rent" || value === "all" ? value : null;
  if (!desk) return { ok: false };
  (await cookies()).set(DESK_COOKIE, desk, {
    path: "/admin",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
  });
  return { ok: true };
}
