"use server";

import { copyToBin } from "@/lib/bin";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminFor } from "@/lib/auth";
import { logActivity, SETTINGS_ENTITY_ID } from "@/lib/activity";
import { db, transaction } from "@/lib/db";
import { encrypt, authSecretConfigured } from "@/lib/crypto";
import { isDesk, type Desk } from "@/lib/desks";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { allSources, sourceKeyFrom, SYSTEM_SOURCE_KEYS } from "@/lib/lead-sources";
import { stagesFor, ENTRY_STAGE } from "@/lib/lead-stages";
import { SAMPLE_PAYLOAD, deliverLead, newSigningSecret, newWebhookToken, type LeadPreview } from "@/lib/lead-integrations";
import type { ActionState, ClientType, LeadIntegration } from "@/lib/types";

// Settings → Lead sources & integrations. Admins only; every action re-checks.

const SOURCES_PATH = "/admin/settings/lead-sources";
const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const webhookPath = (id: number) => `${SOURCES_PATH}/webhooks/${id}`;

function audit(actorId: string, action: string, diff: Record<string, unknown>) {
  return logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action, actorType: "admin", actorId, diff });
}

/** Lead pages show source labels; refresh them after a change. */
function revalidateSources() {
  revalidatePath(SOURCES_PATH, "layout");
  revalidatePath("/admin/clients");
  revalidatePath("/admin/enquiries");
}

// ---------------------------------------------------------------------------
// Lead sources
// ---------------------------------------------------------------------------

const LABEL_MAX = 80;

function checkLabel(label: string): string | null {
  if (label.length < 2) return "Give the source a name (at least 2 characters).";
  if (label.length > LABEL_MAX) return `Keep the name under ${LABEL_MAX} characters.`;
  return null;
}

export async function addLeadSource(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const label = str(fd, "label").replace(/\s+/g, " ");
  const bad = checkLabel(label);
  if (bad) return { ok: false, error: bad };
  const sources = await allSources();
  if (sources.some((s) => s.label.toLowerCase() === label.toLowerCase())) return { ok: false, error: `There is already a source called “${label}”.` };
  const key = sourceKeyFrom(label, sources.map((s) => s.key));
  try {
    await db.run("INSERT INTO lead_sources (source_key, label, position, is_active, is_system) SELECT ?, ?, COALESCE(MAX(position), -1) + 1, 1, 0 FROM lead_sources", [key, label]);
  } catch (err) {
    if ((err as { code?: string }).code === "ER_DUP_ENTRY") return { ok: false, error: "That source was just added. Refresh the page." };
    throw err;
  }
  await audit(admin.userId, "lead_source_added", { source: key, label });
  revalidateSources();
  return { ok: true, message: `Added “${label}”.` };
}

export async function renameLeadSource(id: number, rawLabel: string): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const label = String(rawLabel ?? "").trim().replace(/\s+/g, " ");
  const bad = checkLabel(label);
  if (bad) return { ok: false, error: bad };
  const row = await db.one<{ source_key: string; label: string }>("SELECT source_key, label FROM lead_sources WHERE id = ?", [id]);
  if (!row) return { ok: false, error: "That source no longer exists." };
  if (row.label === label) return { ok: true, message: "No change." };
  const clash = await db.count("SELECT COUNT(*) FROM lead_sources WHERE LOWER(label) = LOWER(?) AND id <> ?", [label, id]);
  if (clash) return { ok: false, error: `There is already a source called “${label}”.` };
  // The key never changes, so leads, rules and integrations keep pointing at it.
  await db.update("lead_sources", { label }, "id = ?", [id]);
  await audit(admin.userId, "lead_source_renamed", { source: row.source_key, label: { from: row.label, to: label } });
  revalidateSources();
  return { ok: true, message: "Renamed." };
}

export async function setLeadSourceActive(id: number, active: boolean): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const row = await db.one<{ source_key: string; label: string }>("SELECT source_key, label FROM lead_sources WHERE id = ?", [id]);
  if (!row) return { ok: false, error: "That source no longer exists." };
  if (!active && row.source_key === "other") return { ok: false, error: "“Other” is the fallback source and stays on." };
  const changed = await db.update("lead_sources", { is_active: active ? 1 : 0 }, "id = ? AND is_active = ?", [id, active ? 0 : 1]);
  if (!changed) return { ok: true, message: active ? "Already on." : "Already off." };
  await audit(admin.userId, active ? "lead_source_enabled" : "lead_source_disabled", { source: row.source_key });
  revalidateSources();
  return { ok: true, message: active ? `“${row.label}” is back in the source list.` : `“${row.label}” is hidden from new leads. Existing leads keep it.` };
}

export async function moveLeadSource(id: number, direction: "up" | "down"): Promise<ActionState> {
  await requireAdminFor("lead_setup");
  await transaction(async (tx) => {
    const rows = await tx.all<{ id: number }>("SELECT id FROM lead_sources ORDER BY position, id FOR UPDATE");
    const i = rows.findIndex((r) => r.id === id);
    const j = direction === "up" ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    for (const [pos, r] of rows.entries()) await tx.run("UPDATE lead_sources SET position = ? WHERE id = ? AND position <> ?", [pos, r.id, pos]);
  });
  revalidateSources();
  return { ok: true, message: "Order saved." };
}

/** Where a source is still used (deleting is refused while it is). */
async function sourceUsage(key: string) {
  const [leads, integrations, rules] = await Promise.all([
    db.count("SELECT COUNT(*) FROM clients WHERE source = ?", [key]),
    db.count("SELECT COUNT(*) FROM lead_integrations WHERE default_source = ?", [key]),
    db.count("SELECT COUNT(*) FROM assignment_rules WHERE match_type = 'source' AND match_value = ?", [key]).catch(() => 0),
  ]);
  return { leads, integrations, rules };
}

export async function deleteLeadSource(id: number): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const row = await db.one<{ source_key: string; label: string; is_system: number }>("SELECT source_key, label, is_system FROM lead_sources WHERE id = ?", [id]);
  if (!row) return { ok: true, message: "Already removed." };
  if (Number(row.is_system) || (SYSTEM_SOURCE_KEYS as readonly string[]).includes(row.source_key)) {
    return { ok: false, error: `“${row.label}” is used by Brixora itself and can't be deleted. Turn it off instead.` };
  }
  const used = await sourceUsage(row.source_key);
  const where = [
    used.leads && `${used.leads} lead${used.leads === 1 ? "" : "s"}`,
    used.integrations && `${used.integrations} webhook${used.integrations === 1 ? "" : "s"}`,
    used.rules && `${used.rules} assignment rule${used.rules === 1 ? "" : "s"}`,
  ].filter(Boolean);
  if (where.length) return { ok: false, error: `“${row.label}” is used by ${where.join(", ")}. Turn it off instead, so it stays on those leads.` };
  await copyToBin({
    kind: "lead_source",
    entityId: String(id),
    label: row.label,
    detail: row.source_key,
    actorId: admin.userId,
    tables: [{ table: "lead_sources", where: "id = ? AND is_system = 0", values: [id] }],
  });
  await audit(admin.userId, "lead_source_binned", { source: row.source_key, label: row.label });
  revalidateSources();
  return { ok: true, message: `“${row.label}” moved to the bin.` };
}

// ---------------------------------------------------------------------------
// Webhook integrations
// ---------------------------------------------------------------------------

type WebhookFields = Pick<LeadIntegration, "name" | "desk" | "client_type" | "default_stage" | "default_source" | "require_signature">;

async function readWebhookForm(fd: FormData, currentSource?: string | null): Promise<{ ok: true; v: WebhookFields } | { ok: false; error: string }> {
  const name = str(fd, "name").replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) return { ok: false, error: "Give the webhook a name (2–120 characters), e.g. “99acres” or “Website contact form”." };
  const deskRaw = str(fd, "desk");
  const desk: Desk | null = isDesk(deskRaw) ? deskRaw : null;
  if (deskRaw && !desk) return { ok: false, error: "Choose a desk from the list." };
  const typeRaw = str(fd, "client_type");
  const clientType = CLIENT_TYPES.some((t) => t.value === typeRaw) ? (typeRaw as ClientType) : null;
  if (typeRaw && !clientType) return { ok: false, error: "Choose a lead type from the list." };
  let stage = str(fd, "default_stage") || ENTRY_STAGE;
  if (desk) {
    const stages = await stagesFor(desk);
    const s = stages.find((x) => x.key === stage);
    if (!s) return { ok: false, error: "That stage isn't on the chosen desk. Pick another." };
    if (s.kind !== "open") return { ok: false, error: "New leads can't start as won or lost. Pick an open stage." };
  } else {
    stage = ENTRY_STAGE; // without a fixed desk, leads start at New on whichever desk they land on
  }
  const sourceRaw = str(fd, "default_source");
  const sources = await allSources();
  if (!sources.some((s) => s.key === sourceRaw && (s.isActive || s.key === currentSource))) return { ok: false, error: "Choose the source these leads should be marked with." };
  return {
    ok: true,
    v: { name, desk, client_type: clientType, default_stage: stage, default_source: sourceRaw, require_signature: fd.get("require_signature") === "1" },
  };
}

export async function createWebhook(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const parsed = await readWebhookForm(fd);
  if (!parsed.ok) return parsed;
  const v = parsed.v;
  if (v.require_signature) return { ok: false, error: "Create the webhook first, then generate a signing secret before requiring signatures." };
  const res = await db.insert("lead_integrations", {
    type: "webhook",
    name: v.name,
    desk: v.desk,
    client_type: v.client_type,
    default_stage: v.default_stage,
    default_source: v.default_source,
    token: newWebhookToken(),
    require_signature: 0,
    is_active: 1,
    created_by: admin.userId,
  });
  const id = Number(res.insertId);
  await audit(admin.userId, "lead_webhook_created", { integration: id, name: v.name });
  revalidatePath(SOURCES_PATH, "layout");
  redirect(`${webhookPath(id)}?created=1`);
}

async function loadWebhook(id: number) {
  if (!Number.isInteger(id) || id < 1) return null;
  return db.one<Pick<LeadIntegration, "id" | "name" | "desk" | "client_type" | "default_stage" | "default_source" | "is_active" | "require_signature" | "signing_secret_enc" | "updated_at">>(
    "SELECT id, name, desk, client_type, default_stage, default_source, is_active, require_signature, signing_secret_enc, updated_at FROM lead_integrations WHERE id = ? AND type = 'webhook'",
    [id],
  );
}

export async function updateWebhook(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const id = Number(fd.get("id"));
  const row = await loadWebhook(id);
  if (!row) return { ok: false, error: "That webhook no longer exists." };
  const parsed = await readWebhookForm(fd, row.default_source);
  if (!parsed.ok) return parsed;
  const v = parsed.v;
  if (v.require_signature && !row.signing_secret_enc) return { ok: false, error: "Generate a signing secret first, then require signatures." };
  await db.update(
    "lead_integrations",
    { name: v.name, desk: v.desk, client_type: v.client_type, default_stage: v.default_stage, default_source: v.default_source, require_signature: v.require_signature ? 1 : 0 },
    "id = ?",
    [id],
  );
  const before = { name: row.name, desk: row.desk, client_type: row.client_type, default_stage: row.default_stage, default_source: row.default_source, require_signature: Boolean(Number(row.require_signature)) };
  const diff = Object.fromEntries(
    Object.entries(v)
      .filter(([k, val]) => before[k as keyof typeof before] !== val)
      .map(([k, val]) => [k, { from: before[k as keyof typeof before], to: val }]),
  );
  if (Object.keys(diff).length) await audit(admin.userId, "lead_webhook_updated", { integration: id, ...diff });
  revalidatePath(SOURCES_PATH, "layout");
  return { ok: true, message: "Saved." };
}

export async function setWebhookActive(id: number, active: boolean): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const changed = await db.update("lead_integrations", { is_active: active ? 1 : 0 }, "id = ? AND type = 'webhook' AND is_active = ?", [id, active ? 0 : 1]);
  if (!changed) {
    const exists = await loadWebhook(id);
    return exists ? { ok: true, message: active ? "Already on." : "Already paused." } : { ok: false, error: "That webhook no longer exists." };
  }
  await audit(admin.userId, active ? "lead_webhook_resumed" : "lead_webhook_paused", { integration: id });
  revalidatePath(SOURCES_PATH, "layout");
  return { ok: true, message: active ? "Webhook is on: new leads will be accepted." : "Paused: deliveries are refused until you turn it back on." };
}

/** New URL token; the old URL stops working at once. */
export async function rotateWebhookToken(id: number): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const changed = await db.update("lead_integrations", { token: newWebhookToken() }, "id = ? AND type = 'webhook'", [id]);
  if (!changed) return { ok: false, error: "That webhook no longer exists." };
  await audit(admin.userId, "lead_webhook_token_rotated", { integration: id });
  revalidatePath(webhookPath(id));
  return { ok: true, message: "New URL created. Update it in the portal or Zap: the old URL no longer works." };
}

/** Generates (or replaces) the signing secret. The secret is returned once, to show. */
export async function generateSigningSecret(id: number): Promise<{ ok: true; secret: string } | { ok: false; error: string }> {
  const admin = await requireAdminFor("lead_setup");
  if (!authSecretConfigured()) return { ok: false, error: "AUTH_SECRET isn't set on the server, so secrets can't be stored safely." };
  const row = await loadWebhook(id);
  if (!row) return { ok: false, error: "That webhook no longer exists." };
  const secret = newSigningSecret();
  await db.update("lead_integrations", { signing_secret_enc: encrypt(secret) }, "id = ? AND type = 'webhook'", [id]);
  await audit(admin.userId, row.signing_secret_enc ? "lead_webhook_secret_rotated" : "lead_webhook_secret_created", { integration: id });
  revalidatePath(webhookPath(id));
  return { ok: true, secret };
}

export async function removeSigningSecret(id: number): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const changed = await db.update("lead_integrations", { signing_secret_enc: null, require_signature: 0 }, "id = ? AND type = 'webhook' AND signing_secret_enc IS NOT NULL", [id]);
  if (!changed) return { ok: true, message: "No signing secret was set." };
  await audit(admin.userId, "lead_webhook_secret_removed", { integration: id });
  revalidatePath(webhookPath(id));
  return { ok: true, message: "Signing secret removed. Signatures are no longer checked." };
}

export async function deleteWebhook(id: number): Promise<ActionState> {
  const admin = await requireAdminFor("lead_setup");
  const row = await loadWebhook(id);
  if (!row) redirect(`${SOURCES_PATH}?tab=webhooks`);
  // Leads keep their source; clients.integration_id is cleared by the foreign key and
  // the delivery log goes with the webhook.
  await db.run("DELETE FROM lead_integrations WHERE id = ? AND type = 'webhook'", [id]);
  await audit(admin.userId, "lead_webhook_deleted", { integration: id, name: row.name });
  revalidatePath(SOURCES_PATH, "layout");
  redirect(`${SOURCES_PATH}?tab=webhooks`);
}

/**
 * Dry run: maps the sample (or a pasted payload) the way a real delivery would, logs a
 * "test" delivery and returns what the lead would look like. Never creates a lead.
 */
export async function testWebhook(id: number, payloadText?: string): Promise<{ ok: true; preview: LeadPreview } | { ok: false; error: string }> {
  await requireAdminFor("lead_setup");
  const row = await loadWebhook(id);
  if (!row) return { ok: false, error: "That webhook no longer exists." };
  let payload: unknown = SAMPLE_PAYLOAD;
  const text = (payloadText ?? "").trim();
  if (text) {
    if (text.length > 20_000) return { ok: false, error: "That payload is too long to try here." };
    try {
      payload = JSON.parse(text);
    } catch {
      const form = new URLSearchParams(text);
      if (![...form.keys()].length || !text.includes("=")) return { ok: false, error: "Paste JSON (or form fields like name=Ravi&phone=98450…)." };
      payload = Object.fromEntries(form);
    }
    if (!payload || typeof payload !== "object") return { ok: false, error: "The payload should be a JSON object, like { \"name\": \"…\", \"phone\": \"…\" }." };
  }
  const result = await deliverLead(row, payload, { test: true });
  revalidatePath(webhookPath(id));
  if (!result.body.preview) return { ok: false, error: result.body.error ?? "The test could not run." };
  return { ok: true, preview: result.body.preview };
}
