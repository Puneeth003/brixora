import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { db } from "./db";
import { hmac, randomToken, safeEqual, tryDecrypt } from "./crypto";
import { createOrMergeLead } from "./crm";
import { allSources } from "./lead-sources";
import { allFieldDefs, parseFieldValue } from "./lead-fields";
import { site } from "./site";
import { deliverySummary, leadTimelineText, looseKey, mapPayloadToLead, type LeadPreview, type MappedLead } from "./lead-integrations-map";
import type { CustomFieldValue, LeadIntegration, LeadIntegrationEvent, LeadIntegrationOutcome, ListingType } from "./types";

// Inbound lead integrations (webhooks for property portals, website forms and Zapier):
// tokens and signing secrets, the delivery pipeline used by /api/leads/inbound/[token],
// the per-integration rate limit and the recent-deliveries log.
//
// The token in the URL is the credential: anyone holding it can post leads, so it is
// shown only on the integration's own settings page and can be rotated. A signing secret
// (HMAC-SHA256 of the raw body, header X-Signature: sha256=<hex>) can be required on top.

export * from "./lead-integrations-map";

/** Largest request body accepted (a lead is a few hundred bytes). */
export const MAX_BODY_BYTES = 64 * 1024;
/** Deliveries per integration per minute (all outcomes); more get 429. */
export const RATE_LIMIT_PER_MINUTE = 60;
/** Deliveries kept in the log per integration. */
export const KEEP_EVENTS = 200;
/** Source used when the integration has none set. */
export const FALLBACK_SOURCE = "website_form";

/** Headers checked for the signature, first found wins. */
export const SIGNATURE_HEADERS = ["x-signature", "x-brixora-signature", "x-webhook-signature", "x-hub-signature-256"] as const;

/** URL-safe, 46 chars: "wh_" + 43 random base64url chars (256 bits). */
export const newWebhookToken = () => `wh_${randomToken()}`;
export const isWellFormedToken = (t: string) => /^[A-Za-z0-9_-]{20,64}$/.test(t);
/** Shown once when generated; stored encrypt()ed. */
export const newSigningSecret = () => `whsec_${randomBytes(24).toString("hex")}`;

export function webhookUrl(token: string) {
  return `${site.url}/api/leads/inbound/${token}`;
}

/** Signature of `body` with `secret`, as the sender should send it. */
export function signBody(secret: string, body: string) {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

/** Checks "sha256=<hex>" (or bare hex) against the HMAC of the raw body. */
export function verifySignature(secret: string, body: string, header: string | null) {
  if (!header) return false;
  const given = header.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  return safeEqual(createHmac("sha256", secret).update(body).digest("hex"), given);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Columns safe for the settings list (no token, no encrypted values). */
export type WebhookSummary = Pick<
  LeadIntegration,
  "id" | "name" | "desk" | "client_type" | "default_stage" | "default_source" | "require_signature" | "is_active" | "received_count" | "last_received_at" | "last_error" | "last_error_at" | "created_at"
> & { has_secret: boolean };

const SUMMARY_COLUMNS =
  "id, name, desk, client_type, default_stage, default_source, require_signature, is_active, received_count, last_received_at, last_error, last_error_at, created_at, (signing_secret_enc IS NOT NULL) AS has_secret";

export async function listWebhooks(): Promise<WebhookSummary[]> {
  const rows = await db.all<WebhookSummary>(`SELECT ${SUMMARY_COLUMNS} FROM lead_integrations WHERE type = 'webhook' ORDER BY is_active DESC, name, id`);
  return rows.map(fixBools);
}

/** One webhook for its settings page, with the token (shown there on purpose). */
export async function getWebhook(id: number): Promise<(WebhookSummary & { token: string }) | null> {
  if (!Number.isInteger(id) || id < 1) return null;
  const row = await db.one<WebhookSummary & { token: string }>(`SELECT ${SUMMARY_COLUMNS}, token FROM lead_integrations WHERE id = ? AND type = 'webhook'`, [id]);
  return row ? fixBools(row) : null;
}

function fixBools<T extends { require_signature: unknown; is_active: unknown; has_secret: unknown }>(r: T): T {
  return { ...r, require_signature: Boolean(Number(r.require_signature)), is_active: Boolean(Number(r.is_active)), has_secret: Boolean(Number(r.has_secret)) };
}

export type DeliveryRow = Pick<LeadIntegrationEvent, "id" | "received_at" | "outcome" | "summary" | "error" | "client_id"> & { client_name: string | null; client_deleted: boolean };

export async function recentDeliveries(integrationId: number, limit = 50): Promise<DeliveryRow[]> {
  const rows = await db.all<DeliveryRow>(
    `SELECT e.id, e.received_at, e.outcome, e.summary, e.error, e.client_id, c.name AS client_name, (c.deleted_at IS NOT NULL) AS client_deleted
       FROM lead_integration_events e LEFT JOIN clients c ON c.id = e.client_id
      WHERE e.integration_id = ? ORDER BY e.id DESC LIMIT ?`,
    [integrationId, limit],
  );
  return rows.map((r) => ({ ...r, client_deleted: Boolean(Number(r.client_deleted)) }));
}

/** Deliveries per outcome over the last 7 days, for the integration page. */
export async function deliveryStats(integrationId: number) {
  const rows = await db.all<{ outcome: LeadIntegrationOutcome; n: number }>(
    "SELECT outcome, COUNT(*) AS n FROM lead_integration_events WHERE integration_id = ? AND received_at > NOW(3) - INTERVAL 7 DAY GROUP BY outcome",
    [integrationId],
  );
  return Object.fromEntries(rows.map((r) => [r.outcome, Number(r.n)])) as Partial<Record<LeadIntegrationOutcome, number>>;
}

// ---------------------------------------------------------------------------
// Event log, rate limit
// ---------------------------------------------------------------------------

export async function recordEvent(e: {
  integrationId: number;
  outcome: LeadIntegrationOutcome;
  summary?: string | null;
  error?: string | null;
  clientId?: string | null;
  externalId?: string | null;
  ip?: string | null;
}) {
  const row = {
    integration_id: e.integrationId,
    outcome: e.outcome,
    summary: e.summary?.slice(0, 500) || null,
    error: e.error?.slice(0, 255) || null,
    client_id: e.clientId ?? null,
    external_id: e.externalId?.slice(0, 80) || null,
    ip_hash: e.ip ? hmac("lead-webhook-ip", e.ip) : null,
  };
  try {
    await db.insert("lead_integration_events", row);
  } catch (err) {
    // The same external id arrived twice at once: keep the entry, without the id.
    if ((err as { code?: string }).code === "ER_DUP_ENTRY" && row.external_id) {
      await db.insert("lead_integration_events", { ...row, external_id: null }).catch(() => {});
    } else {
      console.error("[lead-integrations] event log failed", err);
    }
  }
  if (Math.random() < 0.1) await pruneEvents(e.integrationId);
}

/** Keeps the newest KEEP_EVENTS deliveries of an integration. */
export async function pruneEvents(integrationId: number) {
  await db
    .run(
      `DELETE FROM lead_integration_events WHERE integration_id = ? AND id <= (
         SELECT id FROM (SELECT id FROM lead_integration_events WHERE integration_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?) t)`,
      [integrationId, integrationId, KEEP_EVENTS],
    )
    .catch((err) => console.error("[lead-integrations] prune failed", err));
}

export async function overRateLimit(integrationId: number) {
  const n = await db.count("SELECT COUNT(*) FROM lead_integration_events WHERE integration_id = ? AND received_at > NOW(3) - INTERVAL 1 MINUTE", [integrationId]);
  return n >= RATE_LIMIT_PER_MINUTE;
}

async function noteSuccess(id: number) {
  await db.run("UPDATE lead_integrations SET received_count = received_count + 1, last_received_at = NOW(3), last_error = NULL, last_error_at = NULL WHERE id = ?", [id]).catch(() => {});
}

async function noteError(id: number, message: string) {
  await db.run("UPDATE lead_integrations SET last_error = ?, last_error_at = NOW(3) WHERE id = ?", [message.slice(0, 255), id]).catch(() => {});
}

// ---------------------------------------------------------------------------
// Delivery pipeline
// ---------------------------------------------------------------------------

export type DeliveryResult = {
  status: number;
  body: { ok: boolean; status?: "received" | "duplicate" | "test"; error?: string; preview?: LeadPreview };
};


type Integ = Pick<LeadIntegration, "id" | "name" | "desk" | "client_type" | "default_stage" | "default_source">;

/** The payload's own "source" if it names a lead source (key or label); else the integration's. */
async function resolveSource(m: MappedLead, integ: Integ) {
  const sources = await allSources();
  if (m.sourceHint) {
    const hint = looseKey(m.sourceHint);
    const hit = sources.find((s) => s.isActive && (looseKey(s.key) === hint || looseKey(s.label) === hint));
    if (hit) return hit.key;
  }
  return integ.default_source || FALLBACK_SOURCE;
}

async function findListing(ref: string | null) {
  if (!ref) return null;
  return db.one<{ id: string; reference_no: string; listing_type: ListingType }>("SELECT id, reference_no, listing_type FROM properties WHERE reference_no = ? LIMIT 1", [ref.toUpperCase()]);
}

/** Payload keys matching an active custom field (by key or label) on the integration's desk. */
async function customFieldValues(m: MappedLead, integ: Integ) {
  const out: Record<string, CustomFieldValue> = {};
  const defs = (await allFieldDefs()).filter((f) => f.is_active && (f.desk === null || f.desk === integ.desk));
  for (const f of defs) {
    const raw = m.fields[looseKey(f.field_key)] ?? m.fields[looseKey(f.label)];
    if (raw === undefined) continue;
    const parsed = parseFieldValue({ ...f, is_required: false }, raw);
    if (parsed.ok && parsed.value !== null) out[f.field_key] = parsed.value;
  }
  return out;
}

async function preview(m: MappedLead, integ: Integ, source: string, listing: Awaited<ReturnType<typeof findListing>>): Promise<LeadPreview> {
  return {
    name: m.name,
    phone: m.phone,
    email: m.email,
    source,
    type: integ.client_type ?? m.clientType,
    listingType: m.listingType ?? listing?.listing_type ?? null,
    propertyTypes: m.propertyTypes,
    bedrooms: m.bedrooms,
    budgetMin: m.budgetMin,
    budgetMax: m.budgetMax,
    localities: m.localities,
    listing: listing?.reference_no ?? (m.listingRef ? `${m.listingRef} (not found)` : null),
    externalId: m.externalId,
    timeline: leadTimelineText(m, integ.name),
  };
}

/**
 * Maps a payload and creates (or merges into) the lead. Auth, rate limit and signature
 * are checked by the caller. `test`: map and log only, no lead. Never throws; error
 * messages in the result are safe to send back to the sender.
 */
export async function deliverLead(integ: Integ, payload: unknown, opts: { test?: boolean; ip?: string | null } = {}): Promise<DeliveryResult> {
  try {
    const m = mapPayloadToLead(payload);
    const summary = deliverySummary(m);
    const [source, listing] = await Promise.all([resolveSource(m, integ), findListing(m.listingRef)]);

    if (opts.test) {
      await recordEvent({ integrationId: integ.id, outcome: "test", summary, ip: opts.ip, error: m.phone ? null : "No valid Indian mobile number" });
      return { status: 200, body: { ok: true, status: "test", preview: await preview(m, integ, source, listing) } };
    }

    if (!m.phone) {
      const error = m.rawPhone ? "The phone number isn't a valid Indian mobile number." : "No phone number: send it as phone or mobile.";
      await recordEvent({ integrationId: integ.id, outcome: "rejected", summary, error, ip: opts.ip });
      await noteError(integ.id, `Rejected: ${error}`);
      return { status: 422, body: { ok: false, error } };
    }

    if (m.externalId) {
      const seen = await db.one<{ client_id: string | null }>("SELECT client_id FROM lead_integration_events WHERE integration_id = ? AND external_id = ?", [integ.id, m.externalId]);
      if (seen) {
        await recordEvent({ integrationId: integ.id, outcome: "duplicate", summary, clientId: seen.client_id, ip: opts.ip });
        return { status: 200, body: { ok: true, status: "duplicate" } };
      }
    }

    const listingType = m.listingType ?? listing?.listing_type ?? null;
    const result = await createOrMergeLead({
      name: m.name || (m.email ? m.email.split("@")[0] : `Lead from ${integ.name}`),
      phone: m.phone,
      email: m.email,
      type: integ.client_type ?? m.clientType ?? null,
      desk: integ.desk,
      stage: integ.default_stage,
      source,
      integrationId: integ.id,
      listingType,
      propertyTypes: m.propertyTypes,
      localities: m.localities,
      bedrooms: m.bedrooms,
      budgetMin: m.budgetMin,
      budgetMax: m.budgetMax,
      propertyId: listing?.id ?? null,
      customFields: await customFieldValues(m, integ),
      message: leadTimelineText(m, integ.name),
      activityType: "enquiry",
    });

    if (!result.ok) {
      const error = result.error === "invalid_name" ? "The lead has no name." : result.error === "invalid_phone" ? "The phone number isn't a valid Indian mobile number." : "Could not save the lead. Please try again.";
      const outcome = result.error === "failed" ? "error" : "rejected";
      await recordEvent({ integrationId: integ.id, outcome, summary, error, ip: opts.ip });
      await noteError(integ.id, outcome === "error" ? "A lead could not be saved (server error)." : `Rejected: ${error}`);
      return { status: outcome === "error" ? 500 : 422, body: { ok: false, error } };
    }

    await recordEvent({ integrationId: integ.id, outcome: result.created ? "created" : "merged", summary, clientId: result.clientId, externalId: m.externalId, ip: opts.ip });
    await noteSuccess(integ.id);
    return { status: 200, body: { ok: true, status: "received" } };
  } catch (err) {
    console.error("[lead-integrations] delivery failed", err);
    await recordEvent({ integrationId: integ.id, outcome: "error", error: "Server error", ip: opts.ip }).catch(() => {});
    await noteError(integ.id, "A lead could not be saved (server error).");
    return { status: 500, body: { ok: false, error: "Could not save the lead. Please try again." } };
  }
}

/** Decrypted signing secret, or null (none set, or AUTH_SECRET changed). */
export function signingSecretOf(row: Pick<LeadIntegration, "signing_secret_enc">) {
  return row.signing_secret_enc ? tryDecrypt(row.signing_secret_enc) : null;
}

/** A realistic sample (for the test button and the sample curl). */
export const SAMPLE_PAYLOAD = {
  name: "Test Lead",
  phone: "+91 90000 00000",
  email: "test.lead@example.com",
  message: "Looking for a 2 BHK apartment near Kadri, ready to move.",
  budget: "60-75 lakh",
  locality: "Kadri",
  property_type: "Apartment",
  purpose: "Buy",
  lead_id: "sample-001",
};
