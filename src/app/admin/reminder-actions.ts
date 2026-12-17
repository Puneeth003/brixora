"use server";

import { copyToBin } from "@/lib/bin";

import { revalidatePath } from "next/cache";
import { requireStaff, type Staff } from "@/lib/auth";
import { db, uuid } from "@/lib/db";
import { loadClientFor, logClientActivity } from "@/lib/crm";
import { formatDateTime } from "@/lib/format";
import { canBeReminded, istDayStart } from "@/lib/reminders";
import { parseIstInput } from "@/lib/time";
import type { ActionState } from "@/lib/types";

// Lead reminders. Every action re-checks the session and that the lead is visible to this
// staff member (loadClientFor: never a lead in Trash). Anyone who can see the lead can tick
// a reminder done or snooze it; changing or deleting one is for its creator, the person it
// is for, or an admin. Updates are conditional on the state the caller saw.

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const MAX_MESSAGE = 500;
const MAX_OPEN_PER_LEAD = 50;
const HOUR = 3_600_000;
const DAY = 86_400_000;

type ReminderRow = { id: string; client_id: string; user_id: string | null; remind_at: string; message: string; done_at: string | null; created_by: string | null };

function refresh(clientId: string) {
  revalidatePath(`/admin/clients/${clientId}`);
  revalidatePath("/admin/reminders");
  revalidatePath("/admin/calendar");
  // Sidebar badge.
  revalidatePath("/admin", "layout");
}

/** The reminder plus its lead, when this staff member can see the lead. */
async function loadReminderFor(staff: Staff, reminderId: unknown) {
  if (!isUuid(reminderId)) return null;
  const r = await db.one<ReminderRow>("SELECT id, client_id, user_id, remind_at, message, done_at, created_by FROM lead_reminders WHERE id = ?", [reminderId]);
  if (!r) return null;
  const client = await loadClientFor(staff, r.client_id);
  return client ? { r, client } : null;
}

const canManage = (staff: Staff, r: ReminderRow) => staff.role === "admin" || r.created_by === staff.userId || r.user_id === staff.userId;

async function personName(userId: string | null) {
  if (!userId) return "nobody";
  const u = await db.one<{ name: string | null; email: string | null }>("SELECT name, email FROM users WHERE id = ?", [userId]);
  return u?.name ?? u?.email ?? "a former team member";
}

const short = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}…` : s);

function readForm(formData: FormData) {
  const message = String(formData.get("message") ?? "").trim().replace(/\s+\n/g, "\n");
  const when = parseIstInput(formData.get("remind_at"));
  const userId = String(formData.get("user_id") ?? "").trim();
  if (!message) return { error: "Write what the reminder is about." } as const;
  if (message.length > MAX_MESSAGE) return { error: `Keep the reminder under ${MAX_MESSAGE} characters.` } as const;
  if (!when) return { error: "Pick a date and time." } as const;
  // A reminder in the past is allowed (it shows as overdue), but not by years: catches typos.
  if (when.getTime() < Date.now() - 365 * DAY || when.getTime() > Date.now() + 3 * 365 * DAY) return { error: "Pick a date within the next three years." } as const;
  return { message, when, userId } as const;
}

export async function addReminder(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, String(formData.get("client_id") ?? ""));
  if (!client) return { ok: false, error: "Lead not found." };
  const f = readForm(formData);
  if ("error" in f) return { ok: false, error: f.error };
  const userId = f.userId || staff.userId;
  // Agents remind themselves or the lead's agent; admins anyone who can see the lead.
  if (staff.role !== "admin" && userId !== staff.userId && userId !== client.assigned_to) {
    return { ok: false, error: "You can set reminders for yourself or this lead's agent." };
  }
  if (!(await canBeReminded(userId, client.id))) return { ok: false, error: "That person can't see this lead. Assign it to them first, or choose someone else." };
  const open = await db.count("SELECT COUNT(*) FROM lead_reminders WHERE client_id = ? AND done_at IS NULL", [client.id]);
  if (open >= MAX_OPEN_PER_LEAD) return { ok: false, error: "This lead already has too many open reminders. Tick some off first." };

  await db.insert("lead_reminders", {
    id: uuid(),
    client_id: client.id,
    user_id: userId,
    remind_at: f.when,
    message: f.message,
    created_by: staff.userId,
  });
  const who = userId === staff.userId ? "" : ` for ${await personName(userId)}`;
  await logClientActivity({ clientId: client.id, type: "reminder", body: `Reminder set${who} · ${formatDateTime(f.when.toISOString())}\n${short(f.message)}`, actorId: staff.userId });
  refresh(client.id);
  return { ok: true, message: "Reminder set." };
}

export async function updateReminder(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const found = await loadReminderFor(staff, formData.get("id"));
  if (!found) return { ok: false, error: "Reminder not found." };
  const { r, client } = found;
  if (!canManage(staff, r)) return { ok: false, error: "Only the person who set it, the person it's for, or an admin can change this reminder." };
  const f = readForm(formData);
  if ("error" in f) return { ok: false, error: f.error };
  const userId = f.userId || r.user_id || staff.userId;
  if (userId !== r.user_id) {
    if (staff.role !== "admin" && userId !== staff.userId && userId !== client.assigned_to) {
      return { ok: false, error: "You can set reminders for yourself or this lead's agent." };
    }
    if (!(await canBeReminded(userId, client.id))) return { ok: false, error: "That person can't see this lead. Assign it to them first, or choose someone else." };
  }
  const changed = await db.update(
    "lead_reminders",
    { message: f.message, remind_at: f.when, user_id: userId },
    "id = ? AND remind_at = ? AND message = ? AND user_id <=> ?",
    [r.id, new Date(r.remind_at), r.message, r.user_id],
  );
  if (!changed) return { ok: false, error: "Someone changed this reminder meanwhile. Refresh and try again." };
  const parts: string[] = [];
  if (new Date(r.remind_at).getTime() !== f.when.getTime()) parts.push(`moved to ${formatDateTime(f.when.toISOString())}`);
  if (userId !== r.user_id) parts.push(`now for ${await personName(userId)}`);
  if (f.message !== r.message) parts.push("message changed");
  if (parts.length) await logClientActivity({ clientId: client.id, type: "reminder", body: `Reminder ${parts.join(", ")}\n${short(f.message)}`, actorId: staff.userId });
  refresh(client.id);
  return { ok: true, message: "Reminder updated." };
}

/** Tick a reminder done, or bring it back. */
export async function setReminderDone(reminderId: string, done: boolean): Promise<ActionState> {
  const staff = await requireStaff();
  const found = await loadReminderFor(staff, reminderId);
  if (!found) return { ok: false, error: "Reminder not found." };
  const { r, client } = found;
  const changed = done
    ? await db.update("lead_reminders", { done_at: new Date(), done_by: staff.userId }, "id = ? AND done_at IS NULL", [r.id])
    : await db.update("lead_reminders", { done_at: null, done_by: null }, "id = ? AND done_at IS NOT NULL", [r.id]);
  if (!changed) {
    refresh(client.id);
    return { ok: true, message: done ? "Already done." : "Already open." };
  }
  await logClientActivity({ clientId: client.id, type: "reminder", body: `${done ? "Reminder done" : "Reminder reopened"}\n${short(r.message)}`, actorId: staff.userId });
  refresh(client.id);
  return { ok: true, message: done ? "Done." : "Reopened." };
}

export type SnoozeOption = "1h" | "3h" | "tomorrow" | "week";

/** When a snooze lands: an hour or three from now, or 10 am (India) tomorrow / in a week. */
function snoozeTarget(option: SnoozeOption, now: number) {
  switch (option) {
    case "1h":
      return new Date(now + HOUR);
    case "3h":
      return new Date(now + 3 * HOUR);
    case "tomorrow":
      return new Date(istDayStart(now) + DAY + 10 * HOUR);
    case "week":
      return new Date(istDayStart(now) + 7 * DAY + 10 * HOUR);
  }
}

export async function snoozeReminder(reminderId: string, option: SnoozeOption): Promise<ActionState> {
  const staff = await requireStaff();
  if (!["1h", "3h", "tomorrow", "week"].includes(option)) return { ok: false, error: "Choose how long to snooze." };
  const found = await loadReminderFor(staff, reminderId);
  if (!found) return { ok: false, error: "Reminder not found." };
  const { r, client } = found;
  if (r.done_at) return { ok: false, error: "This reminder is already done." };
  const to = snoozeTarget(option, Date.now());
  const res = await db.run("UPDATE lead_reminders SET remind_at = ?, snoozed = LEAST(snoozed + 1, 32000) WHERE id = ? AND done_at IS NULL AND remind_at = ?", [
    to,
    r.id,
    new Date(r.remind_at),
  ]);
  if (!res.affectedRows) return { ok: false, error: "Someone changed this reminder meanwhile. Refresh and try again." };
  await logClientActivity({ clientId: client.id, type: "reminder", body: `Reminder snoozed to ${formatDateTime(to.toISOString())}\n${short(r.message)}`, actorId: staff.userId });
  refresh(client.id);
  return { ok: true, message: `Snoozed to ${formatDateTime(to.toISOString())}.` };
}

export async function deleteReminder(reminderId: string): Promise<ActionState> {
  const staff = await requireStaff();
  const found = await loadReminderFor(staff, reminderId);
  if (!found) return { ok: false, error: "Reminder not found." };
  const { r, client } = found;
  if (!canManage(staff, r)) return { ok: false, error: "Only the person who set it, the person it's for, or an admin can delete this reminder." };
  const binned = await copyToBin({
    kind: "reminder",
    entityId: r.id,
    label: short(r.message) || "Reminder",
    detail: client.name,
    actorId: staff.userId,
    tables: [{ table: "lead_reminders", where: "id = ?", values: [r.id] }],
  });
  if (binned) {
    await logClientActivity({ clientId: client.id, type: "reminder", body: `Reminder moved to the bin\n${short(r.message)}`, actorId: staff.userId });
  }
  refresh(client.id);
  return { ok: true, message: "Reminder moved to the bin." };
}
