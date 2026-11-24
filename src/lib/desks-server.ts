import "server-only";
import { cookies } from "next/headers";
import type { Staff } from "./auth";
import { DESK_COOKIE, type Desk } from "./desks";

// Server side of desks.ts: which desk the signed-in staff member is looking at.

/** The desk a staff ID is fixed to (users.desk). Admins are never fixed: null. */
export function staffDesk(staff: Pick<Staff, "role" | "desk">): Desk | null {
  return staff.role === "admin" ? null : staff.desk;
}

/** Only admins switch desks; everyone else always works their own. */
export function canSwitchDesk(staff: Pick<Staff, "role">) {
  return staff.role === "admin";
}

/**
 * The admin desk switcher's choice from its cookie; null = all desks. The switch offers
 * Sale, Rent and All only, so an old "buy" cookie (from before the Sale view covered
 * buyers) counts as All, matching what the sidebar shows.
 */
export async function switcherDesk(): Promise<Desk | null> {
  const v = (await cookies()).get(DESK_COOKIE)?.value;
  return v === "sale" || v === "rent" ? v : null;
}

/**
 * The desk every list and count should be filtered by right now: a desk agent's own desk,
 * or for admins the switcher choice (null = all desks). Agents without a desk see all
 * desks, limited as before to their own clients by clientScope().
 */
/**
 * The desk for the Leads page (and its export): an admin's ?desk=sale|rent (the sidebar's
 * Sale leads / Rent leads links) wins over the switch; everyone else as activeDesk().
 */
export async function leadsDesk(staff: Pick<Staff, "role" | "desk">, sp: Record<string, string | string[] | undefined>): Promise<Desk | null> {
  if (canSwitchDesk(staff) && (sp.desk === "sale" || sp.desk === "rent")) return sp.desk;
  if (canSwitchDesk(staff) && sp.desk === "all") return null;
  return activeDesk(staff);
}

export async function activeDesk(staff: Pick<Staff, "role" | "desk">): Promise<Desk | null> {
  return canSwitchDesk(staff) ? switcherDesk() : staffDesk(staff);
}
