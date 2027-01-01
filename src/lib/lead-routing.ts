import "server-only";
import { notifyLeadAssigned, notifyLeadOffer } from "./push-events";
import { db, transaction, uuid } from "./db";
import { logClientActivity } from "./crm";
import { displayPhone, formatPrice } from "./format";
import { nextInRule, ruleById, type Agent, type RuleMeta } from "./assign-rules";
import { staffName } from "./teams";
import { site } from "./site";
import { normalizePhone, notify } from "./whatsapp";
import type { Desk } from "./desks";

// What lead routing does after a rule decides (assign.ts calls these), and the every-minute
// work (processRouting, from the cron):
//   * recordHandout: the routing log (daily caps) and the lead's routing state, which starts
//     the "not contacted in N minutes" timer when the rule has one;
//   * shareLead: co-owners for a shared lead;
//   * offerLead / claimOffer: a lead offered to many people, first to take it wins;
//   * processRouting: offers nobody took (claim fallback) and leads nobody contacted in time.
// Every change to a lead's owner is conditional, so a person reassigning by hand, a claim and
// the cron can never overwrite each other. Never throws into callers.

const FIRST_CALLBACK_MS = 2 * 60 * 60 * 1000;
/** Contact types that stop the not-contacted timer (crm.ts CONTACT_ACTIVITY_TYPES). */
const CONTACT_TYPES = ["call", "whatsapp", "email", "meeting", "site_visit"];

type How = "rule" | "round_robin" | "claim" | "shared" | "reassign" | "fallback";

const who = (a: { name: string | null; email: string | null }) => staffName(a);

/** Logs a hand-out and (re)starts the lead's routing state. */
export async function recordHandout(clientId: string, agent: Agent, how: How, rule: RuleMeta | null, tried: string[] = []) {
  try {
    await db.run("INSERT INTO lead_routing_log (client_id, user_id, rule_id, how) VALUES (?, ?, ?, ?)", [clientId, agent.id, rule?.id ?? null, how]);
    if (how === "shared") return;
    const now = new Date();
    const due = rule?.reassignMinutes ? new Date(now.getTime() + rule.reassignMinutes * 60_000) : null;
    const list = [...new Set([...tried, agent.id])];
    await db.run(
      `INSERT INTO lead_routing (client_id, rule_id, owner_id, assigned_at, reassign_due_at, reassign_count, tried)
       VALUES (?, ?, ?, ?, ?, 0, ?)
       ON DUPLICATE KEY UPDATE rule_id = VALUES(rule_id), owner_id = VALUES(owner_id), assigned_at = VALUES(assigned_at),
         reassign_due_at = VALUES(reassign_due_at), tried = VALUES(tried),
         reassign_count = IF(? = 'reassign', reassign_count, 0)`,
      [clientId, rule?.id ?? null, agent.id, now, due, JSON.stringify(list), how],
    );
  } catch (err) {
    console.error("[routing] record failed", err);
  }
}

/** Adds co-owners to a lead (shared routing). */
export async function shareLead(clientId: string, owners: Agent[], rule: RuleMeta | null, addedBy: string | null = null) {
  if (!owners.length) return;
  try {
    for (const a of owners) {
      await db.run("INSERT IGNORE INTO client_owners (client_id, user_id, added_by) VALUES (?, ?, ?)", [clientId, a.id, addedBy]);
      await db.run("INSERT INTO lead_routing_log (client_id, user_id, rule_id, how) VALUES (?, ?, ?, 'shared')", [clientId, a.id, rule?.id ?? null]);
    }
    await logClientActivity({ clientId, type: "note", body: `Shared with ${owners.map(who).join(", ")}${rule ? ` (rule: ${rule.name})` : ""}.`, actorId: addedBy });
  } catch (err) {
    console.error("[routing] share failed", err);
  }
}

type LeadBrief = { id: string; name: string; phone: string; type: string; listing_type: string | null; bedrooms: number | null; budget_max: number | null; localities: string | null };

async function brief(clientId: string) {
  return db.one<LeadBrief>("SELECT id, name, phone, type, listing_type, bedrooms, budget_max, localities FROM clients WHERE id = ?", [clientId]);
}

/** What the lead is after, in a few words ("to rent, 2 BHK, up to ₹25,000, in Kadri"). */
export function wants(c: Pick<LeadBrief, "type" | "listing_type" | "bedrooms" | "budget_max" | "localities">) {
  const parts = [c.listing_type === "rent" ? "to rent" : c.type === "seller" || c.type === "landlord" ? `a ${c.type}` : "to buy"];
  if (c.bedrooms) parts.push(`${c.bedrooms} BHK`);
  if (c.budget_max) parts.push(`up to ${formatPrice(Number(c.budget_max), c.listing_type === "rent" ? "rent" : "sale")}`);
  if (c.localities) parts.push(`in ${c.localities}`);
  return parts.join(", ");
}

async function phones(ids: string[]) {
  if (!ids.length) return [];
  return db.all<{ id: string; phone: string | null }>("SELECT id, phone FROM users WHERE id IN (?) AND is_active = 1 AND phone IS NOT NULL", [ids]);
}

/** Tells a new owner on WhatsApp (staff_new_lead), when the template is set up. */
export async function alertOwner(agentId: string, clientId: string) {
  try {
    const [c, p] = await Promise.all([brief(clientId), phones([agentId])]);
    if (!c || !p[0]?.phone) return;
    await notify(normalizePhone(p[0].phone), "staff_new_lead", [c.name, displayPhone(c.phone), wants(c), `${site.url}/admin/clients/${c.id}`]);
  } catch (err) {
    console.error("[routing] owner alert failed", err);
  }
}

// ---------------------------------------------------------------------------
// Offers: first to take it wins
// ---------------------------------------------------------------------------

/** Offers an unassigned lead to many people at once. Returns the offer id. */
export async function offerLead(clientId: string, recipients: Agent[], rule: RuleMeta): Promise<string | null> {
  try {
    const open = await db.one<{ id: string }>("SELECT id FROM lead_offers WHERE client_id = ? AND status = 'open'", [clientId]);
    if (open) return open.id;
    const id = uuid();
    await transaction(async (tx) => {
      await tx.insert("lead_offers", { id, client_id: clientId, rule_id: rule.id, expires_at: new Date(Date.now() + rule.claimMinutes * 60_000) });
      for (const r of recipients) await tx.run("INSERT IGNORE INTO lead_offer_recipients (offer_id, user_id) VALUES (?, ?)", [id, r.id]);
    });
    await logClientActivity({
      clientId,
      type: "note",
      body: `Offered to ${recipients.length} ${recipients.length === 1 ? "person" : "people"} (${recipients.map(who).join(", ")}): the first to take it gets it. Open for ${rule.claimMinutes} min (rule: ${rule.name}).`,
    });
    notifyLeadOffer(clientId, recipients.map((r) => r.id), rule.claimMinutes);
    const c = await brief(clientId);
    if (c) {
      const link = `${site.url}/admin/claims`;
      for (const p of await phones(recipients.map((r) => r.id))) {
        await notify(normalizePhone(p.phone as string), "staff_lead_offer", [c.name.split(/\s+/)[0] || "A new lead", wants(c), String(rule.claimMinutes), link]).catch(() => null);
      }
    }
    return id;
  } catch (err) {
    console.error("[routing] offer failed", err);
    return null;
  }
}

export type ClaimResult = { ok: true; clientId: string } | { ok: false; error: string };

/** The first to take an offer gets the lead. */
export async function claimOffer(offerId: string, userId: string): Promise<ClaimResult> {
  const offer = await db.one<{ id: string; client_id: string; rule_id: number | null; status: string; expires_at: string }>(
    `SELECT o.id, o.client_id, o.rule_id, o.status, o.expires_at FROM lead_offers o
       JOIN lead_offer_recipients r ON r.offer_id = o.id AND r.user_id = ? WHERE o.id = ?`,
    [userId, offerId],
  );
  if (!offer) return { ok: false, error: "This lead wasn't offered to you." };
  if (offer.status !== "open") return { ok: false, error: offer.status === "claimed" ? "Someone else took this lead first." : "This offer has closed." };

  const won = await transaction(async (tx) => {
    const took = await tx.run(
      "UPDATE lead_offers SET status = 'claimed', claimed_by = ?, claimed_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'open' AND expires_at > UTC_TIMESTAMP(3)",
      [userId, offerId],
    );
    if (!took.affectedRows) return "closed" as const;
    const set = await tx.run(
      "UPDATE clients SET assigned_to = ?, next_follow_up = COALESCE(next_follow_up, ?) WHERE id = ? AND assigned_to IS NULL AND deleted_at IS NULL",
      [userId, new Date(Date.now() + FIRST_CALLBACK_MS), offer.client_id],
    );
    if (!set.affectedRows) {
      await tx.run("UPDATE lead_offers SET status = 'cancelled', claimed_by = NULL, claimed_at = NULL, outcome = 'already assigned' WHERE id = ?", [offerId]);
      return "taken" as const;
    }
    return "ok" as const;
  });
  if (won === "closed") return { ok: false, error: "Too late: someone else took it, or the offer ran out." };
  if (won === "taken") return { ok: false, error: "This lead was given to someone in the meantime." };

  const [u, rule] = await Promise.all([
    db.one<{ name: string | null; email: string | null }>("SELECT name, email FROM users WHERE id = ?", [userId]),
    offer.rule_id ? ruleById(offer.rule_id) : null,
  ]);
  const name = u ? who(u) : "agent";
  await db.update("users", { last_assigned_at: new Date() }, "id = ?", [userId]);
  await logClientActivity({ clientId: offer.client_id, type: "assigned", body: `Taken by ${name} (first to take the offer).`, actorId: userId });
  await recordHandout(offer.client_id, { id: userId, name: u?.name ?? null, email: u?.email ?? null }, "claim", rule ? ruleMeta(rule) : null);
  return { ok: true, clientId: offer.client_id };
}

function ruleMeta(r: NonNullable<Awaited<ReturnType<typeof ruleById>>>): RuleMeta {
  return {
    id: Number(r.id),
    name: r.name,
    distribution: r.distribution,
    claimMinutes: Number(r.claim_minutes) || 10,
    claimFallback: r.claim_fallback,
    claimFallbackUserId: r.claim_fallback_user_id,
    reassignMinutes: r.reassign_minutes ? Number(r.reassign_minutes) : null,
    reassignTo: r.reassign_to,
    reassignUserId: r.reassign_user_id,
    reassignMax: Number(r.reassign_max ?? 2),
  };
}

/** Gives a lead to one person (conditional on its owner still being `expected`) and logs it. */
async function handTo(clientId: string, agent: Agent, expected: string | null, how: How, rule: RuleMeta | null, note: string, tried: string[] = []) {
  const res = await db.run(
    `UPDATE clients SET assigned_to = ?, next_follow_up = CASE WHEN status NOT IN ('won', 'lost') THEN COALESCE(next_follow_up, ?) ELSE next_follow_up END
      WHERE id = ? AND deleted_at IS NULL AND assigned_to <=> ?`,
    [agent.id, new Date(Date.now() + FIRST_CALLBACK_MS), clientId, expected],
  );
  if (!res.affectedRows) return false;
  await db.update("users", { last_assigned_at: new Date() }, "id = ?", [agent.id]);
  await logClientActivity({ clientId, type: "assigned", body: `${note} → ${who(agent)}`, actorId: null });
  await recordHandout(clientId, agent, how, rule, tried);
  await alertOwner(agent.id, clientId);
  notifyLeadAssigned(clientId, agent.id, null);
  return true;
}

async function userAgent(id: string | null): Promise<Agent | null> {
  if (!id) return null;
  return db.one<Agent>(
    "SELECT id, name, email FROM users WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type = 'agent')",
    [id],
  );
}

/** The manager of a person's team(s): the first active one found. */
async function managerOf(userId: string): Promise<Agent | null> {
  return db.one<Agent>(
    `SELECT u.id, u.name, u.email FROM team_members me
       JOIN teams t ON t.id = me.team_id AND t.is_active = 1
       JOIN team_members m ON m.team_id = me.team_id AND m.role = 'manager' AND m.user_id <> me.user_id
       JOIN users u ON u.id = m.user_id AND u.is_active = 1
      WHERE me.user_id = ? ORDER BY t.kind = 'team' DESC, u.name LIMIT 1`,
    [userId],
  );
}

// ---------------------------------------------------------------------------
// Every minute (cron)
// ---------------------------------------------------------------------------

type Expired = { id: string; client_id: string; rule_id: number | null; desk: Desk | null; assigned_to: string | null; deleted_at: string | null; status: string };

async function expireOffers(now: Date) {
  const rows = await db.all<Expired>(
    `SELECT o.id, o.client_id, o.rule_id, c.desk, c.assigned_to, c.deleted_at, c.status
       FROM lead_offers o JOIN clients c ON c.id = o.client_id
      WHERE o.status = 'open' AND o.expires_at <= ? ORDER BY o.expires_at LIMIT 100`,
    [now],
  );
  let n = 0;
  for (const o of rows) {
    const closed = await db.run("UPDATE lead_offers SET status = 'expired' WHERE id = ? AND status = 'open'", [o.id]);
    if (!closed.affectedRows) continue;
    n++;
    if (o.assigned_to || o.deleted_at || o.status === "won" || o.status === "lost") {
      await db.run("UPDATE lead_offers SET outcome = 'lead already handled' WHERE id = ?", [o.id]);
      continue;
    }
    const rule = o.rule_id ? await ruleById(o.rule_id) : null;
    const m = rule ? ruleMeta(rule) : null;
    const fallback = m?.claimFallback ?? "unassigned";
    let agent: Agent | null = null;
    if (fallback === "user") agent = await userAgent(m?.claimFallbackUserId ?? null);
    else if (fallback === "in_turn" && m && o.desk) agent = (await nextInRule(m.id, o.desk, []))?.agent ?? null;
    if (agent) {
      const ok = await handTo(o.client_id, agent, null, "fallback", m, "Nobody took the offer in time");
      await db.run("UPDATE lead_offers SET outcome = ? WHERE id = ?", [ok ? `given to ${who(agent)}` : "lead already handled", o.id]);
    } else {
      await db.run("UPDATE lead_offers SET outcome = 'left in Unassigned leads' WHERE id = ?", [o.id]);
      await logClientActivity({ clientId: o.client_id, type: "note", body: "Nobody took the offer in time: the lead is waiting in Unassigned leads." });
    }
  }
  return n;
}

type Due = { client_id: string; rule_id: number | null; owner_id: string | null; assigned_at: string | null; reassign_count: number; tried: string[] | string | null; assigned_to: string | null; desk: Desk | null; status: string; deleted_at: string | null };

async function reassignStale(now: Date) {
  const rows = await db.all<Due>(
    `SELECT r.client_id, r.rule_id, r.owner_id, r.assigned_at, r.reassign_count, r.tried, c.assigned_to, c.desk, c.status, c.deleted_at
       FROM lead_routing r JOIN clients c ON c.id = r.client_id
      WHERE r.reassign_due_at IS NOT NULL AND r.reassign_due_at <= ? ORDER BY r.reassign_due_at LIMIT 100`,
    [now],
  );
  let n = 0;
  for (const r of rows) {
    const stop = () => db.run("UPDATE lead_routing SET reassign_due_at = NULL WHERE client_id = ?", [r.client_id]);
    // Someone changed the owner by hand, the lead closed or went to Trash: the timer ends.
    if (!r.owner_id || r.assigned_to !== r.owner_id || r.deleted_at || r.status === "won" || r.status === "lost") {
      await stop();
      continue;
    }
    const contacted = await db.count(
      `SELECT COUNT(*) FROM client_activities WHERE client_id = ? AND actor_id IS NOT NULL AND type IN (?) AND created_at >= ?`,
      [r.client_id, CONTACT_TYPES, r.assigned_at ?? now],
    );
    const rule = r.rule_id ? await ruleById(r.rule_id) : null;
    const m = rule ? ruleMeta(rule) : null;
    if (contacted || !m?.reassignMinutes || Number(r.reassign_count) >= m.reassignMax) {
      await stop();
      continue;
    }
    const tried: string[] = (typeof r.tried === "string" ? JSON.parse(r.tried) : r.tried) ?? [];
    let agent: Agent | null = null;
    if (m.reassignTo === "manager") agent = await managerOf(r.owner_id);
    else if (m.reassignTo === "user") agent = await userAgent(m.reassignUserId);
    else if (r.desk) agent = (await nextInRule(m.id, r.desk, [...tried, r.owner_id]))?.agent ?? null;
    if (!agent || agent.id === r.owner_id) {
      await stop();
      await logClientActivity({ clientId: r.client_id, type: "note", body: `Not contacted within ${m.reassignMinutes} min, but there was nobody to move it to.` });
      continue;
    }
    const prev = await db.one<{ name: string | null; email: string | null }>("SELECT name, email FROM users WHERE id = ?", [r.owner_id]);
    const ok = await handTo(r.client_id, agent, r.owner_id, "reassign", m, `Not contacted by ${prev ? who(prev) : "the owner"} within ${m.reassignMinutes} min: moved`, tried);
    if (ok) {
      n++;
      await db.run("UPDATE lead_routing SET reassign_count = ? WHERE client_id = ?", [Number(r.reassign_count) + 1, r.client_id]);
    } else {
      await stop();
    }
  }
  return n;
}

/** Offers that ran out and leads nobody contacted in time. Called every minute. */
export async function processRouting() {
  const now = new Date();
  try {
    const expired = await expireOffers(now);
    const moved = await reassignStale(now);
    return { expired, moved };
  } catch (err) {
    // Tables from migration 026 missing: nothing to do yet.
    if ((err as { code?: string }).code !== "ER_NO_SUCH_TABLE") console.error("[routing] process failed", err);
    return { expired: 0, moved: 0 };
  }
}
