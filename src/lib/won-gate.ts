import "server-only";
import type { Staff } from "./auth";
import { db } from "./db";
import type { LeadStage } from "./lead-stages-shared";
import { ensurePendingDeal } from "./pending-deal";

// Every won lead ends up in Deals. An admin moving a lead to the "won" stage (whatever it is
// named) fills in its deal first (the Won pop-up, WonDealDialog → saveWonDeal); any other
// move to Won (an agent's, or a bulk move) creates the deal as "Commission pending" for an
// admin to check, close and pay out (afterWonMove).

export const NEEDS_DEAL_ERROR = "Record the deal to mark this lead won.";

/** True when this move must go through the Won pop-up: admin, won stage, no closed deal yet. */
export async function needsWonDeal(staff: Pick<Staff, "role">, clientId: string, stage: Pick<LeadStage, "kind">) {
  if (staff.role !== "admin" || stage.kind !== "won") return false;
  const deal = await db.one<{ id: string }>("SELECT id FROM deals WHERE client_id = ? AND status = 'closed' LIMIT 1", [clientId]);
  return !deal;
}

/** After a lead moved to a won stage: its pending deal, if it has no deal yet. Never fails the move. */
export async function afterWonMove(clientId: string, stage: Pick<LeadStage, "kind">, actorId: string | null) {
  if (stage.kind !== "won") return;
  try {
    await ensurePendingDeal(clientId, actorId);
  } catch (err) {
    console.error("[won] pending deal not created", clientId, err);
  }
}
