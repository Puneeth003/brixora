import "server-only";
import { configValue, db } from "./db";
import { deskForClientType, deskForListingType, deskLabel, isDesk, type Desk } from "./desks";
import { logClientActivity } from "./crm";
import { routeByRules } from "./assign-rules";
import { availabilityFor, leadContext } from "./routing";
import { offerLead, recordHandout, shareLead } from "./lead-routing";
import type { ClientType, ListingType } from "./types";

// Lead auto-assignment (feature: assign). Called after a CRM client is created or updated
// by a website enquiry / requirement (crm.ts) and by partner-submitted leads. Decides the
// client's desk and, when nobody holds the lead and app_config auto_assign_leads = '1',
// runs the routing rules (assign-rules.ts: conditions, people / teams / departments /
// everyone, one person, offer to all or shared). A claim rule leaves the lead unassigned
// with an open offer (lead-routing.ts). No rule decides: round-robin to available staff on
// that desk (or on no desk), skipping people on leave or at their cap. Must never throw into the caller.

export type AssignResult = { desk: Desk | null; assignedTo: string | null; changed: boolean };

/** app_config switch: '1' (default) = new leads are assigned automatically. */
export const AUTO_ASSIGN_CONFIG = "auto_assign_leads";

/** First callback is due this long after a lead lands, when nothing is planned yet. */
const FIRST_CALLBACK_MS = 2 * 60 * 60 * 1000;


const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export async function autoAssignOn() {
  return ((await configValue(AUTO_ASSIGN_CONFIG)) ?? "1") === "1";
}

type LeadRow = {
  id: string;
  type: ClientType;
  desk: Desk | null;
  status: string;
  source: string;
  integration_id: number | null;
  listing_type: ListingType | null;
  assigned_to: string | null;
  deleted_at: string | null;
  property_listing_type: ListingType | null;
};

/** The desk a lead belongs to: an enquiry on a listing follows the listing; owners follow their type. */
function deskFor(c: LeadRow): Desk {
  if (c.property_listing_type && c.type !== "seller" && c.type !== "landlord") return deskForListingType(c.property_listing_type, "seeker");
  return deskForClientType(c.type, c.listing_type);
}

/**
 * The next person on a desk's round-robin: active in-house agents (not channel partners or
 * auditors) on that desk first; when the desk has none, agents set to "No desk"
 * (users.desk NULL), who work every desk. Within each group: fewest open clients first,
 * then whoever was given a lead longest ago. People switched off, on leave or at a lead cap
 * are skipped; people on duty come first, and off-duty people only when nobody is on duty.
 */
export async function nextAssignee(desk: Desk) {
  const list = await deskQueue(desk);
  if (!list.length) return null;
  const avail = await availabilityFor(list.map((u) => u.id)).catch(() => new Map());
  const ok = list.filter((u) => !avail.get(u.id)?.blocked && !avail.get(u.id)?.capped);
  return ok.find((u) => !avail.get(u.id)?.offDuty) ?? ok[0] ?? null;
}

async function deskQueue(desk: Desk) {
  return db.all<{ id: string; name: string | null; email: string | null }>(
    `SELECT u.id, u.name, u.email
       FROM users u
       LEFT JOIN clients c ON c.assigned_to = u.id AND c.status NOT IN ('won', 'lost') AND c.deleted_at IS NULL
      WHERE u.is_active = 1 AND u.role = 'agent' AND (u.desk IN (?) OR u.desk IS NULL) AND (u.agent_type IS NULL OR u.agent_type = 'agent')
      GROUP BY u.id, u.name, u.email, u.desk, u.last_assigned_at, u.created_at
      ORDER BY u.desk IS NULL ASC, COUNT(c.id) ASC, u.last_assigned_at IS NOT NULL, u.last_assigned_at ASC, u.created_at ASC
      LIMIT 60`,
    // Two desks for people: sale and buy leads go to the Sale desk, rent leads to Rent.
    [desk === "rent" ? ["rent"] : ["sale", "buy"]],
  );
}

/**
 * Sets the lead's desk (if not decided) and, when it has no owner and auto-assignment is on,
 * hands it to the next person on that desk. Safe to call again: an assigned lead is left alone,
 * and two calls racing for the same lead assign it once (conditional UPDATE).
 */
export async function assignLead(clientId: string, opts: { actorId?: string | null } = {}): Promise<AssignResult> {
  const none: AssignResult = { desk: null, assignedTo: null, changed: false };
  if (!isUuid(clientId)) return none;
  try {
    const c = await db.one<LeadRow>(
      `SELECT c.id, c.type, c.desk, c.status, c.source, c.integration_id, c.listing_type, c.assigned_to, c.deleted_at,
              p.listing_type AS property_listing_type
         FROM clients c LEFT JOIN properties p ON p.id = c.property_id
        WHERE c.id = ?`,
      [clientId],
    );
    if (!c || c.deleted_at) return none; // a lead in Trash is never handed out

    let desk: Desk = isDesk(c.desk) ? c.desk : deskFor(c);
    let changed = false;
    if (!c.desk) {
      changed = (await db.update("clients", { desk }, "id = ? AND desk IS NULL", [c.id])) > 0;
      if (!changed) {
        // Someone else decided it in the meantime: use theirs.
        const now = await db.one<{ desk: Desk | null }>("SELECT desk FROM clients WHERE id = ?", [c.id]);
        if (isDesk(now?.desk)) desk = now.desk;
      }
    }

    if (c.assigned_to) {
      // A reopened lead may still point at someone who left or isn't a desk agent: free it.
      const holder = await db.one<{ ok: number }>(
        "SELECT 1 AS ok FROM users WHERE id = ? AND is_active = 1 AND (agent_type IS NULL OR agent_type = 'agent')",
        [c.assigned_to],
      );
      if (holder) return { desk, assignedTo: c.assigned_to, changed };
      await db.update("clients", { assigned_to: null }, "id = ? AND assigned_to = ?", [c.id, c.assigned_to]);
    }
    if (c.status === "won" || c.status === "lost") return { desk, assignedTo: null, changed };
    if (!(await autoAssignOn())) return { desk, assignedTo: null, changed };

    // Assignment rules (conditions, teams, departments) first, then the desk round-robin.
    const ctx = await leadContext(c.id, desk).catch(() => null);
    const decision = ctx
      ? await routeByRules(ctx).catch((err) => {
          console.error("[assign] rules failed", err);
          return null;
        })
      : null;

    // Offered to many at once: it stays unassigned until someone takes it (lead-routing.ts).
    if (decision?.kind === "offer") {
      if (await db.one("SELECT 1 AS x FROM lead_offers WHERE client_id = ? AND status = 'open'", [c.id])) return { desk, assignedTo: null, changed };
      await offerLead(c.id, decision.recipients, decision.rule);
      return { desk, assignedTo: null, changed: true };
    }

    const rule = decision?.kind === "assign" ? decision : null;
    const agent = rule ? rule.agent : await nextAssignee(desk);
    if (!agent) return { desk, assignedTo: null, changed }; // nobody on the desk: shows in the Unassigned leads queue

    const now = new Date();
    const taken = await db.run(
      "UPDATE clients SET assigned_to = ?, next_follow_up = COALESCE(next_follow_up, ?) WHERE id = ? AND assigned_to IS NULL",
      [agent.id, new Date(now.getTime() + FIRST_CALLBACK_MS), c.id],
    );
    if (!taken.affectedRows) {
      const holder = await db.one<{ assigned_to: string | null }>("SELECT assigned_to FROM clients WHERE id = ?", [c.id]);
      return { desk, assignedTo: holder?.assigned_to ?? null, changed };
    }
    await db.update("users", { last_assigned_at: now }, "id = ?", [agent.id]);
    await logClientActivity({
      clientId: c.id,
      type: "assigned",
      body: `Auto-assigned to ${agent.name ?? agent.email ?? "agent"} (${rule ? `rule: ${rule.rule.name}` : deskLabel(desk)})`,
      actorId: opts.actorId ?? null,
    });
    await recordHandout(c.id, agent, rule ? "rule" : "round_robin", rule?.rule ?? null);
    if (rule?.coOwners.length) await shareLead(c.id, rule.coOwners, rule.rule);
    return { desk, assignedTo: agent.id, changed: true };
  } catch (err) {
    console.error("[assign] failed", err);
    return none;
  }
}
