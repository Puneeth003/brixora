"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { endpointKey, offEvents, PUSH_EVENTS, pushConfigured, pushTo, saveSubscription } from "@/lib/push";
import type { ActionState } from "@/lib/types";

// Admin → Notifications: each staff member turns notifications on for their own devices and
// chooses the events. Personal settings, so every staff member may use these (requireStaff);
// nobody can touch another person's devices.

const PUSH_HOST = /^https:\/\/([a-z0-9-]+\.)*(googleapis\.com|push\.apple\.com|mozilla\.com|mozaws\.net|windows\.com|notify\.windows\.com)(:\d+)?\//i;
const B64URL = /^[A-Za-z0-9_-]+=*$/;

export async function savePushSubscription(raw: unknown, device: string): Promise<ActionState> {
  const staff = await requireStaff();
  if (!pushConfigured()) return { ok: false, error: "Notifications aren't set up on the server yet." };
  const v = (raw ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = String(v.endpoint ?? "");
  const p256dh = String(v.keys?.p256dh ?? "");
  const auth = String(v.keys?.auth ?? "");
  // Only real browser push services (the server posts to this address).
  if (endpoint.length > 1000 || !PUSH_HOST.test(endpoint)) return { ok: false, error: "This browser's notification service isn't supported." };
  if (!B64URL.test(p256dh) || p256dh.length > 200 || !B64URL.test(auth) || auth.length > 100) return { ok: false, error: "Invalid subscription." };
  await saveSubscription(staff.userId, { endpoint, keys: { p256dh, auth } }, String(device ?? "").slice(0, 120) || null);
  revalidatePath("/admin/notifications");
  return { ok: true, message: "Notifications are on for this device." };
}

/** This device turned off (from its own browser). */
export async function removePushSubscription(endpoint: string): Promise<ActionState> {
  const staff = await requireStaff();
  await db.run("DELETE FROM push_subscriptions WHERE endpoint_key = ? AND user_id = ?", [endpointKey(String(endpoint ?? "")), staff.userId]);
  revalidatePath("/admin/notifications");
  return { ok: true, message: "Notifications are off for this device." };
}

/** One of my devices removed from the list (e.g. an old phone). */
export async function removePushDevice(id: string): Promise<ActionState> {
  const staff = await requireStaff();
  await db.run("DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?", [String(id ?? ""), staff.userId]);
  revalidatePath("/admin/notifications");
  return { ok: true, message: "Device removed." };
}

export async function setPushEvent(key: string, on: boolean): Promise<ActionState> {
  const staff = await requireStaff();
  const ev = PUSH_EVENTS.find((e) => e.key === key);
  if (!ev || (ev.adminOnly && staff.role !== "admin")) return { ok: false, error: "Unknown notification." };
  const off = new Set(await offEvents(staff.userId));
  if (on) off.delete(ev.key);
  else off.add(ev.key);
  const value = [...off].filter((k) => PUSH_EVENTS.some((e) => e.key === k)).join(",");
  await db.run(
    "INSERT INTO push_prefs (user_id, off_events) VALUES (?, ?) ON DUPLICATE KEY UPDATE off_events = VALUES(off_events), updated_at = UTC_TIMESTAMP(3)",
    [staff.userId, value],
  );
  revalidatePath("/admin/notifications");
  return { ok: true, message: on ? `${ev.label}: on` : `${ev.label}: off` };
}

export async function sendTestPush(): Promise<ActionState> {
  const staff = await requireStaff();
  if (!pushConfigured()) return { ok: false, error: "Notifications aren't set up on the server yet." };
  const n = await pushTo([staff.userId], "test", {
    title: "Brixora notifications work",
    body: "This is how new leads, WhatsApp messages and reminders will reach you.",
    url: "/admin/notifications",
    tag: "test",
  });
  if (!n) return { ok: false, error: "No device got it. Turn notifications on for this device first." };
  return { ok: true, message: `Sent to ${n} device${n === 1 ? "" : "s"}.` };
}
