"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { logActivity, SETTINGS_ENTITY_ID } from "@/lib/activity";
import { authSecretConfigured, encrypt, randomToken } from "@/lib/crypto";
import { db } from "@/lib/db";
import { isDesk, type Desk } from "@/lib/desks";
import { checkFbPage, FB_TYPE, readFbConfig, retryFbEvent, subscribeFbPage, type FbConfig } from "@/lib/fb-lead-ads";
import { isValidSource } from "@/lib/lead-sources";
import { isStageOf, stagesForView } from "@/lib/lead-stages";
import type { ActionState, ClientType, LeadIntegration } from "@/lib/types";

// Settings → Facebook & Instagram ads. Admins only; every action re-checks the session.
// Secrets (page token, app secret) are write-only: blank on edit keeps the saved value, and
// they never go back to the browser. The verify token is shown on its own settings page so
// it can be pasted into Meta.

const PATH = "/admin/settings/facebook-ads";
const CLIENT_TYPES: ClientType[] = ["buyer", "tenant", "seller", "landlord", "investor"];
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

function typeFitsDesk(type: ClientType, desk: Desk) {
  if (desk === "sale") return type === "seller";
  if (desk === "rent") return type === "tenant" || type === "landlord";
  return type === "buyer" || type === "investor";
}

async function loadFb(id: number) {
  if (!Number.isInteger(id) || id <= 0) return null;
  return db.one<LeadIntegration>("SELECT * FROM lead_integrations WHERE id = ? AND type = ?", [id, FB_TYPE]);
}

function fail(error: string): ActionState {
  return { ok: false, error };
}

/** Adds a page (no id) or updates one. */
export async function saveFbPage(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!authSecretConfigured()) return fail("AUTH_SECRET isn't set on the server, so keys can't be stored safely. Set it under Environment variables first.");

  const id = Number(str(formData, "id") || 0);
  const existing = id ? await loadFb(id) : null;
  if (id && !existing) return fail("That page was removed. Reload the page.");

  const name = str(formData, "name").replace(/\s+/g, " ");
  const pageId = str(formData, "page_id");
  const token = str(formData, "page_access_token");
  const appSecret = str(formData, "app_secret");
  const deskRaw = str(formData, "desk");
  const typeRaw = str(formData, "client_type");
  const stage = str(formData, "default_stage") || "new";
  const source = str(formData, "default_source") || "facebook_ads";
  const graphVersion = str(formData, "graph_version");
  const active = str(formData, "is_active") !== "0";

  if (name.length < 2 || name.length > 120) return fail("Give the page a name of 2–120 characters.");
  if (!/^\d{5,40}$/.test(pageId)) return fail("The Facebook page ID is a long number (Page → About → Page transparency, or Meta Business Suite → Settings).");
  if (token && (token.length < 20 || token.length > 1000 || /\s/.test(token))) return fail("That doesn't look like a page access token.");
  if (appSecret && !/^[a-f0-9]{32}$/i.test(appSecret)) return fail("The app secret is 32 letters and digits (Meta app → App settings → Basic).");
  if (graphVersion && !/^v\d{1,2}\.\d$/.test(graphVersion)) return fail("Graph API version looks like v24.0 (or leave it blank).");
  const desk: Desk | null = deskRaw ? (isDesk(deskRaw) ? deskRaw : null) : null;
  if (deskRaw && !desk) return fail("Choose a desk.");
  const type = typeRaw ? (CLIENT_TYPES.includes(typeRaw as ClientType) ? (typeRaw as ClientType) : null) : null;
  if (typeRaw && !type) return fail("Choose a lead type.");
  if (desk && type && !typeFitsDesk(type, desk)) return fail("That lead type doesn't belong on that desk (sale: sellers; rent: tenants, landlords; buy: buyers, investors).");
  if (desk ? !(await isStageOf(desk, stage)) : !(await stagesForView(null)).some((s) => s.key === stage)) return fail("Choose a stage of that desk.");
  if (!(await isValidSource(source, existing?.default_source))) return fail("Choose an active lead source.");

  const clash = await db.one<{ id: number }>("SELECT id FROM lead_integrations WHERE type = ? AND page_id = ? AND id <> ?", [FB_TYPE, pageId, id || 0]);
  if (clash) return fail("That Facebook page is already connected.");

  const prev = existing ? readFbConfig(existing) : null;
  if (existing?.config_enc && !prev && (!token || !appSecret)) return fail("The saved keys can't be read any more. Paste both the page access token and the app secret again.");
  const cfg: FbConfig = {
    pageAccessToken: token || prev?.pageAccessToken || "",
    appSecret: appSecret || prev?.appSecret || "",
    verifyToken: prev?.verifyToken || randomToken(),
    graphVersion: graphVersion || undefined,
  };
  const row = {
    name,
    page_id: pageId,
    desk,
    client_type: type,
    default_stage: stage,
    default_source: source,
    config_enc: encrypt(JSON.stringify(cfg)),
    is_active: active,
  };

  if (existing) {
    // Conditional on the row we read, so two admins editing at once don't silently overwrite.
    const n = await db.update("lead_integrations", row, "id = ? AND type = ? AND updated_at = ?", [id, FB_TYPE, new Date(existing.updated_at)]);
    if (!n) return fail("Someone else changed this page just now. Reload and try again.");
    const changed = [token && "page access token", appSecret && "app secret"].filter(Boolean);
    await logActivity({
      entityType: "settings",
      entityId: SETTINGS_ENTITY_ID,
      action: "fb_lead_ads_updated",
      actorType: "admin",
      actorId: admin.userId,
      diff: { page: name, page_id: pageId, desk, client_type: type, stage, source, active, ...(changed.length ? { replaced: changed.join(", ") } : {}) },
    });
  } else {
    await db.insert("lead_integrations", { ...row, type: FB_TYPE, token: randomToken().slice(0, 43), created_by: admin.userId });
    await logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action: "fb_lead_ads_added", actorType: "admin", actorId: admin.userId, diff: { page: name, page_id: pageId, desk, source } });
  }
  revalidatePath(PATH);
  const ready = cfg.pageAccessToken && cfg.appSecret;
  return { ok: true, message: existing ? "Saved." : ready ? "Page added. Now finish the setup in Meta." : "Page added. Paste the page access token and app secret to connect it." };
}

export async function setFbPageActive(id: number, active: boolean): Promise<ActionState> {
  const admin = await requireAdmin();
  const row = await loadFb(id);
  if (!row) return fail("That page was removed.");
  const n = await db.update("lead_integrations", { is_active: active }, "id = ? AND type = ? AND is_active = ?", [id, FB_TYPE, !active]);
  if (n) await logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action: active ? "fb_lead_ads_resumed" : "fb_lead_ads_paused", actorType: "admin", actorId: admin.userId, diff: { page: row.name } });
  revalidatePath(PATH);
  return { ok: true, message: active ? "Receiving leads again." : "Paused. Meta's deliveries for this page are ignored." };
}

export async function newFbVerifyToken(id: number): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!authSecretConfigured()) return fail("AUTH_SECRET isn't set on the server.");
  const row = await loadFb(id);
  if (!row) return fail("That page was removed.");
  const cfg = readFbConfig(row);
  if (!cfg) return fail("The saved keys can't be read. Edit the page and paste them again.");
  const n = await db.update("lead_integrations", { config_enc: encrypt(JSON.stringify({ ...cfg, verifyToken: randomToken() })) }, "id = ? AND config_enc = ?", [id, row.config_enc]);
  if (!n) return fail("Someone else changed this page just now. Reload and try again.");
  await logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action: "fb_lead_ads_verify_token", actorType: "admin", actorId: admin.userId, diff: { page: row.name } });
  revalidatePath(PATH);
  return { ok: true, message: "New verify token made. Paste it into Meta and verify again." };
}

export async function deleteFbPage(id: number): Promise<ActionState> {
  const admin = await requireAdmin();
  const row = await loadFb(id);
  if (!row) return fail("That page was already removed.");
  // Leads stay; clients.integration_id and the delivery log fall away with the row (FKs).
  await db.run("DELETE FROM lead_integrations WHERE id = ? AND type = ?", [id, FB_TYPE]);
  await logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action: "fb_lead_ads_removed", actorType: "admin", actorId: admin.userId, diff: { page: row.name, page_id: row.page_id } });
  revalidatePath(PATH);
  return { ok: true, message: "Page disconnected. Its leads stay in the CRM." };
}

export async function testFbPage(id: number): Promise<ActionState> {
  await requireAdmin();
  const row = await loadFb(id);
  if (!row) return fail("That page was removed.");
  const r = await checkFbPage(row);
  if (!r.ok) {
    await db.update("lead_integrations", { last_error: r.error.slice(0, 255), last_error_at: new Date() }, "id = ?", [id]);
    revalidatePath(PATH);
    return fail(r.error);
  }
  await db.update("lead_integrations", { last_error: null, last_error_at: null }, "id = ?", [id]);
  revalidatePath(PATH);
  return {
    ok: true,
    message: r.subscribed
      ? `Connected to "${r.pageName}". The page sends new leads to this app.`
      : `Connected to "${r.pageName}", but the page isn't subscribed to leads yet. Use "Subscribe page".`,
  };
}

export async function subscribeFbPageAction(id: number): Promise<ActionState> {
  const admin = await requireAdmin();
  const row = await loadFb(id);
  if (!row) return fail("That page was removed.");
  const r = await subscribeFbPage(row);
  if (!r.ok) return fail(r.error);
  await logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action: "fb_lead_ads_subscribed", actorType: "admin", actorId: admin.userId, diff: { page: row.name } });
  return { ok: true, message: "Subscribed. New form fills on this page now reach the CRM." };
}

export async function retryFbLead(eventId: number): Promise<ActionState> {
  await requireAdmin();
  if (!Number.isInteger(eventId) || eventId <= 0) return fail("Unknown lead.");
  const r = await retryFbEvent(eventId);
  revalidatePath(PATH);
  if (!r.ok) return fail(r.error);
  const s = r.result.status;
  if (s === "created") return { ok: true, message: "Lead added to the CRM." };
  if (s === "merged") return { ok: true, message: "Added to the lead with the same phone number." };
  return fail(r.result.error ?? "It failed again.");
}
