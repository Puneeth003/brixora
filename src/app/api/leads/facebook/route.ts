import { connection } from "next/server";
import { safeEqual } from "@/lib/crypto";
import {
  fbIntegrations,
  fbIntegrationsForPages,
  logFbEvent,
  noteFbError,
  processLeadgen,
  readFbConfig,
  validMetaSignature,
  type FbConfig,
} from "@/lib/fb-lead-ads";
import type { LeadIntegration } from "@/lib/types";

// Facebook / Instagram Lead Ads webhook (public; Meta calls it).
// Meta app → Webhooks → Page → Callback URL https://<site>/api/leads/facebook, verify token
// from Settings → Facebook & Instagram ads, then subscribe to the "leadgen" field.
//   GET:  verification handshake, answered when the verify token matches an active page.
//   POST: leadgen events, checked against the page's app secret (X-Hub-Signature-256).
// A lead that fails for a temporary reason (Facebook or the database unreachable) makes the
// response 500, so Meta retries; leads already saved are skipped on the retry.

const MAX_BODY = 1024 * 1024;
const MAX_LEADS_PER_DELIVERY = 50;

type LeadgenValue = { leadgen_id?: unknown; page_id?: unknown; form_id?: unknown; ad_id?: unknown };
type Payload = { object?: string; entry?: { id?: unknown; changes?: { field?: string; value?: LeadgenValue }[] }[] };

function clientIp(request: Request) {
  const h = request.headers;
  return h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null;
}

const text = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  if (mode !== "subscribe" || !token || !challenge || challenge.length > 200) return text("Forbidden", 403);
  try {
    const rows = await fbIntegrations({ activeOnly: true });
    const match = rows.find((r) => {
      const cfg = readFbConfig(r);
      return Boolean(cfg?.verifyToken) && safeEqual(cfg!.verifyToken, token);
    });
    if (!match) return text("Forbidden", 403);
    await logFbEvent({ integrationId: match.id, outcome: "test", summary: "Meta verified the callback URL.", ip: clientIp(request) });
    return text(challenge);
  } catch (err) {
    console.error("[fb-lead-ads] verify failed", err);
    return text("Forbidden", 403);
  }
}

export async function POST(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY) return text("Too large", 413);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return text("Too large", 413);
  const signature = request.headers.get("x-hub-signature-256");
  const ip = clientIp(request);

  let payload: Payload;
  try {
    payload = JSON.parse(raw) as Payload;
  } catch {
    return text("Invalid JSON", 400);
  }
  // Only page leadgen events; acknowledge anything else so Meta stops sending it.
  if (payload?.object !== "page" || !Array.isArray(payload.entry)) return text("OK");

  const items: { pageId: string; value: LeadgenValue }[] = [];
  for (const entry of payload.entry) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field !== "leadgen" || !change.value) continue;
      const pageId = String(change.value.page_id ?? entry.id ?? "");
      if (/^\d{1,40}$/.test(pageId)) items.push({ pageId, value: change.value });
    }
  }
  if (!items.length) return text("OK");

  let rows: LeadIntegration[];
  try {
    rows = await fbIntegrationsForPages([...new Set(items.map((i) => i.pageId))]);
  } catch (err) {
    console.error("[fb-lead-ads] load failed", err);
    return text("Temporarily unavailable", 503);
  }
  // A page nobody connected (or one switched off): acknowledge so Meta doesn't keep retrying.
  if (!rows.length) return text("OK");

  // The signature must match the app secret saved for the page the lead belongs to.
  const verified = new Map<string, { row: LeadIntegration; cfg: FbConfig }>();
  const rejected: LeadIntegration[] = [];
  for (const row of rows) {
    const cfg = readFbConfig(row);
    if (cfg && row.page_id && validMetaSignature(raw, signature, cfg.appSecret)) verified.set(row.page_id, { row, cfg });
    else rejected.push(row);
  }
  for (const row of rejected) {
    const reason = readFbConfig(row)?.appSecret ? "The signature didn't match the saved app secret." : "No app secret saved, so the delivery couldn't be checked.";
    // At most one refusal a minute per page, so junk requests can't push real leads out of the log.
    if (row.last_error_at && Date.now() - new Date(row.last_error_at).getTime() < 60_000 && row.last_error === reason) continue;
    await logFbEvent({ integrationId: row.id, outcome: "rejected", summary: "Delivery from Meta refused.", error: reason, ip });
    await noteFbError(row.id, reason);
  }
  if (!verified.size) return text("Invalid signature", 401);

  let retry = false;
  for (const item of items.slice(0, MAX_LEADS_PER_DELIVERY)) {
    const hit = verified.get(item.pageId);
    if (!hit) continue;
    const result = await processLeadgen(hit.row, hit.cfg, item.value, ip);
    if (result.status === "error" && result.transient) retry = true;
  }
  return retry ? text("Retry later", 500) : text("OK");
}
