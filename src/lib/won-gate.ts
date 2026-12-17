import "server-only";
import type { Staff } from "./auth";
import { db } from "./db";
import type { LeadStage } from "./lead-stages-shared";

// An admin moving a lead to a "won" stage records its deal first (the Won pop-up,
// WonDealDialog → saveWonDeal), so every won lead is in Deals. Agents move leads as before.

export const NEEDS_DEAL_ERROR = "Record the deal to mark this lead won.";

/** True when this move must go through the Won pop-up: admin, won stage, no closed deal yet. */
export async function needsWonDeal(staff: Pick<Staff, "role">, clientId: string, stage: Pick<LeadStage, "kind">) {
  if (staff.role !== "admin" || stage.kind !== "won") return false;
  const deal = await db.one<{ id: string }>("SELECT id FROM deals WHERE client_id = ? AND status = 'closed' LIMIT 1", [clientId]);
  return !deal;
}
