import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import webpush from "web-push";
import { db } from "@/lib/db";

// Staff notifications on phones and PCs (web push to the installed "Brixora Admin" app or the
// browser). Staff only: customers and sellers are told things on WhatsApp.
//
// Each event goes to the person it concerns (the lead's owner, the chat's agent, whoever set
// the reminder…); when nobody owns it, to the admins. Everyone gets every event unless they
// switched it off on Notifications (push_prefs). Keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY /
// VAPID_SUBJECT in the environment; without them nothing is sent.

export type PushEvent =
  | "lead_new"
  | "lead_assigned"
  | "chat_message"
  | "reminder_due"
  | "visit_soon"
  | "enquiry_new"
  | "submission"
  | "change_request"
  | "audit_done"
  | "approval_waiting"
  | "test";

export const PUSH_EVENTS: { key: Exclude<PushEvent, "test">; label: string; hint: string; adminOnly?: boolean }[] = [
  { key: "lead_new", label: "New leads", hint: "A new lead you own. Admins: new leads nobody owns yet." },
  { key: "lead_assigned", label: "Lead given to you", hint: "Someone assigns or moves a lead to you." },
  { key: "enquiry_new", label: "New enquiries", hint: "A lead you own asks about a property. Admins: when the lead has no owner." },
  { key: "chat_message", label: "WhatsApp messages", hint: "A customer writes in a chat assigned to you. Admins: chats nobody is assigned to." },
  { key: "reminder_due", label: "Reminders and follow-ups", hint: "At the time you set." },
  { key: "visit_soon", label: "Site visits", hint: "One hour before a visit you're on." },
  { key: "submission", label: "New listing submissions", hint: "An owner or agent submits a listing to review.", adminOnly: true },
  { key: "change_request", label: "Change requests", hint: "An owner asks to change a live listing.", adminOnly: true },
  { key: "audit_done", label: "Site audits done", hint: "An auditor finishes a site audit.", adminOnly: true },
  { key: "approval_waiting", label: "Waiting for approval", hint: "Messages or matches set to “Review first” are waiting.", adminOnly: true },
];

export type PushMessage = {
  title: string;
  body: string;
  /** The page a tap opens, e.g. /admin/chats?c=91… */
  url: string;
  /** Same tag = the newer notification replaces the older one on the device. */
  tag?: string;
};

type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; failures: number };

export function pushConfigured() {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function vapidPublicKey() {
  return process.env.VAPID_PUBLIC_KEY ?? null;
}

let configured = false;
function setup() {
  if (configured) return true;
  if (!pushConfigured()) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://brixora.in", process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  configured = true;
  return true;
}

export const endpointKey = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");

/** Saves (or refreshes) this device for the staff member. */
export async function saveSubscription(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, device: string | null) {
  const key = endpointKey(sub.endpoint);
  await db.run(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, endpoint_key, p256dh, auth, device)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), endpoint = VALUES(endpoint), p256dh = VALUES(p256dh), auth = VALUES(auth),
                             device = VALUES(device), failures = 0, last_error = NULL`,
    [randomUUID(), userId, sub.endpoint, key, sub.keys.p256dh, sub.keys.auth, device],
  );
}

export async function offEvents(userId: string): Promise<string[]> {
  const row = await db.one<{ off_events: string }>("SELECT off_events FROM push_prefs WHERE user_id = ?", [userId]);
  return (row?.off_events ?? "").split(",").filter(Boolean);
}

async function activeAdminIds(): Promise<string[]> {
  const rows = await db.all<{ id: string }>("SELECT id FROM users WHERE role = 'admin' AND is_active = 1 AND deleted_at IS NULL");
  return rows.map((r) => r.id);
}

async function deliver(sub: Sub, payload: string): Promise<boolean> {
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, { TTL: 86_400, urgency: "high" });
    await db.run("UPDATE push_subscriptions SET last_sent_at = UTC_TIMESTAMP(3), failures = 0, last_error = NULL WHERE id = ?", [sub.id]);
    return true;
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode ?? 0;
    // 404 / 410: the device unsubscribed or the browser dropped it. Others: try again next time,
    // and forget the device after 10 failures in a row.
    if (status === 404 || status === 410 || sub.failures >= 9) await db.run("DELETE FROM push_subscriptions WHERE id = ?", [sub.id]);
    else
      await db.run("UPDATE push_subscriptions SET failures = failures + 1, last_error = ? WHERE id = ?", [
        `${status || ""} ${(e as Error).message ?? ""}`.trim().slice(0, 255),
        sub.id,
      ]);
    return false;
  }
}

/**
 * Sends to these staff members' devices (inactive staff, partners and people who switched the
 * event off are skipped). Never throws. Returns how many devices it reached.
 */
export async function pushTo(userIds: (string | null | undefined)[], event: PushEvent, msg: PushMessage): Promise<number> {
  try {
    if (!setup()) return 0;
    const ids = [...new Set(userIds.filter((x): x is string => Boolean(x)))];
    if (!ids.length) return 0;
    const subs = await db.all<Sub & { off_events: string | null }>(
      `SELECT s.id, s.user_id, s.endpoint, s.p256dh, s.auth, s.failures, p.off_events
         FROM push_subscriptions s
         JOIN users u ON u.id = s.user_id AND u.is_active = 1 AND u.deleted_at IS NULL AND u.role IN ('admin', 'agent') AND (u.agent_type IS NULL OR u.agent_type <> 'broker')
         LEFT JOIN push_prefs p ON p.user_id = s.user_id
        WHERE s.user_id IN (?)`,
      [ids],
    );
    const payload = JSON.stringify({
      title: msg.title.slice(0, 120),
      body: msg.body.slice(0, 300),
      url: msg.url.startsWith("/") ? msg.url : "/admin",
      tag: msg.tag ?? event,
      icon: "/app/icon-192.png",
      badge: "/app/badge-96.png",
    });
    const targets = subs.filter((s) => event === "test" || !(s.off_events ?? "").split(",").includes(event));
    const results = await Promise.all(targets.map((s) => deliver(s, payload)));
    return results.filter(Boolean).length;
  } catch (e) {
    console.error("push failed", e);
    return 0;
  }
}

export async function pushToAdmins(event: PushEvent, msg: PushMessage) {
  return pushTo(await activeAdminIds(), event, msg);
}

/** To the owner; when there's none, to the admins. */
export async function pushToOwnerOrAdmins(ownerId: string | null | undefined, event: PushEvent, msg: PushMessage) {
  return ownerId ? pushTo([ownerId], event, msg) : pushToAdmins(event, msg);
}

/**
 * Sends after the response where possible (a slow push service never holds up the page or the
 * webhook), otherwise right away in the background. Safe to call anywhere.
 */
export function pushSoon(send: () => Promise<unknown>) {
  const run = () => send().catch((e) => console.error("push failed", e));
  try {
    after(run);
  } catch {
    void run();
  }
}

/** True the first time a key is claimed: a timed notification (reminder, visit) goes out once. */
export async function claimOnce(key: string): Promise<boolean> {
  const r = await db.run("INSERT IGNORE INTO push_sent (sent_key) VALUES (?)", [key.slice(0, 120)]);
  return r.affectedRows === 1;
}
