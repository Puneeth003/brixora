import { createHmac } from "node:crypto";
import { db } from "@/lib/db";
import { safeEqual } from "@/lib/crypto";
import { readBodyLimited } from "@/lib/read-body";
import { env } from "@/lib/env";
import { optIn, optOut, recordBroadcastReply, recordBroadcastStatus } from "@/lib/broadcast";
import { brokeragePhone, normalizePhone, notify } from "@/lib/whatsapp";
import { displayPhone } from "@/lib/format";
import { site } from "@/lib/site";
import { recordChatStatus, recordInbound, type InboundWa } from "@/lib/wa-inbox";
import { nowMs } from "@/lib/time";
import { onButtonReply } from "@/lib/lead-matches";
import { after, connection } from "next/server";

// Meta WhatsApp webhook: delivery status updates (website messages and broadcasts),
// replies to broadcasts, inbound STOP / START replies, and lead reply buttons (lib/lead-matches).
// Every customer message is also saved for Admin → WhatsApp → Live chat (lib/wa-inbox).
// Configure in Meta App → WhatsApp → Configuration:
//   Callback URL  https://<your domain>/api/whatsapp/webhook
//   Verify token  WHATSAPP_VERIFY_TOKEN
// POSTs are verified with the app secret signature (WHATSAPP_APP_SECRET).

const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };
const STOP_WORDS = ["STOP", "UNSUBSCRIBE", "STOP PROMOTIONS"];
const START_WORDS = ["START", "SUBSCRIBE"];

type StatusEvent = { id: string; status: string; errors?: { code?: number; title?: string; message?: string }[] };
type InboundMessage = InboundWa;
type WaContact = { wa_id?: string; profile?: { name?: string } };

async function validSignature(body: string, header: string | null) {
  const secret = await env("WHATSAPP_APP_SECRET");
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  return safeEqual(expected, header.slice("sha256=".length));
}

export async function GET(request: Request) {
  // Always per request: never prerendered at build time (cacheComponents). Without this the
  // build could stop here when an earlier await finished after the prerender window.
  await connection();
  const url = new URL(request.url);
  const token = await env("WHATSAPP_VERIFY_TOKEN");
  const ok =
    Boolean(token) &&
    url.searchParams.get("hub.mode") === "subscribe" &&
    safeEqual(url.searchParams.get("hub.verify_token") ?? "", token ?? "");
  return ok ? new Response(url.searchParams.get("hub.challenge") ?? "") : new Response("Forbidden", { status: 403 });
}

/** Meta's event batches are a few KB; anything far larger is not from Meta. */
const MAX_BODY_BYTES = 512 * 1024;
/** Rejected posts update "last rejected" at most this often, so junk traffic can't hammer the DB. */
const REJECT_NOTE_EVERY_MS = 60_000;
let lastRejectNote = 0;

export async function POST(request: Request) {
  const body = await readBodyLimited(request, MAX_BODY_BYTES);
  if (body === null) return Response.json({ error: "Too large" }, { status: 413 });
  if (!(await validSignature(body, request.headers.get("x-hub-signature-256")))) {
    // Remembered for Settings → WhatsApp → Check connection: Meta reached us, but the
    // signature didn't match (wrong or missing WHATSAPP_APP_SECRET). Unsigned posts can come
    // from anyone, so this write is throttled (once a minute per server process).
    const now = Date.now();
    if (now - lastRejectNote >= REJECT_NOTE_EVERY_MS) {
      lastRejectNote = now;
      const reason = (await env("WHATSAPP_APP_SECRET")) ? "signature" : "no_secret";
      await db
        .run("INSERT INTO app_config (name, value) VALUES ('webhook_last_rejected', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [`${now}:${reason}`])
        .catch(() => {});
    }
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  let payload: { entry?: { changes?: { value?: { statuses?: StatusEvent[]; messages?: InboundMessage[]; contacts?: WaContact[] } }[] }[] };
  try {
    payload = JSON.parse(body);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // For Settings → WhatsApp → Check connection ("last event from Meta").
  await db
    .run("INSERT INTO app_config (name, value) VALUES ('webhook_last_at', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [String(Date.now())])
    .catch(() => {});

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};

      for (const s of value.statuses ?? []) {
        const error = s.errors?.[0]?.message ?? s.errors?.[0]?.title ?? null;
        if (await recordBroadcastStatus(s.id, s.status, error, s.errors?.[0]?.code)) continue;
        if (await recordChatStatus(s.id, s.status, error)) continue;
        const msg = await db.one<{ id: string; status: string }>("SELECT id, status FROM messages WHERE wa_message_id = ? LIMIT 1", [s.id]);
        if (!msg) continue;
        if (s.status === "failed") {
          if ((RANK[msg.status] ?? 0) < RANK.delivered) {
            await db.update("messages", { status: "failed", error: error ?? "failed" }, "id = ?", [msg.id]);
          }
        } else if (s.status in RANK && RANK[s.status] > (RANK[msg.status] ?? -1)) {
          await db.update("messages", { status: s.status, error: null }, "id = ?", [msg.id]);
        }
      }

      for (const m of value.messages ?? []) {
        const text = (m.text?.body ?? m.button?.text ?? "").trim().toUpperCase();
        const phone = normalizePhone(m.from);
        const firstReply = await recordBroadcastReply(phone);
        // Live chat: the message itself, the lead link and any auto-reply.
        const profile = value.contacts?.find((c) => normalizePhone(c.wa_id ?? "") === phone)?.profile?.name ?? null;
        // First reply to a broadcast: alert the team WhatsApp number (BROKERAGE_ENQUIRY_WHATSAPP),
        // with what they wrote and a link to the chat. Template staff_broadcast_reply.
        if (firstReply) {
          const said = (m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "").trim() || `(${m.type ?? "message"})`;
          const alert = async () => {
            const team = await brokeragePhone();
            if (!team || team === phone) return;
            await notify(team, "staff_broadcast_reply", [
              firstReply.broadcast.slice(0, 60),
              (firstReply.name || profile || "A customer").slice(0, 60),
              displayPhone(phone),
              said.replace(/\s+/g, " ").slice(0, 500),
              `${site.url.replace(/\/$/, "")}/admin/chats?c=${phone}`,
            ]);
          };
          try {
            after(alert);
          } catch {
            void alert().catch(() => {});
          }
        }
        await recordInbound(m, profile, nowMs());
        if (STOP_WORDS.includes(text)) {
          await db.update("users", { wa_opt_out: true }, "phone = ?", [phone]);
          await optOut(phone, "reply");
        } else if (START_WORDS.includes(text)) {
          await db.update("users", { wa_opt_out: false }, "phone = ?", [phone]);
          await optIn(phone);
        }
        // Template quick replies ("Book a visit", "Show more options", "Not interested"…).
        if (m.type === "button" && m.button?.text) await onButtonReply(phone, m.button.text);
      }
    }
  }

  // Always 200 so Meta does not retry events we have already processed.
  return Response.json({ ok: true });
}
