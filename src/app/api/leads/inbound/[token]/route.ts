import { connection } from "next/server";
import { db } from "@/lib/db";
import {
  MAX_BODY_BYTES,
  SIGNATURE_HEADERS,
  deliverLead,
  isWellFormedToken,
  overRateLimit,
  recordEvent,
  signingSecretOf,
  verifySignature,
} from "@/lib/lead-integrations";
import type { LeadIntegration } from "@/lib/types";

// Inbound lead webhook for property portals (99acres, MagicBricks, Housing.com, NoBroker),
// website forms and Zapier. Settings → Lead sources & integrations creates the URL.
//
//   POST /api/leads/inbound/<token>          JSON, form-encoded or multipart body
//   POST /api/leads/inbound/<token>?test=1   map and log only, no lead is created
//   GET  /api/leads/inbound/<token>          "is this URL live?" (no details)
//
// Optional signature: X-Signature: sha256=<hex HMAC-SHA256 of the raw body with the
// signing secret>; required when the integration says so. Errors never include internals.

type Integ = Pick<LeadIntegration, "id" | "name" | "desk" | "client_type" | "default_stage" | "default_source" | "is_active" | "require_signature" | "signing_secret_enc">;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": `Content-Type, ${SIGNATURE_HEADERS.join(", ")}`,
  "Access-Control-Max-Age": "86400",
};

function reply(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store", ...headers } });
}

async function findIntegration(token: string) {
  if (!isWellFormedToken(token)) return null;
  return db.one<Integ>(
    "SELECT id, name, desk, client_type, default_stage, default_source, is_active, require_signature, signing_secret_enc FROM lead_integrations WHERE token = ? AND type = 'webhook'",
    [token],
  );
}

function clientIp(request: Request) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null;
}

/** The raw body as text, or null when it is larger than MAX_BODY_BYTES. */
async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function fromEntries(entries: Iterable<[string, FormDataEntryValue]>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    if (typeof v !== "string") continue; // files are ignored
    out[k] = k in out ? `${out[k]}, ${v}` : v;
  }
  return out;
}

/** JSON, form-encoded or multipart; anything else is tried as JSON, then as a query string. */
async function parsePayload(raw: string, contentType: string): Promise<Record<string, unknown> | null> {
  const ct = contentType.toLowerCase();
  const asJson = () => {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) return v.find((x) => x && typeof x === "object" && !Array.isArray(x)) ?? null;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  };
  try {
    if (!raw.trim()) return {};
    if (ct.includes("application/json") || ct.includes("+json")) return asJson();
    if (ct.includes("application/x-www-form-urlencoded")) return fromEntries(new URLSearchParams(raw));
    if (ct.includes("multipart/form-data")) return fromEntries(await new Response(raw, { headers: { "content-type": contentType } }).formData());
    try {
      return asJson();
    } catch {
      return raw.includes("=") ? fromEntries(new URLSearchParams(raw)) : null;
    }
  } catch {
    return null;
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function GET(_request: Request, ctx: RouteContext<"/api/leads/inbound/[token]">) {
  await connection();
  try {
    const integ = await findIntegration((await ctx.params).token);
    if (!integ) return reply(404, { ok: false, error: "Unknown webhook URL." });
    return reply(200, { ok: true, active: Boolean(Number(integ.is_active)), message: integ.is_active ? "Ready. POST a lead as JSON or form fields to this URL." : "This webhook is paused." });
  } catch (err) {
    console.error("[inbound] GET failed", err);
    return reply(503, { ok: false, error: "Temporarily unavailable. Please try again." });
  }
}

export async function POST(request: Request, ctx: RouteContext<"/api/leads/inbound/[token]">) {
  await connection();
  try {
    const integ = await findIntegration((await ctx.params).token);
    if (!integ) return reply(404, { ok: false, error: "Unknown webhook URL." });
    const ip = clientIp(request);

    if (await overRateLimit(integ.id)) return reply(429, { ok: false, error: "Too many requests. Try again in a minute." }, { "Retry-After": "60" });

    if (!Number(integ.is_active)) {
      await recordEvent({ integrationId: integ.id, outcome: "rejected", error: "Webhook is paused", ip });
      return reply(410, { ok: false, error: "This webhook is paused." });
    }

    const raw = await readBody(request);
    if (raw === null) {
      await recordEvent({ integrationId: integ.id, outcome: "rejected", error: `Body larger than ${MAX_BODY_BYTES / 1024} KB`, ip });
      return reply(413, { ok: false, error: "The request is too large." });
    }

    // Signature: required when set so; checked whenever one is sent and a secret exists.
    const sigHeader = SIGNATURE_HEADERS.map((h) => request.headers.get(h)).find(Boolean) ?? null;
    const secret = signingSecretOf(integ);
    if (Number(integ.require_signature) || (sigHeader && secret)) {
      if (!secret || !verifySignature(secret, raw, sigHeader)) {
        await recordEvent({ integrationId: integ.id, outcome: "rejected", error: sigHeader ? "Signature did not match" : "Signature missing", ip });
        return reply(401, { ok: false, error: sigHeader ? "Invalid signature." : "Signature required." });
      }
    }

    const body = await parsePayload(raw, request.headers.get("content-type") ?? "");
    const url = new URL(request.url);
    const query = Object.fromEntries([...url.searchParams].filter(([k]) => k !== "test"));
    if (body === null) {
      await recordEvent({ integrationId: integ.id, outcome: "rejected", error: "Body could not be read (send JSON or form fields)", ip });
      return reply(400, { ok: false, error: "Send the lead as JSON or form fields." });
    }
    const payload = { ...query, ...body };
    if (!Object.keys(payload).length) {
      await recordEvent({ integrationId: integ.id, outcome: "rejected", error: "Empty body", ip });
      return reply(400, { ok: false, error: "The request has no lead details." });
    }

    const test = url.searchParams.get("test") === "1" || payload.test === true || payload.test === "true" || payload.test === "1";
    const result = await deliverLead(integ, payload, { test, ip });
    return reply(result.status, result.body);
  } catch (err) {
    console.error("[inbound] POST failed", err);
    return reply(500, { ok: false, error: "Could not save the lead. Please try again." });
  }
}
