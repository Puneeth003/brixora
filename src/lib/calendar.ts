import "server-only";
import type { Staff } from "./auth";
import { clientScope } from "./crm";
import { db } from "./db";
import { reminderPeople } from "./reminders";

// The Calendar (feature: calendar). Everything with a date and time that someone has to act
// on: lead follow-ups, reminders, lead site visits and listing site audits, plus (admins)
// scheduled WhatsApp broadcasts and listings about to expire.
//
// Whose calendar: everyone sees their own. Team managers see their whole team's and team
// leads their members' (Settings → Teams, the same rule as teamScopeSql). Admins see
// everyone's, or one person's. Lead items also stay inside clientScope, so nobody sees a
// lead they couldn't open.

export type CalKind = "follow" | "reminder" | "visit" | "audit" | "broadcast" | "expiry";

export const CAL_KINDS: { kind: CalKind; label: string; adminOnly?: boolean }[] = [
  { kind: "follow", label: "Follow-up" },
  { kind: "reminder", label: "Reminder" },
  { kind: "visit", label: "Site visit" },
  { kind: "audit", label: "Site audit" },
  { kind: "broadcast", label: "Broadcast", adminOnly: true },
  { kind: "expiry", label: "Listing expires", adminOnly: true },
];

/** The lead an item is about, for the hover card. */
export type CalLead = {
  id: string;
  name: string;
  phone: string | null;
  status: string;
  type: string;
  listing_type: string | null;
  bedrooms: number | null;
  budget_min: number | null;
  budget_max: number | null;
  localities: string | null;
  last_contact_at: string | null;
  last_note: string | null;
};

export type CalProperty = { reference_no: string; title: string; locality: string | null; price: number | null; listing_type: string | null };

export type CalEvent = {
  key: string;
  kind: CalKind;
  at: Date;
  /** What the grid chip and the agenda row say. */
  title: string;
  href: string;
  ownerId: string | null;
  ownerName: string | null;
  /** Visit / audit / broadcast status. */
  status?: string;
  /** Reminder text, visit notes, audit notes, broadcast template. */
  note?: string | null;
  /** Who set a reminder, when not the person reminded. */
  by?: string | null;
  lead?: CalLead;
  property?: CalProperty;
};

export type CalPerson = { id: string; name: string };

/** Staff whose calendar this person may open, besides their own (self not included). */
export async function calendarPeople(staff: Staff): Promise<CalPerson[]> {
  const label = (p: { name: string | null; email: string | null }) => p.name?.trim() || p.email || "Team member";
  if (staff.role === "admin") {
    return (await reminderPeople()).filter((p) => p.id !== staff.userId).map((p) => ({ id: p.id, name: label(p) }));
  }
  if (staff.isPartner) return [];
  const rows = await db.all<{ id: string; name: string | null; email: string | null }>(
    `SELECT DISTINCT u.id, u.name, u.email
       FROM team_members me
       JOIN teams t ON t.id = me.team_id AND t.is_active = 1
       JOIN team_members m ON m.team_id = me.team_id
       JOIN users u ON u.id = m.user_id AND u.is_active = 1
      WHERE me.user_id = ? AND m.user_id <> ? AND (me.role = 'manager' OR (me.role = 'tl' AND m.role = 'member'))
      ORDER BY u.name`,
    [staff.userId, staff.userId],
  );
  return rows.map((p) => ({ id: p.id, name: label(p) }));
}

/** Whose items are shown: user ids, or null = everyone's and unassigned ones (admins only). */
export type CalWho = { key: string; ids: string[] | null; label: string };

export function resolveWho(staff: Staff, raw: string | undefined, people: CalPerson[]): CalWho {
  const mine: CalWho = { key: "mine", ids: [staff.userId], label: "My calendar" };
  const person = people.find((p) => p.id === raw);
  if (person) return { key: person.id, ids: [person.id], label: `${person.name}'s calendar` };
  if (staff.role === "admin") return raw === "mine" ? mine : { key: "all", ids: null, label: "Everyone's calendar" };
  if (raw === "team" && people.length) return { key: "team", ids: [staff.userId, ...people.map((p) => p.id)], label: "My team's calendar" };
  return mine;
}

function inIds(column: string, ids: string[] | null) {
  if (!ids) return { sql: "1 = 1", values: [] as unknown[] };
  return { sql: `${column} IN (${ids.map(() => "?").join(", ")})`, values: ids as unknown[] };
}

const LEAD_COLS = `c.id AS lead_id, c.name AS lead_name, c.phone AS lead_phone, c.status AS lead_status, c.type AS lead_type,
  c.listing_type AS lead_listing_type, c.bedrooms AS lead_bedrooms, c.budget_min AS lead_budget_min, c.budget_max AS lead_budget_max,
  c.localities AS lead_localities, c.last_contact_at AS lead_last_contact_at,
  (SELECT ca.body FROM client_activities ca
    WHERE ca.client_id = c.id AND ca.body IS NOT NULL AND ca.body <> ''
      AND ca.type IN ('note', 'call', 'whatsapp', 'email', 'meeting', 'site_visit')
    ORDER BY ca.created_at DESC LIMIT 1) AS lead_last_note`;

type LeadCols = {
  lead_id: string;
  lead_name: string;
  lead_phone: string | null;
  lead_status: string;
  lead_type: string;
  lead_listing_type: string | null;
  lead_bedrooms: number | null;
  lead_budget_min: number | null;
  lead_budget_max: number | null;
  lead_localities: string | null;
  lead_last_contact_at: string | null;
  lead_last_note: string | null;
};

const leadOf = (r: LeadCols): CalLead => ({
  id: r.lead_id,
  name: r.lead_name,
  phone: r.lead_phone,
  status: r.lead_status,
  type: r.lead_type,
  listing_type: r.lead_listing_type,
  bedrooms: r.lead_bedrooms,
  budget_min: r.lead_budget_min,
  budget_max: r.lead_budget_max,
  localities: r.lead_localities,
  last_contact_at: r.lead_last_contact_at,
  last_note: r.lead_last_note,
});

const PROP_COLS = "p.reference_no AS p_ref, p.title AS p_title, p.locality AS p_locality, p.price AS p_price, p.listing_type AS p_listing_type";
type PropCols = { p_ref: string | null; p_title: string | null; p_locality: string | null; p_price: number | null; p_listing_type: string | null };
const propOf = (r: PropCols): CalProperty | undefined =>
  r.p_ref ? { reference_no: r.p_ref, title: r.p_title ?? "", locality: r.p_locality, price: r.p_price, listing_type: r.p_listing_type } : undefined;

const OWNER = (col: string) => `${col} AS owner_id, (SELECT COALESCE(o.name, o.email) FROM users o WHERE o.id = ${col}) AS owner_name`;
type OwnerCols = { owner_id: string | null; owner_name: string | null };

/**
 * Every open item between `from` and `to` (UTC ms) for these people, soonest first.
 * `kinds` limits which sources are read (all by default).
 */
export async function calendarEvents(staff: Staff, who: CalWho, from: number, to: number, kinds?: CalKind[]): Promise<CalEvent[]> {
  const want = (k: CalKind) => !kinds || kinds.includes(k);
  const admin = staff.role === "admin";
  const range = [new Date(from), new Date(to)];
  const lead = clientScope(staff);
  const jobs: Promise<CalEvent[]>[] = [];

  if (want("follow")) {
    const owner = inIds("c.assigned_to", who.ids);
    jobs.push(
      db
        .all<LeadCols & OwnerCols & { at: string }>(
          `SELECT ${LEAD_COLS}, ${OWNER("c.assigned_to")}, c.next_follow_up AS at
             FROM clients c
            WHERE ${lead.sql} AND ${owner.sql} AND c.status NOT IN ('won', 'lost')
              AND c.next_follow_up >= ? AND c.next_follow_up < ?
            ORDER BY c.next_follow_up LIMIT 500`,
          [...lead.values, ...owner.values, ...range],
        )
        .then((rows) =>
          rows.map((r) => ({
            key: `f-${r.lead_id}`,
            kind: "follow" as const,
            at: new Date(r.at),
            title: r.lead_name,
            href: `/admin/clients/${r.lead_id}`,
            ownerId: r.owner_id,
            ownerName: r.owner_name,
            lead: leadOf(r),
          })),
        ),
    );
  }

  if (want("reminder")) {
    const owner = inIds("r.user_id", who.ids);
    jobs.push(
      db
        .all<LeadCols & OwnerCols & { id: string; at: string; message: string; created_by: string | null; by_name: string | null }>(
          `SELECT ${LEAD_COLS}, ${OWNER("r.user_id")}, r.id, r.remind_at AS at, r.message, r.created_by,
                  (SELECT COALESCE(b.name, b.email) FROM users b WHERE b.id = r.created_by) AS by_name
             FROM lead_reminders r JOIN clients c ON c.id = r.client_id
            WHERE ${lead.sql} AND ${owner.sql} AND r.done_at IS NULL AND r.remind_at >= ? AND r.remind_at < ?
            ORDER BY r.remind_at LIMIT 500`,
          [...lead.values, ...owner.values, ...range],
        )
        .then((rows) =>
          rows.map((r) => ({
            key: `r-${r.id}`,
            kind: "reminder" as const,
            at: new Date(r.at),
            title: r.message,
            href: `/admin/clients/${r.lead_id}#reminders`,
            ownerId: r.owner_id,
            ownerName: r.owner_name,
            note: r.message,
            by: r.created_by && r.created_by !== r.owner_id ? r.by_name : null,
            lead: leadOf(r),
          })),
        ),
    );
  }

  if (want("visit")) {
    const owner = inIds("COALESCE(v.assigned_to, c.assigned_to)", who.ids);
    jobs.push(
      db
        .all<LeadCols & OwnerCols & PropCols & { id: string; at: string; status: string; notes: string | null }>(
          `SELECT ${LEAD_COLS}, ${OWNER("COALESCE(v.assigned_to, c.assigned_to)")}, ${PROP_COLS},
                  v.id, v.scheduled_at AS at, v.status, v.notes
             FROM lead_visits v JOIN clients c ON c.id = v.client_id LEFT JOIN properties p ON p.id = v.property_id
            WHERE ${lead.sql} AND ${owner.sql} AND v.status IN ('requested', 'confirmed')
              AND v.scheduled_at >= ? AND v.scheduled_at < ?
            ORDER BY v.scheduled_at LIMIT 500`,
          [...lead.values, ...owner.values, ...range],
        )
        .then((rows) =>
          rows.map((r) => ({
            key: `v-${r.id}`,
            kind: "visit" as const,
            at: new Date(r.at),
            title: `Visit · ${r.lead_name}`,
            href: `/admin/clients/${r.lead_id}`,
            ownerId: r.owner_id,
            ownerName: r.owner_name,
            status: r.status,
            note: r.notes,
            lead: leadOf(r),
            property: propOf(r),
          })),
        ),
    );
  }

  if (want("audit")) {
    const owner = inIds("sv.assigned_to", who.ids);
    jobs.push(
      db
        .all<OwnerCols & PropCols & { id: string; at: string; notes: string | null; owner_person: string | null }>(
          `SELECT ${OWNER("sv.assigned_to")}, ${PROP_COLS}, sv.id, sv.scheduled_at AS at, sv.notes,
                  (SELECT COALESCE(po.name, po.email) FROM users po WHERE po.id = p.owner_id) AS owner_person
             FROM site_verifications sv JOIN properties p ON p.id = sv.property_id
            WHERE ${owner.sql} AND sv.status = 'scheduled' AND sv.scheduled_at >= ? AND sv.scheduled_at < ?
            ORDER BY sv.scheduled_at LIMIT 500`,
          [...owner.values, ...range],
        )
        .then((rows) =>
          rows.map((r) => ({
            key: `a-${r.id}`,
            kind: "audit" as const,
            at: new Date(r.at),
            title: `Audit · ${r.p_ref ?? "listing"}`,
            href: `/admin/verifications/${r.id}`,
            ownerId: r.owner_id,
            ownerName: r.owner_name,
            note: r.notes,
            by: r.owner_person,
            property: propOf(r),
          })),
        ),
    );
  }

  // Admin-wide items: scheduled broadcasts (their creator's), listing expiry (everyone's view only).
  if (admin && want("broadcast")) {
    const owner = inIds("b.created_by", who.ids);
    jobs.push(
      db
        .all<OwnerCols & { id: string; at: string; name: string; template_name: string; recipients: number }>(
          `SELECT ${OWNER("b.created_by")}, b.id, b.scheduled_at AS at, b.name, b.template_name,
                  (SELECT COUNT(*) FROM broadcast_recipients br WHERE br.broadcast_id = b.id) AS recipients
             FROM broadcasts b
            WHERE ${owner.sql} AND b.status = 'scheduled' AND b.scheduled_at >= ? AND b.scheduled_at < ?
            ORDER BY b.scheduled_at LIMIT 200`,
          [...owner.values, ...range],
        )
        .then((rows) =>
          rows.map((r) => ({
            key: `b-${r.id}`,
            kind: "broadcast" as const,
            at: new Date(r.at),
            title: `Broadcast · ${r.name}`,
            href: `/admin/broadcasts/${r.id}`,
            ownerId: r.owner_id,
            ownerName: r.owner_name,
            note: `Template ${r.template_name} · ${Number(r.recipients)} recipient${Number(r.recipients) === 1 ? "" : "s"}`,
          })),
        ),
    );
  }
  if (admin && !who.ids && want("expiry")) {
    jobs.push(
      db
        .all<PropCols & { id: string; at: string; owner_person: string | null }>(
          `SELECT ${PROP_COLS}, p.id, p.expires_at AS at,
                  (SELECT COALESCE(po.name, po.email) FROM users po WHERE po.id = p.owner_id) AS owner_person
             FROM properties p
            WHERE p.status = 'approved' AND p.deleted_at IS NULL AND p.expires_at >= ? AND p.expires_at < ?
            ORDER BY p.expires_at LIMIT 200`,
          range,
        )
        .then((rows) =>
          rows.map((r) => ({
            key: `e-${r.id}`,
            kind: "expiry" as const,
            at: new Date(r.at),
            title: `Expires · ${r.p_ref}`,
            href: `/admin/properties/${r.id}`,
            ownerId: null,
            ownerName: null,
            by: r.owner_person,
            property: propOf(r),
          })),
        ),
    );
  }

  return (await Promise.all(jobs)).flat().sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Kinds that need someone to act when their time has passed (the Overdue count). */
export const ACTIONABLE: CalKind[] = ["follow", "reminder", "visit", "audit"];
