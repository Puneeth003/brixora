import "server-only";
import { notifyChatMessage } from "./push-events";
import { db, uuid } from "./db";
import { createOrMergeLead, clientScope } from "./crm";
import { normalizeIndianPhone } from "./format";
import { graphVersion, metaTemplates, normalizePhone, sendTemplateMessage, templateSettings, whatsappConnection, type HeaderMedia, type TemplateName, type WhatsAppConnection } from "./whatsapp";
import { SUGGESTED_TEMPLATES } from "./wa-template-types";
import { optIn, optOut, optedOutPhones } from "./broadcast";
import type { Staff } from "./auth";
import { greetName } from "./names";

// WhatsApp live chat (an AiSensy / WATI style team inbox), migration 019.
// Inbound messages arrive through the webhook (recordInbound); the team answers from
// Admin → WhatsApp → Live chat. Meta's rule: free-form messages only within 24 hours of the
// customer's last message; after that only an approved template can open the chat again.
// Website notifications (`messages`) and broadcasts (`broadcast_recipients`) are shown in
// the same thread, so the whole history with a number is in one place.

export const WINDOW_MS = 24 * 3_600_000;
const IST_OFFSET_MS = 5.5 * 3_600_000;

export type ConvStatus = "open" | "pending" | "resolved";
export type ChatDirection = "in" | "out" | "note";
export type ChatSource = "customer" | "agent" | "template" | "auto" | "website" | "broadcast";

export type Conversation = {
  phone: string;
  profile_name: string | null;
  client_id: string | null;
  status: ConvStatus;
  assigned_to: string | null;
  labels: string | null;
  starred: boolean;
  unread: number;
  last_message_at: string | null;
  last_inbound_at: string | null;
  last_preview: string | null;
  last_direction: ChatDirection | null;
  welcomed_at: string | null;
  away_sent_at: string | null;
  created_at: string;
};

export type ThreadItem = {
  id: string;
  direction: ChatDirection;
  kind: string;
  body: string | null;
  mediaId: string | null;
  mediaMime: string | null;
  mediaName: string | null;
  meta: Record<string, unknown> | null;
  status: string;
  error: string | null;
  source: ChatSource;
  by: string | null;
  at: string;
};

export function parseLabels(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseMeta(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** True while the customer's last message is under 24 hours old (free text allowed). */
export function windowOpen(lastInboundAt: string | null | undefined, now: number) {
  return Boolean(lastInboundAt) && now - new Date(lastInboundAt as string).getTime() < WINDOW_MS;
}

// ---------------------------------------------------------------------------
// Settings: auto-replies and business hours (app_config "wa_inbox_settings")
// ---------------------------------------------------------------------------

export type KeywordReply = { keyword: string; reply: string; exact: boolean };

export type InboxSettings = {
  /** First message ever from a number: send the welcome text. */
  welcomeOn: boolean;
  welcome: string;
  /** Outside business hours: send the away text (at most once every 12 hours per chat). */
  awayOn: boolean;
  away: string;
  /** Business days, 0 = Sunday … 6 = Saturday (India time). */
  days: number[];
  /** "HH:MM", India time. */
  from: string;
  to: string;
  /** Keyword auto-replies (first match wins). */
  keywords: KeywordReply[];
  /** A message from a number that isn't a lead creates one (source WhatsApp). */
  createLeads: boolean;
  /** A resolved chat opens again when the customer writes. */
  reopenOnReply: boolean;
};

export const DEFAULT_SETTINGS: InboxSettings = {
  welcomeOn: false,
  welcome: "Hi {name}, thanks for messaging us! Our team will reply shortly.",
  awayOn: false,
  away: "Thanks for your message, {name}. We're closed right now and will reply as soon as we're back.",
  days: [1, 2, 3, 4, 5, 6],
  from: "09:30",
  to: "19:00",
  keywords: [],
  createLeads: true,
  reopenOnReply: true,
};

const SETTINGS_KEY = "wa_inbox_settings";

export async function inboxSettings(): Promise<InboxSettings> {
  const row = await db.one<{ value: string }>("SELECT value FROM app_config WHERE name = ?", [SETTINGS_KEY]);
  if (!row) return DEFAULT_SETTINGS;
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(row.value) as Partial<InboxSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveInboxSettings(s: InboxSettings) {
  await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [SETTINGS_KEY, JSON.stringify(s)]);
}

/** Inside business hours right now (India time)? */
export function isBusinessHours(s: Pick<InboxSettings, "days" | "from" | "to">, now: number) {
  const ist = new Date(now + IST_OFFSET_MS);
  if (!s.days.includes(ist.getUTCDay())) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const toMins = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const from = toMins(s.from);
  const to = toMins(s.to);
  return from <= to ? mins >= from && mins < to : mins >= from || mins < to;
}

/** {name} → first name (or "there"). */
export function fillName(text: string, name: string | null | undefined) {
  return text.replace(/\{name\}/gi, greetName(name));
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

function preview(kind: string, body: string | null) {
  const label: Record<string, string> = {
    image: "📷 Photo",
    video: "🎥 Video",
    audio: "🎤 Voice message",
    document: "📄 Document",
    sticker: "Sticker",
    location: "📍 Location",
    contacts: "👤 Contact",
    template: "Template",
    reaction: "Reaction",
  };
  const text = (body ?? "").replace(/\s+/g, " ").trim();
  if (kind === "text" || kind === "button" || kind === "interactive") return text.slice(0, 250) || "Message";
  return `${label[kind] ?? "Message"}${text ? `: ${text}` : ""}`.slice(0, 250);
}

/** The conversation row for a number, created when missing (linked to the lead with that phone). */
export async function ensureConversation(phone: string, profileName?: string | null): Promise<Conversation> {
  const existing = await db.one<Conversation>("SELECT * FROM wa_conversations WHERE phone = ?", [phone]);
  if (existing) {
    if (profileName && existing.profile_name !== profileName) {
      await db.update("wa_conversations", { profile_name: profileName.slice(0, 120) }, "phone = ?", [phone]);
    }
    return existing;
  }
  const client = await db.one<{ id: string; assigned_to: string | null }>("SELECT id, assigned_to FROM clients WHERE phone = ? AND deleted_at IS NULL", [phone]);
  await db.run(
    "INSERT IGNORE INTO wa_conversations (phone, profile_name, client_id, assigned_to, status) VALUES (?, ?, ?, ?, 'open')",
    [phone, profileName?.slice(0, 120) ?? null, client?.id ?? null, client?.assigned_to ?? null],
  );
  return (await db.one<Conversation>("SELECT * FROM wa_conversations WHERE phone = ?", [phone])) as Conversation;
}

async function touch(phone: string, kind: string, body: string | null, direction: ChatDirection) {
  if (direction === "note") return;
  await db.run(
    `UPDATE wa_conversations SET last_message_at = UTC_TIMESTAMP(3), last_preview = ?, last_direction = ?
      ${direction === "in" ? ", last_inbound_at = UTC_TIMESTAMP(3), unread = unread + 1" : ""} WHERE phone = ?`,
    [preview(kind, body), direction, phone],
  );
}

// ---------------------------------------------------------------------------
// Inbound (webhook)
// ---------------------------------------------------------------------------

export type InboundWa = {
  from: string;
  id: string;
  type: string;
  timestamp?: string;
  text?: { body: string };
  button?: { text: string; payload?: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string; description?: string } };
  image?: { id: string; mime_type?: string; caption?: string };
  video?: { id: string; mime_type?: string; caption?: string };
  audio?: { id: string; mime_type?: string; voice?: boolean };
  document?: { id: string; mime_type?: string; caption?: string; filename?: string };
  sticker?: { id: string; mime_type?: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string; wa_id?: string }[] }[];
  reaction?: { message_id: string; emoji?: string };
  context?: { id?: string };
};

/**
 * Saves a customer's message into their chat, links it to the lead (creating one when the
 * inbox settings say so) and sends any auto-reply. Never throws: the webhook must answer 200.
 */
export async function recordInbound(m: InboundWa, profileName: string | null, now: number) {
  try {
    const phone = normalizePhone(m.from);
    if (!phone) return;
    // Meta can deliver the same event twice.
    if (m.id && (await db.one("SELECT id FROM wa_chat_messages WHERE wa_message_id = ?", [m.id]))) return;

    let kind = m.type;
    let body: string | null = null;
    let media: { id: string; mime?: string; name?: string } | null = null;
    let meta: Record<string, unknown> | null = null;
    switch (m.type) {
      case "text":
        body = m.text?.body ?? "";
        break;
      case "button":
        body = m.button?.text ?? "";
        break;
      case "interactive":
        body = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
        break;
      case "image":
      case "video":
      case "audio":
      case "document":
      case "sticker": {
        const part = m[m.type];
        if (part) media = { id: part.id, mime: part.mime_type, name: m.type === "document" ? m.document?.filename : undefined };
        body = (part && "caption" in part ? part.caption : null) ?? null;
        break;
      }
      case "location":
        meta = { lat: m.location?.latitude, lng: m.location?.longitude, name: m.location?.name ?? null, address: m.location?.address ?? null };
        body = [m.location?.name, m.location?.address].filter(Boolean).join(", ") || null;
        break;
      case "contacts":
        meta = { contacts: (m.contacts ?? []).map((c) => ({ name: c.name?.formatted_name ?? null, phone: c.phones?.[0]?.phone ?? c.phones?.[0]?.wa_id ?? null })) };
        body = (m.contacts ?? []).map((c) => c.name?.formatted_name).filter(Boolean).join(", ") || null;
        break;
      case "reaction":
        meta = { to: m.reaction?.message_id ?? null };
        body = m.reaction?.emoji ?? null;
        // An emoji removed (empty) is ignored.
        if (!body) return;
        break;
      default:
        kind = "unsupported";
        body = null;
    }
    if (m.context?.id) meta = { ...(meta ?? {}), replyTo: m.context.id };

    const before = await db.one<Conversation>("SELECT * FROM wa_conversations WHERE phone = ?", [phone]);
    const settings = await inboxSettings();
    const conv = await ensureConversation(phone, profileName);

    // A number that isn't a lead yet becomes one (Indian mobiles only, like every intake).
    if (!conv.client_id && settings.createLeads && normalizeIndianPhone(phone)) {
      const lead = await createOrMergeLead({
        name: profileName?.trim() || `WhatsApp ${phone.slice(-4)}`,
        phone,
        source: "whatsapp",
        message: body ? `WhatsApp: ${body}` : "First WhatsApp message",
        activityType: "whatsapp",
      });
      if (lead.ok) {
        const owner = await db.one<{ assigned_to: string | null }>("SELECT assigned_to FROM clients WHERE id = ?", [lead.clientId]);
        await db.update("wa_conversations", { client_id: lead.clientId, assigned_to: conv.assigned_to ?? owner?.assigned_to ?? null }, "phone = ?", [phone]);
      }
    }

    await db.insert("wa_chat_messages", {
      id: uuid(),
      phone,
      direction: "in",
      kind,
      body: body?.slice(0, 4000) ?? null,
      media_id: media?.id ?? null,
      media_mime: media?.mime?.slice(0, 100) ?? null,
      media_name: media?.name?.slice(0, 255) ?? null,
      meta: meta ? JSON.stringify(meta) : null,
      wa_message_id: m.id || null,
      status: "received",
      source: "customer",
    });
    await touch(phone, kind, body, "in");
    // Staff notification: to the chat's agent, or the admins when nobody has the chat.
    notifyChatMessage(phone, preview(kind, body));
    if (conv.status === "resolved" && settings.reopenOnReply) await db.update("wa_conversations", { status: "open" }, "phone = ?", [phone]);

    await autoReply(phone, body, kind, before === null || before.last_inbound_at === null, settings, profileName ?? conv.profile_name, now);
    // Automations listening for WhatsApp messages (and journeys waiting for a reply) run now.
    void import("./automations").then((a) => a.kickAutomations()).catch((err) => console.error("[wa-inbox] automations not loaded", err));
  } catch (e) {
    console.error("[wa-inbox] inbound failed", e);
  }
}

async function autoReply(phone: string, body: string | null, kind: string, firstEver: boolean, s: InboxSettings, name: string | null, now: number) {
  // STOP / START are answered by the opt-out handling, never by an auto-reply.
  const word = (body ?? "").trim().toUpperCase();
  if (["STOP", "UNSUBSCRIBE", "STOP PROMOTIONS", "START", "SUBSCRIBE"].includes(word)) return;
  const conv = await db.one<Conversation>("SELECT * FROM wa_conversations WHERE phone = ?", [phone]);
  if (!conv) return;
  const leadName = conv.client_id ? (await db.one<{ name: string }>("SELECT name FROM clients WHERE id = ?", [conv.client_id]))?.name : null;
  const who = leadName ?? name;

  if (kind === "text" || kind === "button" || kind === "interactive") {
    const text = (body ?? "").trim().toLowerCase();
    const hit = s.keywords.find((k) => {
      const kw = k.keyword.trim().toLowerCase();
      return kw && (k.exact ? text === kw : text.includes(kw));
    });
    if (hit) {
      await sendChatText(phone, fillName(hit.reply, who), null, "auto");
      return;
    }
  }
  if (firstEver && s.welcomeOn && s.welcome.trim() && !conv.welcomed_at) {
    await db.update("wa_conversations", { welcomed_at: new Date() }, "phone = ?", [phone]);
    await sendChatText(phone, fillName(s.welcome, who), null, "auto");
    return;
  }
  if (s.awayOn && s.away.trim() && !isBusinessHours(s, now)) {
    const last = conv.away_sent_at ? new Date(conv.away_sent_at).getTime() : 0;
    if (now - last > 12 * 3_600_000) {
      await db.update("wa_conversations", { away_sent_at: new Date() }, "phone = ?", [phone]);
      await sendChatText(phone, fillName(s.away, who), null, "auto");
    }
  }
}

const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };

/** A delivery status for a message sent from the chat. False when it isn't one of ours. */
export async function recordChatStatus(waMessageId: string, status: string, error: string | null) {
  const row = await db.one<{ id: string; status: string }>("SELECT id, status FROM wa_chat_messages WHERE wa_message_id = ? AND direction = 'out'", [waMessageId]);
  if (!row) return false;
  if (status === "failed") {
    if ((RANK[row.status] ?? 0) < RANK.delivered) await db.update("wa_chat_messages", { status: "failed", error: (error ?? "failed").slice(0, 500) }, "id = ?", [row.id]);
  } else if (status in RANK && RANK[status] > (RANK[row.status] ?? -1)) {
    await db.update("wa_chat_messages", { status, error: null }, "id = ?", [row.id]);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Sending from the chat
// ---------------------------------------------------------------------------

export type ChatSend = { ok: true; id: string } | { ok: false; error: string };

async function postMessage(conn: WhatsAppConnection | null, payload: Record<string, unknown>): Promise<{ ok: true; waId: string } | { ok: false; error: string }> {
  if (!conn) {
    if (process.env.NODE_ENV === "production") return { ok: false, error: "WhatsApp is not connected (Settings → WhatsApp)." };
    console.log(`[whatsapp:dev] chat ${JSON.stringify(payload)}`);
    return { ok: true, waId: `dev-${uuid()}` };
  }
  try {
    const res = await fetch(`https://graph.facebook.com/${await graphVersion()}/${conn.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${conn.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: friendlyError(json?.error?.error_data?.details ?? json?.error?.message ?? `HTTP ${res.status}`, json?.error?.code) };
    return { ok: true, waId: json.messages?.[0]?.id ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function friendlyError(message: string, code?: number) {
  if (code === 131047 || /24 hours|re-engagement/i.test(message)) return "More than 24 hours since their last message: send a template to open the chat again.";
  if (code === 131026) return "This number can't receive WhatsApp messages (not on WhatsApp, or an old app).";
  return message;
}

async function logOut(phone: string, row: { kind: string; body: string | null; media?: { id: string; mime: string; name: string } | null; meta?: Record<string, unknown> | null; source: ChatSource; by: string | null }, result: { ok: true; waId: string } | { ok: false; error: string }) {
  const id = uuid();
  await db.insert("wa_chat_messages", {
    id,
    phone,
    direction: "out",
    kind: row.kind,
    body: row.body?.slice(0, 4000) ?? null,
    media_id: row.media?.id ?? null,
    media_mime: row.media?.mime ?? null,
    media_name: row.media?.name ?? null,
    meta: row.meta ? JSON.stringify(row.meta) : null,
    wa_message_id: result.ok && result.waId ? result.waId : null,
    status: result.ok ? "sent" : "failed",
    error: result.ok ? null : result.error.slice(0, 500),
    source: row.source,
    sent_by: row.by,
  });
  await touch(phone, row.kind, row.body, "out");
  return id;
}

/** After a team member writes: the lead's last contact (and first contact, for response time). */
async function markLeadContacted(phone: string, by: string | null) {
  if (!by) return;
  await db.run(
    "UPDATE clients SET last_contact_at = UTC_TIMESTAMP(3), first_contact_at = COALESCE(first_contact_at, UTC_TIMESTAMP(3)) WHERE phone = ? AND deleted_at IS NULL",
    [phone],
  );
}

async function guard(phone: string, needWindow: boolean, now: number): Promise<string | null> {
  if ((await optedOutPhones()).has(phone)) return "This number replied STOP (opted out). Opt them back in before messaging.";
  if (needWindow) {
    const conv = await db.one<{ last_inbound_at: string | null }>("SELECT last_inbound_at FROM wa_conversations WHERE phone = ?", [phone]);
    if (!windowOpen(conv?.last_inbound_at, now)) return "More than 24 hours since their last message: send a template to open the chat again.";
  }
  return null;
}

/** Free text (24-hour window only). `by` = staff member, null for auto-replies. */
export async function sendChatText(phone: string, text: string, by: string | null, source: ChatSource = "agent", replyTo?: string | null): Promise<ChatSend> {
  const body = text.trim().slice(0, 4096);
  if (!body) return { ok: false, error: "Type a message." };
  await ensureConversation(phone);
  const blocked = await guard(phone, true, Date.now());
  if (blocked) return { ok: false, error: blocked };
  const result = await postMessage(await whatsappConnection(), {
    to: phone,
    type: "text",
    text: { body, preview_url: /https?:\/\//.test(body) },
    ...(replyTo ? { context: { message_id: replyTo } } : {}),
  });
  const id = await logOut(phone, { kind: "text", body, meta: replyTo ? { replyTo } : null, source, by }, result);
  if (result.ok) await markLeadContacted(phone, by);
  return result.ok ? { ok: true, id } : { ok: false, error: result.error };
}

const MEDIA_KINDS = { image: ["image/jpeg", "image/png"], video: ["video/mp4", "video/3gpp"], audio: ["audio/aac", "audio/mp4", "audio/mpeg", "audio/amr", "audio/ogg"], document: [] as string[] } as const;
export const MAX_UPLOAD_BYTES = 9 * 1024 * 1024;

export function mediaKindFor(mime: string): "image" | "video" | "audio" | "document" {
  for (const k of ["image", "video", "audio"] as const) if ((MEDIA_KINDS[k] as readonly string[]).includes(mime)) return k;
  return "document";
}

/** A photo, video, voice note or document from the chat (24-hour window only). */
export async function sendChatFile(phone: string, file: File, caption: string, by: string): Promise<ChatSend> {
  if (!file.size) return { ok: false, error: "Choose a file." };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: "Files up to 9 MB." };
  await ensureConversation(phone);
  const blocked = await guard(phone, true, Date.now());
  if (blocked) return { ok: false, error: blocked };
  const conn = await whatsappConnection();
  const mime = file.type || "application/octet-stream";
  const kind = mediaKindFor(mime);
  const name = file.name.slice(0, 200) || "file";
  let mediaId = `dev-${uuid()}`;
  if (conn) {
    try {
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", mime);
      form.append("file", file, name);
      const res = await fetch(`https://graph.facebook.com/${await graphVersion()}/${conn.phoneNumberId}/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${conn.token}` },
        body: form,
        cache: "no-store",
        signal: AbortSignal.timeout(60_000),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.id) return { ok: false, error: json?.error?.message ?? `Upload failed (HTTP ${res.status})` };
      mediaId = json.id;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  } else if (process.env.NODE_ENV === "production") {
    return { ok: false, error: "WhatsApp is not connected (Settings → WhatsApp)." };
  }
  const text = caption.trim().slice(0, 1024);
  const part: Record<string, string> = { id: mediaId };
  if (text && kind !== "audio") part.caption = text;
  if (kind === "document") part.filename = name;
  const result = await postMessage(conn, { to: phone, type: kind, [kind]: part });
  const id = await logOut(phone, { kind, body: text || null, media: { id: mediaId, mime, name }, source: "agent", by }, result);
  if (result.ok) await markLeadContacted(phone, by);
  return result.ok ? { ok: true, id } : { ok: false, error: result.error };
}

/** An approved template (works outside the 24-hour window). `preview` is the filled-in text. */
export async function sendChatTemplate(
  phone: string,
  t: { name: string; lang: string; body: string[]; header?: string[]; media?: HeaderMedia | null },
  previewText: string,
  by: string | null,
  source: ChatSource = "template",
): Promise<ChatSend> {
  await ensureConversation(phone);
  const blocked = await guard(phone, false, Date.now());
  if (blocked) return { ok: false, error: blocked };
  const r = await sendTemplateMessage(phone, t);
  const result = r.ok ? { ok: true as const, waId: r.waMessageId } : { ok: false as const, error: friendlyError(r.error) };
  const id = await logOut(phone, { kind: "template", body: previewText, meta: { template: t.name, lang: t.lang }, source, by }, result);
  if (result.ok) {
    await markLeadContacted(phone, by);
    // Waiting on the customer now.
    await db.update("wa_conversations", { status: "pending" }, "phone = ? AND status = 'resolved'", [phone]);
  }
  return result.ok ? { ok: true, id } : { ok: false, error: result.error };
}

export async function addNote(phone: string, text: string, by: string) {
  await ensureConversation(phone);
  const id = uuid();
  await db.insert("wa_chat_messages", { id, phone, direction: "note", kind: "text", body: text.trim().slice(0, 4000), status: "sent", source: "agent", sent_by: by });
  return id;
}

export { optIn, optOut };

// ---------------------------------------------------------------------------
// Reading: who may see a chat, the list, and a thread
// ---------------------------------------------------------------------------

/**
 * SQL limiting chats to what this person may see (alias w = wa_conversations, c = clients).
 * Admins: everything. Agents: chats assigned to them, chats with their leads (linked, or not
 * linked yet but from their lead's number), and new chats nobody has picked up yet (nobody
 * assigned, and the number isn't any lead's) so they can take them. A not-yet-linked chat
 * from another agent's lead stays theirs: nobody else can read or take it.
 */
export function chatScope(staff: Staff): { sql: string; values: unknown[] } {
  if (staff.role === "admin") return { sql: "1 = 1", values: [] };
  const lead = clientScope(staff);
  // The subqueries name their table c too, so lead.sql (written for alias c) applies inside them.
  return {
    sql: `(w.assigned_to = ?
       OR (w.client_id IS NOT NULL AND ${lead.sql})
       OR (w.client_id IS NULL AND EXISTS (SELECT 1 FROM clients c WHERE c.phone = w.phone AND ${lead.sql}))
       OR (w.assigned_to IS NULL AND w.client_id IS NULL AND NOT EXISTS (SELECT 1 FROM clients c WHERE c.phone = w.phone AND c.deleted_at IS NULL)))`,
    values: [staff.userId, ...lead.values, ...lead.values],
  };
}

export async function canSeeChat(staff: Staff, phone: string) {
  if (staff.role === "admin") return true;
  const scope = chatScope(staff);
  const row = await db.one("SELECT w.phone FROM wa_conversations w LEFT JOIN clients c ON c.id = w.client_id WHERE w.phone = ? AND " + scope.sql, [phone, ...scope.values]);
  if (row) return true;
  // No chat yet: an agent may open (and start) one with their own lead.
  const lead = clientScope(staff);
  return Boolean(await db.one(`SELECT c.id FROM clients c WHERE c.phone = ? AND ${lead.sql}`, [phone, ...lead.values]));
}

export type ChatListRow = {
  phone: string;
  profile_name: string | null;
  client_id: string | null;
  client_name: string | null;
  client_status: string | null;
  status: ConvStatus | null;
  assigned_to: string | null;
  assignee: string | null;
  labels: string | null;
  starred: boolean;
  unread: number;
  last_message_at: string | null;
  last_inbound_at: string | null;
  last_preview: string | null;
  last_direction: ChatDirection | null;
};

export type ChatFilter = "all" | "unread" | "open" | "pending" | "resolved" | "mine" | "unassigned" | "starred" | "noreply";

export async function chatList(staff: Staff, f: { filter: ChatFilter; q: string; label: string; assignee: string }, limit = 150): Promise<ChatListRow[]> {
  const scope = chatScope(staff);
  const where: string[] = [scope.sql];
  const values: unknown[] = [...scope.values];
  if (f.filter === "noreply") return sentNoReply(staff, f.q, limit);
  if (f.filter === "unread") where.push("w.unread > 0");
  if (f.filter === "open" || f.filter === "pending" || f.filter === "resolved") {
    where.push("w.status = ?");
    values.push(f.filter);
  }
  if (f.filter === "mine") {
    where.push("w.assigned_to = ?");
    values.push(staff.userId);
  }
  if (f.filter === "unassigned") where.push("w.assigned_to IS NULL");
  if (f.filter === "starred") where.push("w.starred = 1");
  if (f.assignee) {
    where.push("w.assigned_to = ?");
    values.push(f.assignee);
  }
  if (f.label) {
    where.push("w.labels LIKE ?");
    values.push(`%${JSON.stringify(f.label).replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`);
  }
  if (f.q) {
    const digits = f.q.replace(/\D/g, "");
    const like = `%${f.q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
    where.push(`(c.name LIKE ? OR w.profile_name LIKE ? OR w.last_preview LIKE ?${digits.length >= 3 ? " OR w.phone LIKE ?" : ""})`);
    values.push(like, like, like, ...(digits.length >= 3 ? [`%${digits}%`] : []));
  }
  return db.all<ChatListRow>(
    `SELECT w.phone, w.profile_name, w.client_id, c.name AS client_name, c.status AS client_status, w.status, w.assigned_to,
            u.name AS assignee, w.labels, w.starred, w.unread, w.last_message_at, w.last_inbound_at, w.last_preview, w.last_direction
       FROM wa_conversations w
       LEFT JOIN clients c ON c.id = w.client_id
       LEFT JOIN users u ON u.id = w.assigned_to
      WHERE ${where.join(" AND ")}
      ORDER BY w.starred DESC, w.last_message_at DESC
      LIMIT ${limit}`,
    values,
  );
}

/** Numbers we've messaged (broadcasts, website notifications) that never wrote back. */
async function sentNoReply(staff: Staff, q: string, limit: number): Promise<ChatListRow[]> {
  const lead = clientScope(staff);
  const values: unknown[] = [];
  let filter = "";
  if (staff.role !== "admin") {
    filter = ` AND ${lead.sql}`;
    values.push(...lead.values);
  }
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
    filter += " AND (c.name LIKE ? OR s.phone LIKE ? OR br.name LIKE ?)";
    values.push(like, `%${q.replace(/\D/g, "") || q}%`, like);
  }
  const rows = await db.all<{ phone: string; at: string; client_id: string | null; client_name: string | null; client_status: string | null; br_name: string | null; label: string | null }>(
    `SELECT s.phone, s.at, c.id AS client_id, c.name AS client_name, c.status AS client_status, br.name AS br_name,
            (SELECT b.name FROM broadcast_recipients r2 JOIN broadcasts b ON b.id = r2.broadcast_id WHERE r2.phone = s.phone AND r2.sent_at IS NOT NULL ORDER BY r2.sent_at DESC LIMIT 1) AS label
       FROM (SELECT phone, MAX(at) AS at FROM (
               SELECT recipient_phone AS phone, created_at AS at FROM messages WHERE template_name NOT IN ('otp_login', 'staff_invite', 'enquiry_forward') AND status <> 'failed'
               UNION ALL SELECT phone, sent_at FROM broadcast_recipients WHERE sent_at IS NOT NULL AND status <> 'failed'
             ) x GROUP BY phone) s
       LEFT JOIN wa_conversations w ON w.phone = s.phone
       LEFT JOIN clients c ON c.phone = s.phone AND c.deleted_at IS NULL
       LEFT JOIN (SELECT phone, MAX(name) AS name FROM broadcast_recipients GROUP BY phone) br ON br.phone = s.phone
      WHERE (w.phone IS NULL OR w.last_inbound_at IS NULL)${filter}
      ORDER BY s.at DESC
      LIMIT ${limit}`,
    values,
  );
  return rows.map((r) => ({
    phone: r.phone,
    profile_name: r.br_name,
    client_id: r.client_id,
    client_name: r.client_name,
    client_status: r.client_status,
    status: null,
    assigned_to: null,
    assignee: null,
    labels: null,
    starred: false,
    unread: 0,
    last_message_at: r.at,
    last_inbound_at: null,
    last_preview: r.label ? `Broadcast: ${r.label}` : "Website notification",
    last_direction: "out",
  }));
}

export async function chatCounts(staff: Staff, now: number) {
  const scope = chatScope(staff);
  const row = await db.one<Record<string, number | null>>(
    `SELECT COUNT(*) AS total, SUM(w.unread > 0) AS unread, SUM(w.status = 'open') AS open, SUM(w.status = 'pending') AS pending,
            SUM(w.status = 'resolved') AS resolved, SUM(w.assigned_to = ?) AS mine, SUM(w.assigned_to IS NULL AND w.status <> 'resolved') AS unassigned,
            SUM(w.starred = 1) AS starred, SUM(w.last_inbound_at > ?) AS live
       FROM wa_conversations w LEFT JOIN clients c ON c.id = w.client_id WHERE ${scope.sql}`,
    [staff.userId, new Date(now - WINDOW_MS), ...scope.values],
  );
  const n = (k: string) => Number(row?.[k] ?? 0);
  return { total: n("total"), unread: n("unread"), open: n("open"), pending: n("pending"), resolved: n("resolved"), mine: n("mine"), unassigned: n("unassigned"), starred: n("starred"), live: n("live") };
}

/** Chats with unread messages, for the sidebar badge. */
export async function unreadChats(staff: Staff) {
  const scope = chatScope(staff);
  return db.count(`SELECT COUNT(*) FROM wa_conversations w LEFT JOIN clients c ON c.id = w.client_id WHERE w.unread > 0 AND ${scope.sql}`, scope.values);
}

// Template wording for the chat thread (it only stores the values). Meta's list is fetched
// at most every 10 minutes; the template library's wording is the fallback.
let bodies: { at: number; byName: Map<string, string> } | null = null;
async function templateBodies() {
  if (bodies && Date.now() - bodies.at < 10 * 60_000) return bodies.byName;
  const list = await metaTemplates().catch(() => null);
  const byName = new Map<string, string>();
  for (const t of list ?? []) if (!byName.has(t.name)) byName.set(t.name, [t.body, t.footer].filter(Boolean).join("\n\n"));
  // Meta unreachable: try again in a minute rather than 10.
  bodies = { at: list ? Date.now() : Date.now() - 9 * 60_000, byName };
  return byName;
}

/** The message as the customer saw it: {{1}}… filled in. Falls back to the values. */
function filled(body: string | undefined, params: string[]) {
  if (!body) return params.join(" · ") || null;
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (m, n: string) => params[Number(n) - 1] ?? m);
}

/** Everything with this number, oldest first: chat, website notifications and broadcasts. */
export async function thread(phone: string, limit = 400): Promise<ThreadItem[]> {
  const [chat, notes, casts] = await Promise.all([
    db.all<{ id: string; direction: ChatDirection; kind: string; body: string | null; media_id: string | null; media_mime: string | null; media_name: string | null; meta: string | null; status: string; error: string | null; source: ChatSource; by_name: string | null; created_at: string }>(
      `SELECT m.*, u.name AS by_name FROM wa_chat_messages m LEFT JOIN users u ON u.id = m.sent_by WHERE m.phone = ? ORDER BY m.created_at DESC LIMIT ${limit}`,
      [phone],
    ),
    db.all<{ id: string; template_name: string; payload: { params?: string[] }; status: string; error: string | null; created_at: string }>(
      "SELECT id, template_name, payload, status, error, created_at FROM messages WHERE recipient_phone = ? AND template_name <> 'otp_login' ORDER BY created_at DESC LIMIT 100",
      [phone],
    ),
    db.all<{ id: number; params: unknown; status: string; error: string | null; sent_at: string; b_name: string; template_name: string }>(
      `SELECT r.id, r.params, r.status, r.error, r.sent_at, b.name AS b_name, b.template_name
         FROM broadcast_recipients r JOIN broadcasts b ON b.id = r.broadcast_id
        WHERE r.phone = ? AND r.sent_at IS NOT NULL ORDER BY r.sent_at DESC LIMIT 100`,
      [phone],
    ),
  ]);
  const [byName, settings] = notes.length || casts.length ? await Promise.all([templateBodies(), templateSettings()]) : [new Map<string, string>(), null];
  // Website messages are logged by our key (enquiry_welcome); Meta's name may differ (Automations → WhatsApp notifications).
  const noteBody = (key: string) => {
    const metaName = settings?.[key as TemplateName]?.name ?? key;
    return byName.get(metaName) ?? byName.get(key) ?? (SUGGESTED_TEMPLATES[key] ? [SUGGESTED_TEMPLATES[key].body, SUGGESTED_TEMPLATES[key].footer].filter(Boolean).join("\n\n") : undefined);
  };
  const items: ThreadItem[] = [
    ...chat.map((m) => ({
      id: m.id,
      direction: m.direction,
      kind: m.kind,
      body: m.body,
      mediaId: m.media_id,
      mediaMime: m.media_mime,
      mediaName: m.media_name,
      meta: parseMeta(m.meta),
      status: m.status,
      error: m.error,
      source: m.source,
      by: m.by_name,
      at: m.created_at,
    })),
    ...notes.map((m) => ({
      id: `msg-${m.id}`,
      direction: "out" as const,
      kind: "template",
      body: filled(noteBody(m.template_name), (m.payload?.params ?? []).map(String)),
      mediaId: null,
      mediaMime: null,
      mediaName: null,
      meta: { template: m.template_name },
      status: m.status,
      error: m.error,
      source: "website" as const,
      by: null,
      at: m.created_at,
    })),
    ...casts.map((r) => {
      const params = Array.isArray(r.params) ? r.params : Array.isArray((r.params as { body?: unknown })?.body) ? ((r.params as { body: unknown[] }).body as unknown[]) : [];
      return {
        id: `bc-${r.id}`,
        direction: "out" as const,
        kind: "template",
        body: filled(byName.get(r.template_name), params.map(String)),
        mediaId: null,
        mediaMime: null,
        mediaName: null,
        meta: { template: r.template_name, broadcast: r.b_name },
        status: r.status,
        error: r.error,
        source: "broadcast" as const,
        by: null,
        at: r.sent_at,
      };
    }),
  ];
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

/** Meta media URL → bytes (Meta's links need the token and expire after a few minutes). */
export async function fetchMedia(mediaId: string): Promise<{ body: ArrayBuffer; mime: string } | null> {
  const conn = await whatsappConnection();
  if (!conn || !/^\d+$/.test(mediaId)) return null;
  try {
    const info = await fetch(`https://graph.facebook.com/${await graphVersion()}/${mediaId}`, {
      headers: { Authorization: `Bearer ${conn.token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await info.json().catch(() => ({}))) as { url?: string; mime_type?: string };
    if (!info.ok || !json.url) return null;
    const file = await fetch(json.url, { headers: { Authorization: `Bearer ${conn.token}` }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (!file.ok) return null;
    return { body: await file.arrayBuffer(), mime: json.mime_type || file.headers.get("content-type") || "application/octet-stream" };
  } catch {
    return null;
  }
}
