"use server";

import { revalidatePath } from "next/cache";
import { requireFullAdmin, requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientScope, createOrMergeLead } from "@/lib/crm";
import { normalizeIndianPhone } from "@/lib/format";
import {
  addNote,
  canSeeChat,
  ensureConversation,
  optIn,
  optOut,
  saveInboxSettings,
  sendChatFile,
  sendChatTemplate,
  sendChatText,
  type InboxSettings,
} from "@/lib/wa-inbox";
import { metaTemplates, type HeaderMedia } from "@/lib/whatsapp";
import { storeHeaderMedia, type MediaUploadResult } from "@/lib/broadcast-media-store";

// Admin → WhatsApp → Live chat. Anyone who may see a chat (chatScope in lib/wa-inbox)
// can answer it; settings and quick replies are admin-only.

type Result = { ok: true } | { ok: false; error: string };

const PHONE = /^\d{8,15}$/;
const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const LANG = /^[a-z]{2,3}(_[A-Z]{2,4})?$/;
const STATUSES = new Set(["open", "pending", "resolved"]);

async function staffFor(phone: unknown) {
  const staff = await requireStaff();
  if (typeof phone !== "string" || !PHONE.test(phone)) return { staff, error: "Unknown number." };
  if (!(await canSeeChat(staff, phone))) return { staff, error: "This chat isn't yours." };
  return { staff, error: null };
}

const done = (r: { ok: boolean; error?: string }): Result => (r.ok ? { ok: true } : { ok: false, error: r.error ?? "Couldn't send." });

export async function sendChatMessage(phone: string, text: string, replyTo?: string | null): Promise<Result> {
  const { staff, error } = await staffFor(phone);
  if (error) return { ok: false, error };
  const reply = typeof replyTo === "string" && /^[\w.=:-]{5,200}$/.test(replyTo) ? replyTo : null;
  return done(await sendChatText(phone, String(text ?? ""), staff.userId, "agent", reply));
}

export async function sendChatAttachment(formData: FormData): Promise<Result> {
  const phone = String(formData.get("phone") ?? "");
  const { staff, error } = await staffFor(phone);
  if (error) return { ok: false, error };
  const file = formData.get("file");
  if (!(file instanceof File)) return { ok: false, error: "Choose a file." };
  return done(await sendChatFile(phone, file, String(formData.get("caption") ?? ""), staff.userId));
}

export async function sendChatTemplateAction(
  phone: string,
  t: { name: string; lang: string; body: string[]; header: string[]; media: HeaderMedia | null },
  previewText: string,
): Promise<Result> {
  const { staff, error } = await staffFor(phone);
  if (error) return { ok: false, error };
  if (!TEMPLATE_NAME.test(t?.name ?? "") || !LANG.test(t?.lang ?? "")) return { ok: false, error: "Pick a template." };
  const clean = (list: unknown) => (Array.isArray(list) ? list.slice(0, 20).map((v) => String(v ?? "").trim().slice(0, 1000)) : []);
  const body = clean(t.body);
  const header = clean(t.header);
  if ([...body, ...header].some((v) => !v)) return { ok: false, error: "Fill in every variable." };
  let media: HeaderMedia | null = null;
  if (t.media) {
    const link = String(t.media.link ?? "").trim();
    if (!/^https:\/\/\S+$/.test(link)) return { ok: false, error: "This template needs a header file link (https://…)." };
    if (!["image", "video", "document"].includes(t.media.type)) return { ok: false, error: "Unknown header type." };
    media = { type: t.media.type, link, filename: t.media.filename?.slice(0, 200) };
  }
  return done(await sendChatTemplate(phone, { name: t.name, lang: t.lang, body, header, media }, String(previewText ?? "").slice(0, 4000), staff.userId));
}

export async function addChatNote(phone: string, text: string): Promise<Result> {
  const { staff, error } = await staffFor(phone);
  if (error) return { ok: false, error };
  if (!String(text ?? "").trim()) return { ok: false, error: "Write a note first." };
  await addNote(phone, String(text), staff.userId);
  return { ok: true };
}

export async function markChatRead(phone: string): Promise<void> {
  const { error } = await staffFor(phone);
  if (error) return;
  await db.run("UPDATE wa_conversations SET unread = 0 WHERE phone = ? AND unread > 0", [phone]);
}

export async function markChatUnread(phone: string): Promise<Result> {
  const { error } = await staffFor(phone);
  if (error) return { ok: false, error };
  await db.run("UPDATE wa_conversations SET unread = GREATEST(unread, 1) WHERE phone = ?", [phone]);
  revalidatePath("/admin/chats");
  return { ok: true };
}

export async function setChatStatus(phone: string, status: string): Promise<Result> {
  const { error } = await staffFor(phone);
  if (error) return { ok: false, error };
  if (!STATUSES.has(status)) return { ok: false, error: "Unknown status." };
  await ensureConversation(phone);
  await db.update("wa_conversations", { status, ...(status === "resolved" ? { unread: 0 } : {}) }, "phone = ?", [phone]);
  revalidatePath("/admin/chats");
  return { ok: true };
}

export async function assignChat(phone: string, userId: string): Promise<Result> {
  const { staff, error } = await staffFor(phone);
  if (error) return { ok: false, error };
  const to = userId || null;
  // Agents may take a chat or hand it back; only admins hand chats to others.
  if (staff.role !== "admin" && to && to !== staff.userId) return { ok: false, error: "Only an admin can assign chats to someone else." };
  if (to && !(await db.one("SELECT id FROM users WHERE id = ? AND role IN ('admin', 'agent') AND is_active = 1", [to]))) return { ok: false, error: "Unknown team member." };
  await ensureConversation(phone);
  await db.update("wa_conversations", { assigned_to: to }, "phone = ?", [phone]);
  revalidatePath("/admin/chats");
  return { ok: true };
}

export async function setChatLabels(phone: string, labels: string[]): Promise<Result> {
  const { error } = await staffFor(phone);
  if (error) return { ok: false, error };
  const clean = Array.from(new Set((Array.isArray(labels) ? labels : []).map((l) => String(l).trim().replace(/\s+/g, " ").slice(0, 30)).filter(Boolean))).slice(0, 10);
  await ensureConversation(phone);
  await db.update("wa_conversations", { labels: clean.length ? JSON.stringify(clean) : null }, "phone = ?", [phone]);
  revalidatePath("/admin/chats");
  return { ok: true };
}

export async function toggleChatStar(phone: string): Promise<Result> {
  const { error } = await staffFor(phone);
  if (error) return { ok: false, error };
  await ensureConversation(phone);
  await db.run("UPDATE wa_conversations SET starred = 1 - starred WHERE phone = ?", [phone]);
  revalidatePath("/admin/chats");
  return { ok: true };
}

/** Starts (or opens) a chat with any Indian number or a lead the person can see. */
export async function openChatFor(input: string): Promise<{ ok: true; phone: string } | { ok: false; error: string }> {
  const staff = await requireStaff();
  const phone = normalizeIndianPhone(String(input ?? "")) ?? (/^\d{11,15}$/.test(String(input ?? "").replace(/\D/g, "")) ? String(input).replace(/\D/g, "") : null);
  if (!phone) return { ok: false, error: "Enter a WhatsApp number with 10 digits (or with the country code)." };
  if (staff.role !== "admin" && !(await canSeeChat(staff, phone))) return { ok: false, error: "Agents can start chats with their own leads only." };
  await ensureConversation(phone);
  if (staff.role !== "admin") await db.update("wa_conversations", { assigned_to: staff.userId }, "phone = ? AND assigned_to IS NULL", [phone]);
  revalidatePath("/admin/chats");
  return { ok: true, phone };
}

/** Makes this chat a lead (source WhatsApp), or links the lead that already has the number. */
export async function createLeadFromChat(phone: string, name: string): Promise<Result> {
  const { staff, error } = await staffFor(phone);
  if (error) return { ok: false, error };
  const clean = String(name ?? "").trim();
  if (!clean) return { ok: false, error: "Enter their name." };
  const r = await createOrMergeLead({ name: clean, phone, source: "whatsapp", message: "Added from WhatsApp live chat", activityType: "whatsapp", actorId: staff.userId });
  if (!r.ok) return { ok: false, error: r.error === "invalid_phone" ? "Only Indian mobile numbers can be leads." : "Couldn't create the lead." };
  const owner = await db.one<{ assigned_to: string | null }>("SELECT assigned_to FROM clients WHERE id = ?", [r.clientId]);
  await ensureConversation(phone);
  await db.run("UPDATE wa_conversations SET client_id = ?, assigned_to = COALESCE(assigned_to, ?) WHERE phone = ?", [r.clientId, owner?.assigned_to ?? null, phone]);
  revalidatePath("/admin/chats");
  return { ok: true };
}

export async function setChatOptOut(phone: string, out: boolean): Promise<Result> {
  const { error } = await staffFor(phone);
  if (error) return { ok: false, error };
  if (out) {
    await optOut(phone, "admin");
    await db.update("users", { wa_opt_out: true }, "phone = ?", [phone]);
  } else {
    await optIn(phone);
    await db.update("users", { wa_opt_out: false }, "phone = ?", [phone]);
  }
  revalidatePath("/admin/chats");
  return { ok: true };
}

export type ChatTemplate = { name: string; lang: string; category: string; header: string | null; headerFormat: string | null; body: string; footer: string | null; buttons: string[] };

/** Approved templates for the chat's "Send template" (login-code templates left out). */
export async function loadChatTemplates(): Promise<{ ok: true; templates: ChatTemplate[] } | { ok: false; error: string }> {
  await requireStaff();
  const list = await metaTemplates();
  if (!list) return { ok: false, error: "Couldn't load templates from Meta. Check Settings → WhatsApp." };
  return {
    ok: true,
    templates: list
      .filter((t) => t.status === "APPROVED" && t.category !== "AUTHENTICATION" && t.headerFormat !== "LOCATION")
      .map((t) => ({ name: t.name, lang: t.language, category: t.category, header: t.header, headerFormat: t.headerFormat, body: t.body, footer: t.footer, buttons: t.buttons })),
  };
}

/** Leads (that this person can see) by name or number, for "New chat". */
export async function searchChatContacts(q: string): Promise<{ name: string; phone: string; status: string }[]> {
  const staff = await requireStaff();
  const term = String(q ?? "").trim().slice(0, 60);
  if (term.length < 2) return [];
  const scope = clientScope(staff);
  const digits = term.replace(/\D/g, "");
  const like = `%${term.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
  return db.all(
    `SELECT c.name, c.phone, c.status FROM clients c WHERE ${scope.sql} AND (c.name LIKE ?${digits.length >= 3 ? " OR c.phone LIKE ?" : ""})
      ORDER BY c.updated_at DESC LIMIT 8`,
    [...scope.values, like, ...(digits.length >= 3 ? [`%${digits}%`] : [])],
  );
}

// ---------------------------------------------------------------------------
// Admin: auto-replies, business hours, quick replies
// ---------------------------------------------------------------------------

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function saveChatSettings(s: InboxSettings): Promise<Result> {
  await requireFullAdmin();
  const text = (v: unknown, max = 1000) => String(v ?? "").trim().slice(0, max);
  const days = Array.isArray(s?.days) ? Array.from(new Set(s.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))) : [];
  if (!HHMM.test(s?.from ?? "") || !HHMM.test(s?.to ?? "")) return { ok: false, error: "Pick opening and closing times." };
  if (s.welcomeOn && !text(s.welcome)) return { ok: false, error: "Write the welcome message, or turn it off." };
  if (s.awayOn && !text(s.away)) return { ok: false, error: "Write the away message, or turn it off." };
  if (s.awayOn && !days.length) return { ok: false, error: "Tick at least one working day." };
  const keywords = (Array.isArray(s.keywords) ? s.keywords : [])
    .map((k) => ({ keyword: text(k?.keyword, 60), reply: text(k?.reply), exact: Boolean(k?.exact) }))
    .filter((k) => k.keyword || k.reply)
    .slice(0, 50);
  if (keywords.some((k) => !k.keyword || !k.reply)) return { ok: false, error: "Every keyword needs a word and a reply." };
  await saveInboxSettings({
    welcomeOn: Boolean(s.welcomeOn),
    welcome: text(s.welcome),
    awayOn: Boolean(s.awayOn),
    away: text(s.away),
    days,
    from: s.from,
    to: s.to,
    keywords,
    createLeads: Boolean(s.createLeads),
    reopenOnReply: Boolean(s.reopenOnReply),
  });
  revalidatePath("/admin/chats/settings");
  revalidatePath("/admin/automations/whatsapp-replies");
  return { ok: true };
}

export async function saveQuickReply(id: number | null, shortcut: string, body: string): Promise<Result> {
  const staff = await requireFullAdmin();
  const key = String(shortcut ?? "").trim().toLowerCase().replace(/^\//, "").replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  const text = String(body ?? "").trim().slice(0, 4000);
  if (!key) return { ok: false, error: "Shortcut: letters, numbers, - or _." };
  if (!text) return { ok: false, error: "Write the reply." };
  try {
    if (id) await db.update("wa_quick_replies", { shortcut: key, body: text }, "id = ?", [id]);
    else await db.insert("wa_quick_replies", { shortcut: key, body: text, created_by: staff.userId });
  } catch (e) {
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") return { ok: false, error: `/${key} already exists.` };
    throw e;
  }
  revalidatePath("/admin/chats/settings");
  revalidatePath("/admin/automations/whatsapp-replies");
  revalidatePath("/admin/chats");
  return { ok: true };
}

export async function deleteQuickReply(id: number): Promise<Result> {
  await requireFullAdmin();
  await db.run("DELETE FROM wa_quick_replies WHERE id = ?", [Number(id)]);
  revalidatePath("/admin/chats/settings");
  revalidatePath("/admin/automations/whatsapp-replies");
  revalidatePath("/admin/chats");
  return { ok: true };
}

/** Live chat → Send a template: upload the header image / video / document. */
export async function uploadChatHeaderMedia(form: FormData): Promise<MediaUploadResult> {
  const { staff, error } = await staffFor(form.get("phone"));
  if (error) return { ok: false, error };
  return storeHeaderMedia(form.get("file"), String(form.get("kind") ?? ""), staff.userId);
}
