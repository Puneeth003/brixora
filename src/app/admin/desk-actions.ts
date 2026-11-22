"use server";

import { cookies } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { DESK_COOKIE, isDesk } from "@/lib/desks";

// The admin sidebar's Sale / Rent tab (and its "every desk" pages): remembers which desk
// the lists show. Agents work a fixed desk and never reach this (requireAdmin).

export async function setDeskView(value: string): Promise<{ ok: boolean }> {
  await requireAdmin();
  const desk = isDesk(value) ? value : value === "all" ? "all" : null;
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
