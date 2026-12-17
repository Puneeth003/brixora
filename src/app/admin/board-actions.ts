"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { changeClientStage, loadClientFor } from "@/lib/crm";
import { clientDesk, deskLabel } from "@/lib/desks";
import { findStage, stagesFor } from "@/lib/lead-stages";
import { afterWonMove, NEEDS_DEAL_ERROR, needsWonDeal } from "@/lib/won-gate";

// Leads board (Clients → Board): moving a card to another stage. Re-checks the session and
// that this staff member may see the lead; the move only happens when the lead is still
// in the stage the board showed (changeClientStage is conditional), and it is logged on
// the timeline as "From → To".

export type MoveResult =
  | { ok: true }
  | { ok: false; reason: "stale" | "not_found" | "invalid" | "needs_reason" | "needs_deal"; error: string };

export async function moveBoardCard(input: { clientId: string; from: string; to: string; lostReason?: string | null }): Promise<MoveResult> {
  const staff = await requireStaff();
  const from = String(input.from ?? "");
  const to = String(input.to ?? "");
  const client = await loadClientFor(staff, String(input.clientId ?? ""));
  if (!client) return { ok: false, reason: "not_found", error: "This lead is no longer available." };
  if (client.status !== from) return { ok: false, reason: "stale", error: `Someone else moved ${client.name} meanwhile.` };
  if (from === to) return { ok: true };

  const desk = clientDesk(client);
  const stage = findStage(await stagesFor(desk), to);
  if (!stage) return { ok: false, reason: "invalid", error: `${deskLabel(desk)} has no such stage for ${client.name}.` };
  const lostReason = typeof input.lostReason === "string" ? input.lostReason.trim().slice(0, 255) : "";
  if (stage.kind === "lost" && !lostReason) return { ok: false, reason: "needs_reason", error: "Add a reason for losing this lead." };
  if (await needsWonDeal(staff, client.id, stage)) return { ok: false, reason: "needs_deal", error: NEEDS_DEAL_ERROR };

  // Moves only if the lead is still in `from` (what the board showed).
  const moved = await changeClientStage({ ...client, status: from }, to, { actorId: staff.userId, lostReason: lostReason || null });
  if (!moved) return { ok: false, reason: "stale", error: `Someone else moved ${client.name} meanwhile.` };
  await afterWonMove(client.id, stage, staff.userId);
  revalidatePath("/admin", "layout");
  return { ok: true };
}
