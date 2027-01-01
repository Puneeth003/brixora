import "server-only";
import { createHmac } from "node:crypto";
import { db } from "./db";
import { hmac, safeEqual, tryDecrypt } from "./crypto";
import { createOrMergeLead } from "./crm";
import { fieldsFor } from "./lead-fields";
import { leadMessage, mapFbLead, type FbFieldData } from "./fb-lead-ads-map";
import { categoryOf } from "./routing";
import type { PropertyCategory } from "./routing-types";
import type { ClientType, LeadIntegration, LeadIntegrationEvent, LeadIntegrationOutcome, ListingType } from "./types";

// Facebook / Instagram Lead Ads (integration type fb_lead_ads). One lead_integrations row
// per Facebook page: page_id is the page, config_enc holds the encrypted page access token,
// app secret and verify token. Meta calls /api/leads/facebook:
//   GET  hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  (Verify and save)
//   POST {object:"page", entry:[{id, changes:[{field:"leadgen", value:{leadgen_id, page_id, form_id…}}]}]}
//        signed with X-Hub-Signature-256 = sha256 HMAC of the raw body, keyed by the app secret.
// The POST only carries ids, so each lead's answers are fetched from the Graph API with the
// page token, mapped (fb-lead-ads-map.ts) and handed to createOrMergeLead.
//
// Idempotency: before a lead is processed its leadgen_id is claimed by inserting a
// lead_integration_events row; the unique key (integration_id, external_id) makes Meta's
// retries and parallel deliveries skip it. A failed lead keeps its row as outcome "error"
// and can be claimed again (by Meta's retry or the Retry button in Settings).

export const FB_TYPE = "fb_lead_ads";
export const DEFAULT_GRAPH_VERSION = "v24.0";
export const FB_WEBHOOK_PATH = "/api/leads/facebook";
/** Recent deliveries kept per integration. */
const KEEP_EVENTS = 200;
/** A claim older than this is treated as abandoned (the process died mid-way). */
const STALE_CLAIM_MINUTES = 10;
const PROCESSING = "processing";

export type FbConfig = {
  pageAccessToken: string;
  appSecret: string;
  verifyToken: string;
  graphVersion?: string;
  /** Set when the page was connected through a Facebook account (Connect a Facebook account). */
  accountId?: string;
  accountName?: string;
};

export function readFbConfig(row: Pick<LeadIntegration, "config_enc">): FbConfig | null {
  if (!row.config_enc) return null;
  const plain = tryDecrypt(row.config_enc);
  if (!plain) return null;
  try {
    const c = JSON.parse(plain) as Partial<FbConfig>;
    return {
      pageAccessToken: String(c.pageAccessToken ?? ""),
      appSecret: String(c.appSecret ?? ""),
      verifyToken: String(c.verifyToken ?? ""),
      graphVersion: c.graphVersion ? String(c.graphVersion) : undefined,
      accountId: c.accountId ? String(c.accountId) : undefined,
      accountName: c.accountName ? String(c.accountName) : undefined,
    };
  } catch {
    return null;
  }
}

/** What's missing before the page can receive leads (empty = ready). Never returns secrets. */
export function fbSetupGaps(row: Pick<LeadIntegration, "config_enc" | "page_id">): string[] {
  const cfg = readFbConfig(row);
  const gaps: string[] = [];
  if (!row.page_id) gaps.push("Facebook page ID");
  if (!cfg) return row.config_enc ? [...gaps, "Saved keys can't be read (the server's AUTH_SECRET changed). Paste them again."] : [...gaps, "Page access token", "App secret"];
  if (!cfg.pageAccessToken) gaps.push("Page access token");
  if (!cfg.appSecret) gaps.push("App secret");
  if (!cfg.verifyToken) gaps.push("Verify token");
  return gaps;
}

export function graphVersionOf(cfg: FbConfig) {
  return cfg.graphVersion && /^v\d{1,2}\.\d$/.test(cfg.graphVersion) ? cfg.graphVersion : DEFAULT_GRAPH_VERSION;
}

/** X-Hub-Signature-256 check against the raw request body. */
export function validMetaSignature(rawBody: string, header: string | null, appSecret: string) {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return safeEqual(expected, header.slice("sha256=".length).trim().toLowerCase());
}

// ---------------------------------------------------------------------------
// Graph API
// ---------------------------------------------------------------------------

export class GraphError extends Error {
  constructor(
    message: string,
    /** Worth retrying later (network, timeout, Meta-side or rate-limit errors). */
    readonly transient: boolean,
    readonly code?: number,
  ) {
    super(message);
  }
}

type GraphErrorBody = { error?: { message?: string; code?: number; error_subcode?: number; type?: string } };

function friendlyGraphError(status: number, body: GraphErrorBody): GraphError {
  const e = body.error ?? {};
  const code = e.code;
  // 1, 2: temporary; 4, 17, 32, 613: rate limits.
  const transient = status >= 500 || [1, 2, 4, 17, 32, 341, 613].includes(code ?? -1);
  let msg: string;
  if (code === 190) msg = "The page access token has expired or was revoked. Paste a new one in Settings.";
  else if (code === 10 || code === 200 || code === 283) msg = "The page access token lacks permission. It needs leads_retrieval, pages_manage_metadata and pages_show_list.";
  else if (code === 100 && /does not exist|Unsupported get request/i.test(e.message ?? "")) msg = "Facebook couldn't find it. Check the page ID and that the token belongs to this page.";
  else msg = `Facebook said: ${(e.message ?? `HTTP ${status}`).slice(0, 180)}`;
  return new GraphError(msg, transient, code);
}

async function graph<T>(cfg: FbConfig, path: string, params: Record<string, string> = {}, method: "GET" | "POST" = "GET"): Promise<T> {
  const url = new URL(`https://graph.facebook.com/${graphVersionOf(cfg)}/${path}`);
  const body = new URLSearchParams({ ...params, access_token: cfg.pageAccessToken });
  // appsecret_proof ties the call to the app, so a leaked token alone is less useful.
  if (cfg.appSecret) body.set("appsecret_proof", createHmac("sha256", cfg.appSecret).update(cfg.pageAccessToken).digest("hex"));
  let res: Response;
  try {
    if (method === "GET") {
      url.search = body.toString();
      res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    } else {
      res = await fetch(url, { method: "POST", body, signal: AbortSignal.timeout(8000), cache: "no-store" });
    }
  } catch (err) {
    const timeout = (err as Error)?.name === "TimeoutError";
    throw new GraphError(timeout ? "Facebook didn't answer in time." : "Couldn't reach Facebook.", true);
  }
  const json = (await res.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!res.ok || json.error) throw friendlyGraphError(res.status, json);
  return json;
}

export type FbLead = {
  id: string;
  created_time?: string;
  field_data?: FbFieldData;
  ad_id?: string;
  ad_name?: string;
  adset_name?: string;
  campaign_name?: string;
  form_id?: string;
  platform?: string;
  is_organic?: boolean;
};

export async function fetchFbLead(cfg: FbConfig, leadgenId: string): Promise<FbLead> {
  if (!cfg.pageAccessToken) throw new GraphError("No page access token saved.", false);
  const basic = "id,created_time,field_data,ad_id,form_id,platform,is_organic";
  try {
    // Campaign / ad names (for lead routing) need ads permissions on some setups: fall back without them.
    return await graph<FbLead>(cfg, encodeURIComponent(leadgenId), { fields: `${basic},ad_name,adset_name,campaign_name` });
  } catch (err) {
    if (err instanceof GraphError && err.transient) throw err;
    return graph<FbLead>(cfg, encodeURIComponent(leadgenId), { fields: basic });
  }
}

type FormProfile = { category: PropertyCategory | null; listing_type: ListingType | null; client_type: ClientType | null };

/** Records the form (Automations → Lead routing → Facebook forms) and returns the category set for it. */
async function formProfile(integrationId: number, formId: string | undefined, formName: string | null): Promise<FormProfile | null> {
  if (!formId) return null;
  try {
    await db.run(
      `INSERT INTO lead_form_profiles (integration_id, form_id, form_name, leads_count, last_seen_at) VALUES (?, ?, ?, 1, UTC_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE form_name = COALESCE(VALUES(form_name), form_name), leads_count = leads_count + 1, last_seen_at = VALUES(last_seen_at)`,
      [integrationId, formId.slice(0, 64), formName],
    );
    return await db.one<FormProfile>("SELECT category, listing_type, client_type FROM lead_form_profiles WHERE integration_id = ? AND form_id = ?", [integrationId, formId.slice(0, 64)]);
  } catch (err) {
    console.error("[fb-lead-ads] form profile failed", err);
    return null;
  }
}

/** The lead form's name, or null (best effort; never throws). */
async function fetchFormName(cfg: FbConfig, formId: string | undefined) {
  if (!formId) return null;
  try {
    const f = await graph<{ name?: string }>(cfg, encodeURIComponent(formId), { fields: "name" });
    return f.name ? f.name.slice(0, 120) : null;
  } catch {
    return null;
  }
}

export type FbPageCheck = { ok: true; pageName: string; subscribed: boolean } | { ok: false; error: string };

/** Settings → Test connection: the page's name and whether it sends leadgen events to the app. */
export async function checkFbPage(row: LeadIntegration): Promise<FbPageCheck> {
  const cfg = readFbConfig(row);
  if (!cfg?.pageAccessToken || !row.page_id) return { ok: false, error: "Save the page ID and page access token first." };
  try {
    const page = await graph<{ id?: string; name?: string }>(cfg, encodeURIComponent(row.page_id), { fields: "id,name" });
    if (page.id && page.id !== row.page_id) return { ok: false, error: "That token belongs to a different page." };
    const apps = await graph<{ data?: { subscribed_fields?: string[] }[] }>(cfg, `${encodeURIComponent(row.page_id)}/subscribed_apps`).catch(() => ({ data: [] }));
    const subscribed = (apps.data ?? []).some((a) => a.subscribed_fields?.includes("leadgen"));
    return { ok: true, pageName: page.name ?? row.page_id, subscribed };
  } catch (err) {
    return { ok: false, error: err instanceof GraphError ? err.message : "Couldn't check the page." };
  }
}

/** Subscribes the app to the page's leadgen events (same as Meta's "Subscribe" button). */
export async function subscribeFbPage(row: LeadIntegration): Promise<{ ok: true } | { ok: false; error: string }> {
  const cfg = readFbConfig(row);
  if (!cfg?.pageAccessToken || !row.page_id) return { ok: false, error: "Save the page ID and page access token first." };
  try {
    const r = await graph<{ success?: boolean }>(cfg, `${encodeURIComponent(row.page_id)}/subscribed_apps`, { subscribed_fields: "leadgen" }, "POST");
    return r.success === false ? { ok: false, error: "Facebook didn't confirm the subscription." } : { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof GraphError ? err.message : "Couldn't subscribe the page." };
  }
}

// ---------------------------------------------------------------------------
// Facebook accounts: connect every page an account manages in one go
// ---------------------------------------------------------------------------
// An admin pastes an account token (a person's user token from Graph API Explorer, or a
// system user token from Business Settings). Its /me/accounts list gives each page it
// manages with that page's own access token; each ticked page becomes an ordinary
// fb_lead_ads row, so the webhook and everything else work unchanged. A user token is first
// swapped for a long-lived one when the app ID is known: page tokens made from it don't expire.

export type FbAccountPage = { id: string; name: string; accessToken: string; tasks: string[] };
export type FbAccount = { id: string; name: string; token: string; longLived: boolean; pages: FbAccountPage[] };

const MAX_ACCOUNT_PAGES = 500;

/** Swaps a short-lived user token for a 60-day one. Returns null when Meta refuses (e.g. a system user token). */
async function longLivedUserToken(token: string, appId: string, appSecret: string, version: string): Promise<string | null> {
  const url = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
  url.search = new URLSearchParams({ grant_type: "fb_exchange_token", client_id: appId, client_secret: appSecret, fb_exchange_token: token }).toString();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as { access_token?: string };
    return res.ok && json.access_token ? json.access_token : null;
  } catch {
    return null;
  }
}

/** The account behind a token and every page it manages (with each page's token). */
export async function loadFbAccount(input: { token: string; appSecret: string; appId?: string }): Promise<{ ok: true; account: FbAccount } | { ok: false; error: string }> {
  const version = DEFAULT_GRAPH_VERSION;
  let token = input.token;
  let longLived = false;
  if (input.appId) {
    const swapped = await longLivedUserToken(token, input.appId, input.appSecret, version);
    if (swapped) {
      token = swapped;
      longLived = true;
    }
  }
  const cfg: FbConfig = { pageAccessToken: token, appSecret: input.appSecret, verifyToken: "" };
  try {
    const me = await graph<{ id?: string; name?: string }>(cfg, "me", { fields: "id,name" });
    const pages: FbAccountPage[] = [];
    let after: string | undefined;
    for (let i = 0; i < 10 && pages.length < MAX_ACCOUNT_PAGES; i++) {
      const res = await graph<{ data?: { id?: string; name?: string; access_token?: string; tasks?: string[] }[]; paging?: { cursors?: { after?: string }; next?: string } }>(
        cfg,
        "me/accounts",
        { fields: "id,name,access_token,tasks", limit: "100", ...(after ? { after } : {}) },
      );
      for (const p of res.data ?? []) {
        if (p.id && /^\d{1,40}$/.test(p.id) && p.access_token) pages.push({ id: p.id, name: (p.name ?? p.id).slice(0, 120), accessToken: p.access_token, tasks: p.tasks ?? [] });
      }
      after = res.paging?.next ? res.paging.cursors?.after : undefined;
      if (!after) break;
    }
    return { ok: true, account: { id: String(me.id ?? ""), name: (me.name ?? "Facebook account").slice(0, 120), token, longLived, pages } };
  } catch (err) {
    const msg = err instanceof GraphError ? err.message.replace("page access token", "access token") : "Couldn't reach Facebook.";
    return { ok: false, error: msg };
  }
}

// ---------------------------------------------------------------------------
// Event log
// ---------------------------------------------------------------------------

export function ipHash(ip: string | null) {
  if (!ip) return null;
  try {
    return hmac("fb-lead-ip", ip);
  } catch {
    return null;
  }
}

export async function logFbEvent(e: { integrationId: number; outcome: LeadIntegrationOutcome; externalId?: string | null; clientId?: string | null; summary?: string | null; error?: string | null; ip?: string | null }) {
  try {
    await db.insert("lead_integration_events", {
      integration_id: e.integrationId,
      outcome: e.outcome,
      external_id: e.externalId ?? null,
      client_id: e.clientId ?? null,
      summary: e.summary?.slice(0, 500) ?? null,
      error: e.error?.slice(0, 255) ?? null,
      ip_hash: ipHash(e.ip ?? null),
    });
    await pruneFbEvents(e.integrationId);
  } catch (err) {
    console.error("[fb-lead-ads] event log failed", err);
  }
}

/** Keeps the newest KEEP_EVENTS rows of an integration. */
export async function pruneFbEvents(integrationId: number) {
  await db
    .run(
      `DELETE FROM lead_integration_events
        WHERE integration_id = ?
          AND id < (SELECT id FROM (SELECT id FROM lead_integration_events WHERE integration_id = ? ORDER BY id DESC LIMIT 1 OFFSET ${KEEP_EVENTS - 1}) keep_from)`,
      [integrationId, integrationId],
    )
    .catch((err) => console.error("[fb-lead-ads] prune failed", err));
}

export async function noteFbError(integrationId: number, error: string) {
  await db.update("lead_integrations", { last_error: error.slice(0, 255), last_error_at: new Date() }, "id = ?", [integrationId]).catch(() => {});
}

/**
 * Claims a leadgen id for processing. Returns the event id, or null when it was already
 * handled (or is being handled right now by another delivery).
 */
async function claimLead(integrationId: number, leadgenId: string, ip: string | null): Promise<number | null> {
  try {
    const res = await db.insert("lead_integration_events", {
      integration_id: integrationId,
      outcome: "error",
      external_id: leadgenId,
      error: PROCESSING,
      summary: `Lead ${leadgenId}`,
      ip_hash: ipHash(ip),
    });
    return res.insertId;
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_DUP_ENTRY") throw err;
  }
  // Seen before: only a failed (or abandoned) attempt may be claimed again.
  const ev = await db.one<{ id: number }>("SELECT id FROM lead_integration_events WHERE integration_id = ? AND external_id = ?", [integrationId, leadgenId]);
  if (!ev) return null;
  return (await reclaimEvent(ev.id)) ? ev.id : null;
}

/** Conditional: only an "error" row that isn't being processed (or whose claim went stale). */
async function reclaimEvent(eventId: number) {
  const res = await db.run(
    `UPDATE lead_integration_events SET error = ?, received_at = NOW(3)
      WHERE id = ? AND outcome = 'error' AND external_id IS NOT NULL
        AND (error IS NULL OR error <> ? OR received_at < NOW(3) - INTERVAL ${STALE_CLAIM_MINUTES} MINUTE)`,
    [PROCESSING, eventId, PROCESSING],
  );
  return res.affectedRows > 0;
}

async function finishEvent(eventId: number, e: { outcome: LeadIntegrationOutcome; clientId?: string | null; summary?: string | null; error?: string | null }) {
  await db.update(
    "lead_integration_events",
    { outcome: e.outcome, client_id: e.clientId ?? null, summary: e.summary?.slice(0, 500) ?? null, error: e.error?.slice(0, 255) ?? null },
    "id = ?",
    [eventId],
  );
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------

export type FbLeadResult = { status: "created" | "merged" | "duplicate" | "rejected" | "error"; transient?: boolean; error?: string; clientId?: string };

function maskPhone(p: string) {
  const d = p.replace(/\D/g, "");
  return d.length >= 6 ? `…${d.slice(-4)}` : "";
}

/** Fetches, maps and records one lead whose event row is already claimed. */
async function runClaimed(row: LeadIntegration, cfg: FbConfig, eventId: number, leadgenId: string, hint: { formId?: string; adId?: string }): Promise<FbLeadResult> {
  let lead: FbLead;
  try {
    lead = await fetchFbLead(cfg, leadgenId);
  } catch (err) {
    const g = err instanceof GraphError ? err : new GraphError("Couldn't fetch the lead from Facebook.", true);
    await finishEvent(eventId, { outcome: "error", summary: `Lead ${leadgenId}`, error: g.message });
    await noteFbError(row.id, g.message);
    return { status: "error", transient: g.transient, error: g.message };
  }

  const platform = lead.platform === "ig" ? "Instagram" : "Facebook";
  const formId = lead.form_id ?? hint.formId;
  const formName = await fetchFormName(cfg, formId);
  const fields = await fieldsFor(row.desk).catch(() => []);
  const profile = await formProfile(row.id, formId, formName);
  const mapped = mapFbLead(lead.field_data ?? [], { type: row.client_type, desk: row.desk, fields, formType: profile?.client_type, formListing: profile?.listing_type });
  // What they answered decides the category; otherwise the form's setting.
  const propertyCategory = categoryOf(null, mapped.propertyTypes, null) ?? profile?.category ?? null;
  const sourceMeta: Record<string, string> = Object.fromEntries(
    Object.entries({
      form_id: formId,
      form_name: formName ?? undefined,
      campaign: lead.campaign_name,
      adset: lead.adset_name,
      ad: lead.ad_name,
      platform: lead.platform === "ig" ? "instagram" : "facebook",
    }).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""),
  );
  const head = [
    `${platform} lead ad`,
    formName ? `form "${formName}"` : formId ? `form ${formId}` : null,
    lead.is_organic ? "organic" : null,
    `page "${row.name}"`,
  ]
    .filter(Boolean)
    .join(" · ");
  const message = leadMessage(head, mapped.answers);
  const who = [mapped.name || "No name", maskPhone(mapped.phone), formName ? `Form: ${formName}` : null, platform].filter(Boolean).join(" · ");

  if (!mapped.phone) {
    const error = "The form has no phone number answer.";
    await finishEvent(eventId, { outcome: "rejected", summary: who, error });
    return { status: "rejected", error };
  }

  const result = await createOrMergeLead({
    name: mapped.name || "Facebook lead",
    phone: mapped.phone,
    email: mapped.email,
    type: mapped.type,
    desk: row.desk,
    stage: row.default_stage,
    source: lead.platform === "ig" ? "instagram_ads" : row.default_source || "facebook_ads",
    integrationId: row.id,
    propertyCategory,
    sourceMeta,
    listingType: mapped.listingType,
    propertyTypes: mapped.propertyTypes,
    localities: mapped.localities,
    bedrooms: mapped.bedrooms,
    budgetMin: mapped.budgetMin,
    budgetMax: mapped.budgetMax,
    notes: mapped.answers.length ? message : null,
    customFields: mapped.customFields,
    message,
    activityType: "integration",
  });

  if (!result.ok) {
    const error =
      result.error === "invalid_phone"
        ? "The phone number isn't an Indian mobile number, so the lead wasn't added."
        : result.error === "invalid_name"
          ? "The form has no name."
          : "Couldn't save the lead. It will be retried.";
    const transient = result.error === "failed";
    await finishEvent(eventId, { outcome: transient ? "error" : "rejected", summary: who, error });
    if (transient) await noteFbError(row.id, error);
    return { status: transient ? "error" : "rejected", transient, error };
  }

  const outcome = result.created ? "created" : "merged";
  const extra = result.restored ? " · back from Trash" : result.reopened ? " · reopened" : "";
  await finishEvent(eventId, { outcome, clientId: result.clientId, summary: `${who}${extra}` });
  await db.run("UPDATE lead_integrations SET received_count = received_count + 1, last_received_at = NOW(3) WHERE id = ?", [row.id]).catch(() => {});
  return { status: outcome, clientId: result.clientId };
}

/** One leadgen event from the webhook. Never throws. */
export async function processLeadgen(row: LeadIntegration, cfg: FbConfig, value: { leadgen_id?: unknown; form_id?: unknown; ad_id?: unknown }, ip: string | null): Promise<FbLeadResult> {
  const leadgenId = String(value.leadgen_id ?? "").trim();
  if (!/^\d{1,40}$/.test(leadgenId)) return { status: "rejected", error: "No leadgen id." };
  let eventId: number | null;
  try {
    eventId = await claimLead(row.id, leadgenId, ip);
  } catch (err) {
    console.error("[fb-lead-ads] claim failed", err);
    return { status: "error", transient: true, error: "Database error." };
  }
  if (eventId == null) return { status: "duplicate" };
  try {
    return await runClaimed(row, cfg, eventId, leadgenId, { formId: value.form_id ? String(value.form_id) : undefined, adId: value.ad_id ? String(value.ad_id) : undefined });
  } catch (err) {
    console.error("[fb-lead-ads] lead failed", err);
    await finishEvent(eventId, { outcome: "error", summary: `Lead ${leadgenId}`, error: "Unexpected error. It will be retried." }).catch(() => {});
    return { status: "error", transient: true, error: "Unexpected error." };
  }
}

/** Settings → Retry on a failed lead. The caller has checked the admin. */
export async function retryFbEvent(eventId: number): Promise<{ ok: true; result: FbLeadResult } | { ok: false; error: string }> {
  const ev = await db.one<LeadIntegrationEvent>("SELECT * FROM lead_integration_events WHERE id = ?", [eventId]);
  if (!ev || ev.outcome !== "error" || !ev.external_id) return { ok: false, error: "That lead was already handled." };
  const row = await db.one<LeadIntegration>("SELECT * FROM lead_integrations WHERE id = ? AND type = ?", [ev.integration_id, FB_TYPE]);
  if (!row) return { ok: false, error: "That page was removed." };
  const cfg = readFbConfig(row);
  if (!cfg?.pageAccessToken) return { ok: false, error: "Save the page access token first." };
  if (!(await reclaimEvent(ev.id))) return { ok: false, error: "That lead is being processed right now, or was already handled." };
  try {
    return { ok: true, result: await runClaimed(row, cfg, ev.id, ev.external_id, {}) };
  } catch (err) {
    console.error("[fb-lead-ads] retry failed", err);
    await finishEvent(ev.id, { outcome: "error", summary: ev.summary, error: "Unexpected error." }).catch(() => {});
    return { ok: false, error: "Unexpected error. Try again." };
  }
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export async function fbIntegrations(opts: { activeOnly?: boolean } = {}) {
  return db.all<LeadIntegration>(`SELECT * FROM lead_integrations WHERE type = ? ${opts.activeOnly ? "AND is_active = 1" : ""} ORDER BY created_at, id`, [FB_TYPE]);
}

export async function fbIntegrationsForPages(pageIds: string[]) {
  if (!pageIds.length) return [];
  return db.all<LeadIntegration>("SELECT * FROM lead_integrations WHERE type = ? AND is_active = 1 AND page_id IN (?)", [FB_TYPE, pageIds]);
}

export type FbEventRow = Pick<LeadIntegrationEvent, "id" | "integration_id" | "received_at" | "outcome" | "external_id" | "client_id" | "summary" | "error"> & { client_name: string | null };

export async function recentFbEvents(limit = 50) {
  return db.all<FbEventRow>(
    `SELECT e.id, e.integration_id, e.received_at, e.outcome, e.external_id, e.client_id, e.summary, e.error, c.name AS client_name
       FROM lead_integration_events e
       JOIN lead_integrations i ON i.id = e.integration_id AND i.type = ?
       LEFT JOIN clients c ON c.id = e.client_id
      ORDER BY e.received_at DESC, e.id DESC
      LIMIT ${Math.max(1, Math.min(200, Math.floor(limit)))}`,
    [FB_TYPE],
  );
}

export const PROCESSING_MARK = PROCESSING;
