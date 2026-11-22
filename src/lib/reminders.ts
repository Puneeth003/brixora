import "server-only";
import type { Staff } from "./auth";
import { clientScope } from "./crm";
import { db } from "./db";
import type { LeadReminder } from "./types";

// Lead reminders (table lead_reminders): several per lead, each for one person
// (user_id) at remind_at, with a message. Done / undone, snoozed (counted).
//
// Who sees what:
//   * the lead page lists every reminder on the lead (anyone who can see the lead);
//   * My reminders / the Calendar list the staff member's own reminders on leads they
//     can still see; admins can switch to everyone's;
//   * leads in Trash are left out everywhere.

const IST = 5.5 * 60 * 60 * 1000;
const DAY = 86_400_000;

/** Real UTC ms of midnight (India) at the start of the day containing `ms`. */
export function istDayStart(ms: number) {
  const shifted = ms + IST;
  return shifted - (((shifted % DAY) + DAY) % DAY) - IST;
}

/** A reminder row with the names the UI shows. Dates are ISO strings (UTC). */
export type ReminderItem = Pick<LeadReminder, "id" | "client_id" | "user_id" | "remind_at" | "message" | "done_at" | "snoozed" | "created_by" | "created_at"> & {
  user_name: string | null;
  creator_name: string | null;
  done_by_name: string | null;
  client_name: string;
};

const SELECT = `SELECT r.id, r.client_id, r.user_id, r.remind_at, r.message, r.done_at, r.snoozed, r.created_by, r.created_at,
       COALESCE(u.name, u.email) AS user_name, COALESCE(cr.name, cr.email) AS creator_name,
       COALESCE(dn.name, dn.email) AS done_by_name, c.name AS client_name
  FROM lead_reminders r
  JOIN clients c ON c.id = r.client_id
  LEFT JOIN users u ON u.id = r.user_id
  LEFT JOIN users cr ON cr.id = r.created_by
  LEFT JOIN users dn ON dn.id = r.done_by`;

/** Every reminder on one lead: open ones first (soonest first), then done (latest first). */
export function remindersForClient(clientId: string) {
  return db.all<ReminderItem>(
    `${SELECT} WHERE r.client_id = ?
      ORDER BY r.done_at IS NULL DESC, CASE WHEN r.done_at IS NULL THEN r.remind_at END ASC, r.done_at DESC
      LIMIT 200`,
    [clientId],
  );
}

/** Whose reminders a list shows: the viewer's own, everyone's (admins), or one person's (admins). */
export type ReminderOwner = { kind: "mine" } | { kind: "all" } | { kind: "user"; userId: string };

/** WHERE fragment (aliases r, c) for the reminders this staff member may list. */
function listScope(staff: Staff, owner: ReminderOwner) {
  const scope = clientScope(staff);
  const parts = [scope.sql];
  const values: unknown[] = [...scope.values];
  if (staff.role !== "admin" || owner.kind === "mine") {
    parts.push("r.user_id = ?");
    values.push(staff.userId);
  } else if (owner.kind === "user") {
    parts.push("r.user_id = ?");
    values.push(owner.userId);
  }
  return { sql: parts.join(" AND "), values };
}

export type ReminderBucket = "overdue" | "today" | "upcoming" | "done";

function bucketSql(bucket: ReminderBucket, now: number) {
  const tomorrow = new Date(istDayStart(now) + DAY);
  switch (bucket) {
    case "overdue":
      return { sql: "r.done_at IS NULL AND r.remind_at < ?", values: [new Date(now)], order: "r.remind_at ASC" };
    case "today":
      return { sql: "r.done_at IS NULL AND r.remind_at >= ? AND r.remind_at < ?", values: [new Date(now), tomorrow], order: "r.remind_at ASC" };
    case "upcoming":
      return { sql: "r.done_at IS NULL AND r.remind_at >= ?", values: [tomorrow], order: "r.remind_at ASC" };
    case "done":
      // The last 30 days of finished reminders.
      return { sql: "r.done_at IS NOT NULL AND r.done_at >= ?", values: [new Date(now - 30 * DAY)], order: "r.done_at DESC" };
  }
}

/** Counts per bucket for the tabs on My reminders. */
export async function reminderCounts(staff: Staff, owner: ReminderOwner, now: number): Promise<Record<ReminderBucket, number>> {
  const scope = listScope(staff, owner);
  const tomorrow = new Date(istDayStart(now) + DAY);
  const row = await db.one<Record<ReminderBucket, number | null>>(
    `SELECT SUM(r.done_at IS NULL AND r.remind_at < ?) AS overdue,
            SUM(r.done_at IS NULL AND r.remind_at >= ? AND r.remind_at < ?) AS today,
            SUM(r.done_at IS NULL AND r.remind_at >= ?) AS upcoming,
            SUM(r.done_at IS NOT NULL AND r.done_at >= ?) AS done
       FROM lead_reminders r JOIN clients c ON c.id = r.client_id
      WHERE ${scope.sql}`,
    [new Date(now), new Date(now), tomorrow, tomorrow, new Date(now - 30 * DAY), ...scope.values],
  );
  return {
    overdue: Number(row?.overdue ?? 0),
    today: Number(row?.today ?? 0),
    upcoming: Number(row?.upcoming ?? 0),
    done: Number(row?.done ?? 0),
  };
}

/** One page of a bucket on My reminders. */
export function remindersInBucket(staff: Staff, owner: ReminderOwner, bucket: ReminderBucket, now: number, page: number, perPage: number) {
  const scope = listScope(staff, owner);
  const b = bucketSql(bucket, now);
  return db.all<ReminderItem>(`${SELECT} WHERE ${scope.sql} AND ${b.sql} ORDER BY ${b.order} LIMIT ? OFFSET ?`, [
    ...scope.values,
    ...b.values,
    perPage,
    (page - 1) * perPage,
  ]);
}

/** Open reminders between `from` and `to` (UTC ms) for the Calendar: own, or everyone's for admins. */
export function remindersInRange(staff: Staff, from: number, to: number) {
  const scope = listScope(staff, { kind: staff.role === "admin" ? "all" : "mine" });
  return db.all<ReminderItem>(
    `${SELECT} WHERE ${scope.sql} AND r.done_at IS NULL AND r.remind_at >= ? AND r.remind_at < ? ORDER BY r.remind_at ASC LIMIT 500`,
    [...scope.values, new Date(from), new Date(to)],
  );
}

/** Open reminders already overdue (Calendar banner): own, or everyone's for admins. */
export function overdueReminderCount(staff: Staff, now: number) {
  const scope = listScope(staff, { kind: staff.role === "admin" ? "all" : "mine" });
  return db.count(`SELECT COUNT(*) FROM lead_reminders r JOIN clients c ON c.id = r.client_id WHERE ${scope.sql} AND r.done_at IS NULL AND r.remind_at < ?`, [
    ...scope.values,
    new Date(now),
  ]);
}

/**
 * Open reminders for this staff member due by the end of today (sidebar badge), on leads
 * they can see and not in Trash (the same rows My reminders lists). Never throws.
 */
export async function reminderBadgeCount(staff: Pick<Staff, "userId" | "role"> & { isPartner?: boolean }): Promise<number> {
  try {
    const endOfToday = new Date(istDayStart(Date.now()) + DAY);
    const scope = clientScope({ ...staff, isPartner: staff.isPartner ?? false } as Staff);
    return await db.count(
      `SELECT COUNT(*) FROM lead_reminders r JOIN clients c ON c.id = r.client_id
        WHERE r.user_id = ? AND r.done_at IS NULL AND r.remind_at < ? AND ${scope.sql}`,
      [staff.userId, endOfToday, ...scope.values],
    );
  } catch (e) {
    console.error("[reminders] badge count failed", e);
    return 0;
  }
}

/** People a reminder can be for: internal staff (never a channel partner). */
export function reminderPeople() {
  return db.all<{ id: string; name: string | null; email: string | null; role: "admin" | "agent" }>(
    `SELECT id, name, email, role FROM users
      WHERE role IN ('admin', 'agent') AND is_active = 1 AND (agent_type IS NULL OR agent_type <> 'broker')
      ORDER BY role, name`,
  );
}

/**
 * Whether `userId` may be reminded about this lead: an active internal staff member who can
 * see it (admins see every lead; an agent their own and their team's). Otherwise the
 * reminder would sit in a list they can't open.
 */
export async function canBeReminded(userId: string, clientId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return false;
  const user = await db.one<{ id: string; role: "admin" | "agent" }>(
    "SELECT id, role FROM users WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type <> 'broker')",
    [userId],
  );
  if (!user) return false;
  const scope = clientScope({ userId: user.id, role: user.role, isPartner: false } as Staff);
  return (await db.count(`SELECT COUNT(*) FROM clients c WHERE c.id = ? AND ${scope.sql}`, [clientId, ...scope.values])) > 0;
}
