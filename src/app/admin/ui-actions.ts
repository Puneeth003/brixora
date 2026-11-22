"use server";

import { cookies } from "next/headers";
import { requireStaff } from "@/lib/auth";

// Per-browser admin view preferences (e.g. which table columns to show).

/** Cookies a table may save its column choice in. */
const COLUMN_COOKIES = new Set(["brx_enquiry_cols"]);

export async function saveTableColumns(cookie: string, keys: string[]) {
  await requireStaff();
  if (!COLUMN_COOKIES.has(cookie)) return;
  const value = keys.filter((k) => /^[a-z_]{1,30}$/.test(k)).slice(0, 30).join(",");
  (await cookies()).set(cookie, value, { path: "/admin", httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 365 });
}
