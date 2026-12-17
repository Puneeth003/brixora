import "server-only";
import { db, uuid, type Db } from "./db";
import { logClientActivity } from "./crm";
import { dealPrefill } from "./deal-prefill";

// A lead moved to Won without the Won pop-up (an agent's move, or a bulk move) still lands
// in Deals: a deal in progress — "Commission pending" — pre-filled from the lead, its
// listing and Settings → Commission. An admin checks the fee and shares, closes it, then
// marks each person paid. Nothing is created when the lead already has a live deal.

const num = (s: string) => {
  const n = Number(s.replace(/[,\s₹%]/g, ""));
  return s.trim() && Number.isFinite(n) && n >= 0 ? n : null;
};

/** Creates the lead's pending deal if it has none in progress or closed. Returns its id, or null. */
export async function ensurePendingDeal(clientId: string, actorId: string | null, tx: Db = db): Promise<string | null> {
  const existing = await tx.one<{ id: string }>("SELECT id FROM deals WHERE client_id = ? AND status IN ('in_progress', 'closed') LIMIT 1", [clientId]);
  if (existing) return null;
  const { client, initial: f } = await dealPrefill({ clientId });
  if (!client) return null;

  const value = num(f.deal_value) ?? 0;
  const feePct = num(f.fee_pct);
  const fee = num(f.fee_amount) ?? (feePct !== null ? Math.round((value * feePct) / 100) : 0);
  const team = f.staff.map((s) => ({ user_id: s.user_id, share_pct: num(s.share_pct) }));
  const title = (f.title.length >= 3 ? f.title : `Deal · ${client.name}`).slice(0, 160);
  const id = uuid();
  await tx.insert("deals", {
    id,
    client_id: client.id,
    property_id: f.property_id || null,
    desk: f.desk || "sale",
    deal_type: f.deal_type,
    title,
    deal_value: value,
    fee_pct: feePct,
    fee_amount: fee,
    // The first person mirrors into agent_id for older reports (see deal-actions saveTeam).
    agent_id: team[0]?.user_id ?? null,
    agent_share_pct: team[0]?.share_pct ?? null,
    partner_id: f.partner_id || null,
    partner_share_pct: f.partner_id ? num(f.partner_share_pct) : null,
    created_by: actorId,
  });
  for (const [i, m] of team.entries()) await tx.insert("deal_staff", { deal_id: id, user_id: m.user_id, share_pct: m.share_pct, sort: i });
  await logClientActivity({ clientId: client.id, type: "deal", body: `Deal recorded, commission pending: ${title}`, propertyId: f.property_id || null, actorId }, tx);
  return id;
}
