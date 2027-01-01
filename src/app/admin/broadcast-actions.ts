"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { logActivity } from "@/lib/activity";
import { requireAdminFor } from "@/lib/auth";
import {
  cleanPhone,
  createBroadcast,
  drainBroadcasts,
  getBroadcast,
  MAX_RECIPIENTS,
  PREVIOUS_WHO,
  optIn,
  optOut,
  resolveAudience,
  resolveVariables,
  retryFailedRecipients,
  setBroadcastStatus,
  type AudienceSpec,
  type BroadcastInput,
  type Contact,
  type VariableSource,
} from "@/lib/broadcast";
import { db } from "@/lib/db";
import { storeHeaderMedia, type MediaUploadResult } from "@/lib/broadcast-media-store";
import { sendTemplateMessage, type HeaderMedia } from "@/lib/whatsapp";
import type { ActionState } from "@/lib/types";

// Admin → Broadcasts. Every action is admin-only. Sending happens after the response
// (after()) and, for scheduled broadcasts, from /api/cron/broadcasts.

const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const LANG = /^[a-z]{2,3}(_[A-Z]{2,4})?$/;
const MEDIA = new Set(["image", "video", "document"]);

function cleanSources(list: unknown): VariableSource[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 30).map((s) => {
    const v = (s ?? {}) as Record<string, unknown>;
    return v.kind === "field"
      ? { kind: "field" as const, field: String(v.field ?? "name").slice(0, 80), fallback: String(v.fallback ?? "").slice(0, 1000) }
      : { kind: "text" as const, value: String(v.value ?? "").slice(0, 1000) };
  });
}

function cleanMedia(m: unknown): HeaderMedia | null {
  const v = (m ?? null) as Record<string, unknown> | null;
  if (!v || !MEDIA.has(String(v.type))) return null;
  const link = String(v.link ?? "").trim();
  if (!/^https:\/\/\S+$/.test(link)) return null;
  return { type: v.type as HeaderMedia["type"], link, filename: v.filename ? String(v.filename).slice(0, 200) : undefined };
}

/** Limits the audience spec to known shapes and sizes. */
const posInt = (x: unknown, max: number) => {
  const n = Math.floor(Number(x));
  return Number.isFinite(n) && n > 0 ? Math.min(max, n) : null;
};
const UUIDISH = /^[0-9a-f-]{36}$/i;

/** The CRM leads filters, checked: only known shapes reach the SQL (values are parameters). */
function cleanClientAudience(c: Record<string, unknown>, list: (x: unknown) => string[]): NonNullable<AudienceSpec["clients"]> {
  const ids = (x: unknown, max = 50) => (Array.isArray(x) ? x.map(String).filter((s) => UUIDISH.test(s)).slice(0, max) : []);
  const words = (x: unknown, max = 30) => (Array.isArray(x) ? x.map((s) => String(s).trim().slice(0, 60)).filter(Boolean).slice(0, max) : []);
  const day = (x: unknown) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  const money = (x: unknown) => posInt(x, 10_000_000_000);
  const contact = c.contact === "never" ? "never" : posInt(c.contact, 3650);
  const followUp = c.followUp === "overdue" || c.followUp === "week" || c.followUp === "none" ? c.followUp : null;
  return {
    types: list(c.types),
    statuses: list(c.statuses),
    sources: list(c.sources),
    desks: list(c.desks).filter((d) => d === "sale" || d === "rent"),
    receivedDays: posInt(c.receivedDays, 3650),
    receivedFrom: day(c.receivedFrom),
    receivedTo: day(c.receivedTo),
    propertyIds: ids(c.propertyIds),
    enquiredLocalities: words(c.enquiredLocalities),
    budgetMin: money(c.budgetMin),
    budgetMax: money(c.budgetMax),
    localities: words(c.localities),
    propertyTypes: list(c.propertyTypes),
    bedrooms: Array.isArray(c.bedrooms) ? c.bedrooms.map(Number).filter((b) => b >= 1 && b <= 4).slice(0, 4) : [],
    temperatures: list(c.temperatures).filter((t) => ["hot", "warm", "cold"].includes(t)),
    agents: Array.isArray(c.agents) ? c.agents.map(String).filter((a) => a === "none" || UUIDISH.test(a)).slice(0, 50) : [],
    tags: Array.isArray(c.tags) ? c.tags.map(String).filter((t) => /^\d{1,10}$/.test(t)).slice(0, 30) : [],
    contact,
    followUp,
    openOnly: Boolean(c.openOnly),
    matchPropertyId: typeof c.matchPropertyId === "string" && UUIDISH.test(c.matchPropertyId) ? c.matchPropertyId : null,
  };
}

function cleanAudience(a: unknown): AudienceSpec {
  const v = (a ?? {}) as Record<string, unknown>;
  const list = (x: unknown) => (Array.isArray(x) ? x.map(String).filter((s) => /^[a-z_]{1,32}$/.test(s)).slice(0, 20) : []);
  const clients = v.clients as Record<string, unknown> | null | undefined;
  const enquiries = v.enquiries as Record<string, unknown> | null | undefined;
  const contacts = Array.isArray(v.contacts) ? v.contacts.slice(0, MAX_RECIPIENTS + 1000) : [];
  return {
    clients: clients ? cleanClientAudience(clients, list) : null,
    skipRecentDays: posInt(v.skipRecentDays, 365),
    members: Boolean(v.members),
    enquiries: enquiries ? { days: Number(enquiries.days) > 0 ? Math.min(3650, Math.floor(Number(enquiries.days))) : null } : null,
    contacts: contacts.map((c) => {
      const r = (c ?? {}) as Record<string, unknown>;
      const fields: Record<string, string> = {};
      if (r.fields && typeof r.fields === "object") {
        for (const [k, val] of Object.entries(r.fields as Record<string, unknown>).slice(0, 30)) fields[String(k).slice(0, 80)] = String(val ?? "").slice(0, 1000);
      }
      return { phone: String(r.phone ?? "").slice(0, 40), name: r.name ? String(r.name).slice(0, 120) : undefined, fields };
    }),
    picked: Array.isArray(v.picked) ? [...new Set(v.picked.map(String).filter((id) => UUIDISH.test(id)))].slice(0, MAX_RECIPIENTS) : [],
    previous: (() => {
      const p = v.previous as Record<string, unknown> | null | undefined;
      if (!p || typeof p.id !== "string" || !UUIDISH.test(p.id)) return null;
      const who = PREVIOUS_WHO.find((w) => w.value === p.who)?.value ?? "all";
      return { id: p.id, who };
    })(),
  };
}

export type CustomerHit = { id: string; name: string; phone: string; stage: string; agent: string | null };

/** New broadcast → Audience → Choose customers: search leads by name or number. */
export async function searchBroadcastCustomers(q: string): Promise<CustomerHit[]> {
  await requireAdminFor("whatsapp");
  const term = String(q ?? "").trim().slice(0, 60);
  if (term.length < 2) return [];
  const digits = term.replace(/\D/g, "");
  const like = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = await db.all<{ id: string; name: string; phone: string; status: string; agent: string | null }>(
    `SELECT c.id, c.name, c.phone, c.status, u.name AS agent FROM clients c LEFT JOIN users u ON u.id = c.assigned_to
      WHERE c.deleted_at IS NULL AND c.phone IS NOT NULL AND (c.name LIKE ?${digits.length >= 3 ? " OR c.phone LIKE ?" : ""})
      ORDER BY c.updated_at DESC LIMIT 30`,
    digits.length >= 3 ? [like, `%${digits}%`] : [like],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, stage: r.status, agent: r.agent }));
}

/** New broadcast → Audience → From a past broadcast: the ones to pick from, newest first. */
export async function pastBroadcastsForAudience(): Promise<{ id: string; name: string; at: string | null; total: number; read: number; replied: number; failed: number }[]> {
  await requireAdminFor("whatsapp");
  const rows = await db.all<{ id: string; name: string; at: string | null; total: number; read: number; replied: number; failed: number }>(
    `SELECT b.id, b.name, COALESCE(b.started_at, b.scheduled_at, b.created_at) AS at, COUNT(r.id) AS total,
            SUM(r.status = 'read') AS \`read\`, SUM(r.replied_at IS NOT NULL) AS replied, SUM(r.status = 'failed') AS failed
       FROM broadcasts b JOIN broadcast_recipients r ON r.broadcast_id = b.id
      WHERE b.status IN ('sending', 'done', 'paused', 'cancelled')
      GROUP BY b.id ORDER BY at DESC LIMIT 60`,
  );
  return rows.map((r) => ({ ...r, total: Number(r.total), read: Number(r.read) || 0, replied: Number(r.replied) || 0, failed: Number(r.failed) || 0 }));
}

function cleanInput(raw: unknown): BroadcastInput | string {
  const v = (raw ?? {}) as Record<string, unknown>;
  const name = String(v.name ?? "").trim().slice(0, 120);
  if (name.length < 2) return "Give the broadcast a name.";
  const t = (v.template ?? {}) as Record<string, unknown>;
  const tName = String(t.name ?? "");
  const tLang = String(t.lang ?? "");
  if (!TEMPLATE_NAME.test(tName) || !LANG.test(tLang)) return "Choose an approved template.";
  const c = (v.config ?? {}) as Record<string, unknown>;
  const config = {
    body: String(c.body ?? "").slice(0, 4000),
    header: c.header ? String(c.header).slice(0, 200) : null,
    headerFormat: c.headerFormat ? String(c.headerFormat).slice(0, 20) : null,
    footer: c.footer ? String(c.footer).slice(0, 200) : null,
    buttons: Array.isArray(c.buttons) ? c.buttons.map(String).slice(0, 10) : [],
    headerMedia: cleanMedia(c.headerMedia),
    variables: cleanSources(c.variables),
    headerVariables: cleanSources(c.headerVariables),
  };
  if (["IMAGE", "VIDEO", "DOCUMENT"].includes(config.headerFormat ?? "") && !config.headerMedia) {
    return `This template has a ${config.headerFormat!.toLowerCase()} header. Add a public https link to the file.`;
  }
  let scheduledAt: string | null = null;
  if (v.scheduledAt) {
    const d = new Date(String(v.scheduledAt));
    if (Number.isNaN(d.getTime())) return "Choose a valid date and time.";
    if (d.getTime() > Date.now() + 60_000) scheduledAt = d.toISOString();
    if (d.getTime() > Date.now() + 90 * 86_400_000) return "Schedule within the next 90 days.";
  }
  return {
    name,
    template: { name: tName, lang: tLang, category: t.category ? String(t.category).slice(0, 32) : null },
    config,
    audience: cleanAudience(v.audience),
    scheduledAt,
  };
}

export type AudienceEstimate =
  | { ok: true; count: number; optedOut: number; invalid: number; duplicates: number; sample: Contact[] }
  | { ok: false; error: string };

/** Wizard: how many people the audience reaches, and a few of them for the preview. */
export async function estimateAudience(spec: AudienceSpec): Promise<AudienceEstimate> {
  await requireAdminFor("whatsapp");
  try {
    const r = await resolveAudience(cleanAudience(spec));
    return { ok: true, count: r.contacts.length, optedOut: r.optedOut, invalid: r.invalid, duplicates: r.duplicates, sample: r.contacts.slice(0, 5) };
  } catch (e) {
    console.error("[broadcast] estimate failed", e);
    return { ok: false, error: "Couldn't count the audience." };
  }
}

/** Wizard: sends the broadcast's template to one number, filled in as for the first recipient. */
export async function sendBroadcastTest(raw: unknown, phone: string): Promise<ActionState> {
  await requireAdminFor("whatsapp");
  const input = cleanInput(raw);
  if (typeof input === "string") return { ok: false, error: input };
  const to = cleanPhone(String(phone ?? ""));
  if (!to) return { ok: false, error: "Enter a valid test number with country code." };
  const sample = (await resolveAudience(input.audience)).contacts[0] ?? { phone: to, name: "Test", fields: {} };
  const contact = { ...sample, phone: to };
  const result = await sendTemplateMessage(to, {
    name: input.template.name,
    lang: input.template.lang,
    body: resolveVariables(input.config.variables, contact),
    header: resolveVariables(input.config.headerVariables, contact),
    media: input.config.headerMedia,
  });
  return result.ok ? { ok: true, message: `Test sent to +${to}.` } : { ok: false, error: `Meta: ${result.error}` };
}

export async function createBroadcastAction(raw: unknown): Promise<{ ok: true; id: string; recipients: number } | { ok: false; error: string }> {
  const admin = await requireAdminFor("whatsapp");
  const input = cleanInput(raw);
  if (typeof input === "string") return { ok: false, error: input };
  try {
    const { id, recipients } = await createBroadcast(input, admin.userId);
    await logActivity({ entityType: "message", entityId: id, action: "broadcast_created", actorType: "admin", actorId: admin.userId, diff: { name: input.name, template: input.template.name, recipients } });
    if (!input.scheduledAt) after(drainBroadcasts);
    revalidatePath("/admin/broadcasts");
    return { ok: true, id, recipients };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't create the broadcast." };
  }
}

async function control(id: string, action: "pause" | "resume" | "cancel" | "send_now"): Promise<ActionState> {
  const admin = await requireAdminFor("whatsapp");
  const b = await getBroadcast(id);
  if (!b) return { ok: false, error: "Broadcast not found." };
  let ok = false;
  if (action === "pause") ok = await setBroadcastStatus(id, ["sending", "scheduled"], "paused");
  if (action === "resume") {
    ok = await setBroadcastStatus(id, ["paused"], "sending");
    if (ok) after(drainBroadcasts);
  }
  if (action === "cancel") ok = await setBroadcastStatus(id, ["scheduled", "sending", "paused"], "cancelled");
  if (action === "send_now") {
    ok = (await db.run("UPDATE broadcasts SET scheduled_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'scheduled'", [id])).affectedRows > 0;
    if (ok) after(drainBroadcasts);
  }
  if (!ok) return { ok: false, error: "The broadcast has already moved on. Refresh the page." };
  await logActivity({ entityType: "message", entityId: id, action: `broadcast_${action}`, actorType: "admin", actorId: admin.userId, diff: { name: b.name } });
  revalidatePath("/admin/broadcasts");
  revalidatePath(`/admin/broadcasts/${id}`);
  const label = { pause: "Paused.", resume: "Sending again.", cancel: "Cancelled. Messages already sent stay sent.", send_now: "Sending now." }[action];
  return { ok: true, message: label };
}

export async function pauseBroadcast(id: string) {
  return control(id, "pause");
}
export async function resumeBroadcast(id: string) {
  return control(id, "resume");
}
export async function cancelBroadcast(id: string) {
  return control(id, "cancel");
}
export async function sendBroadcastNow(id: string) {
  return control(id, "send_now");
}

export async function retryFailedBroadcast(id: string): Promise<ActionState> {
  const admin = await requireAdminFor("whatsapp");
  const n = await retryFailedRecipients(id);
  if (!n) return { ok: false, error: "No failed messages to retry." };
  await logActivity({ entityType: "message", entityId: id, action: "broadcast_retry", actorType: "admin", actorId: admin.userId, diff: { recipients: n } });
  after(drainBroadcasts);
  revalidatePath(`/admin/broadcasts/${id}`);
  return { ok: true, message: `Retrying ${n} failed message${n === 1 ? "" : "s"}.` };
}

/** Only finished or cancelled broadcasts can be deleted (with their recipient report). */
export async function deleteBroadcast(id: string): Promise<ActionState> {
  const admin = await requireAdminFor("whatsapp");
  const b = await getBroadcast(id);
  if (!b) return { ok: false, error: "Broadcast not found." };
  if (b.status !== "done" && b.status !== "cancelled") return { ok: false, error: "Cancel the broadcast before deleting it." };
  await db.run("DELETE FROM broadcasts WHERE id = ?", [id]);
  await logActivity({ entityType: "message", entityId: id, action: "broadcast_deleted", actorType: "admin", actorId: admin.userId, diff: { name: b.name } });
  revalidatePath("/admin/broadcasts");
  return { ok: true, message: "Deleted." };
}

/** Opt-outs page: add numbers (one per line or comma separated). */
export async function addOptOuts(text: string): Promise<ActionState> {
  await requireAdminFor("whatsapp");
  const phones = [...new Set(String(text ?? "").split(/[\s,;]+/).map((p) => cleanPhone(p)).filter((p): p is string => Boolean(p)))].slice(0, 5000);
  if (!phones.length) return { ok: false, error: "No valid numbers found." };
  for (const p of phones) await optOut(p, "admin");
  revalidatePath("/admin/broadcasts/opt-outs");
  return { ok: true, message: `${phones.length} number${phones.length === 1 ? "" : "s"} won't get broadcasts.` };
}

export async function removeOptOut(phone: string): Promise<ActionState> {
  await requireAdminFor("whatsapp");
  const p = cleanPhone(String(phone ?? ""));
  if (!p) return { ok: false, error: "Invalid number." };
  await optIn(p);
  await db.run("UPDATE users SET wa_opt_out = 0 WHERE phone = ?", [p]);
  revalidatePath("/admin/broadcasts/opt-outs");
  return { ok: true, message: `+${p} can get broadcasts again.` };
}

/** New broadcast → header image / video / document: upload from the computer. */
export async function uploadBroadcastMedia(form: FormData): Promise<MediaUploadResult> {
  const staff = await requireAdminFor("whatsapp");
  return storeHeaderMedia(form.get("file"), String(form.get("kind") ?? ""), staff.userId);
}

// ----- Drafts (Broadcasts → Drafts): New broadcast saves itself as it goes. -----

const DRAFT_MAX_CHARS = 3_000_000;

/** Saves the wizard's state. `id` null creates the draft; returns its id. */
export async function saveBroadcastDraft(id: string | null, data: unknown): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const staff = await requireAdminFor("whatsapp");
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "Nothing to save." };
  const json = JSON.stringify(data);
  if (json.length > DRAFT_MAX_CHARS) return { ok: false, error: "This draft is too big to save. Upload a smaller list." };
  const v = data as Record<string, unknown>;
  const name = String(v.name ?? "").trim().slice(0, 200);
  const tpl = String(v.tpl ?? "").split("|")[0].slice(0, 512) || null;
  if (id !== null) {
    if (!UUIDISH.test(String(id))) return { ok: false, error: "Draft not found." };
    const n = await db.update("broadcast_drafts", { name, template_name: tpl, data: json, updated_by: staff.userId, updated_at: new Date() }, "id = ?", [id]);
    if (n) return { ok: true, id };
    // Deleted in another tab: save it again as a new draft.
  }
  const newId = crypto.randomUUID();
  // No revalidatePath: it would re-render the wizard mid-typing; the list is read fresh anyway.
  await db.insert("broadcast_drafts", { id: newId, name, template_name: tpl, data: json, created_by: staff.userId, updated_by: staff.userId });
  return { ok: true, id: newId };
}

export async function deleteBroadcastDraft(id: string): Promise<ActionState> {
  const staff = await requireAdminFor("whatsapp");
  if (!UUIDISH.test(String(id))) return { ok: false, error: "Draft not found." };
  const row = await db.one<{ name: string }>("SELECT name FROM broadcast_drafts WHERE id = ?", [id]);
  if (!row) return { ok: false, error: "Draft already deleted." };
  await db.run("DELETE FROM broadcast_drafts WHERE id = ?", [id]);
  await logActivity({ entityType: "message", entityId: id, action: "broadcast_draft_deleted", actorType: "admin", actorId: staff.userId, diff: { name: row.name } });
  revalidatePath("/admin/broadcasts");
  return { ok: true, message: "Draft deleted." };
}
