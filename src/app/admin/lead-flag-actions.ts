"use server";

import { copyToBin } from "@/lib/bin";

import { revalidatePath } from "next/cache";
import { requireStaff, requireAdminFor } from "@/lib/auth";
import { db, transaction } from "@/lib/db";
import { loadClientFor, logClientActivity } from "@/lib/crm";
import { formatPrice } from "@/lib/format";
import {
  allTags,
  DEAL_VALUE_MAX,
  isFlagKey,
  isHexColor,
  isTemperature,
  LEAD_FLAGS,
  TAG_LABEL_MAX,
  tagColor,
  tagsForClient,
  temperatureInfo,
  type LeadFlagKey,
  type TagChip,
  type TagOption,
} from "@/lib/lead-tags";
import type { LeadTemperature } from "@/lib/types";

// Temperature, flags, tags and deal value on a lead, and the tag library (Settings → Lead
// tags). Every action re-checks the session; staff only touch leads they may see
// (loadClientFor: admins any live lead, agents their own and their team's). Writes only
// happen when the value really changes, so the timeline gets one entry per change.

export type FlagResult = { ok: true; message?: string } | { ok: false; error: string };

const refresh = () => revalidatePath("/admin", "layout");
const notFound: FlagResult = { ok: false, error: "This lead is no longer available. Reload the page." };

/** Sets (or clears, with null) a lead's temperature. */
export async function setLeadTemperature(clientId: string, temperature: LeadTemperature | null): Promise<FlagResult> {
  const staff = await requireStaff();
  if (temperature !== null && !isTemperature(temperature)) return { ok: false, error: "Choose hot, warm or cold." };
  const client = await loadClientFor(staff, String(clientId));
  if (!client) return notFound;
  const changed = await db.update("clients", { temperature }, "id = ? AND NOT (temperature <=> ?)", [client.id, temperature]);
  if (changed) {
    const from = temperatureInfo(client.temperature)?.label;
    const to = temperatureInfo(temperature)?.label;
    await logClientActivity({
      clientId: client.id,
      type: "temperature",
      body: to ? (from ? `Temperature: ${from} → ${to}` : `Marked ${to.toLowerCase()}`) : `Temperature cleared (was ${from ?? "not set"})`,
      actorId: staff.userId,
    });
    refresh();
  }
  return { ok: true };
}

/** Turns a flag (priority, highlighted, about to convert) on or off. */
export async function setLeadFlag(clientId: string, flag: LeadFlagKey, on: boolean): Promise<FlagResult> {
  const staff = await requireStaff();
  if (!isFlagKey(flag)) return { ok: false, error: "Unknown flag." };
  const client = await loadClientFor(staff, String(clientId));
  if (!client) return notFound;
  const value = on ? 1 : 0;
  // `flag` is one of the three fixed column names (checked above).
  const changed = await db.update("clients", { [flag]: value }, `id = ? AND ${flag} <> ?`, [client.id, value]);
  if (changed) {
    const f = LEAD_FLAGS.find((x) => x.key === flag)!;
    await logClientActivity({ clientId: client.id, type: flag === "is_hot" ? "temperature" : "field", body: on ? f.on : f.off, actorId: staff.userId });
    refresh();
  }
  return { ok: true };
}

/** Sets or clears (null) the expected deal value in rupees. */
export async function setLeadDealValue(clientId: string, value: number | null): Promise<FlagResult> {
  const staff = await requireStaff();
  if (value !== null && (!Number.isFinite(value) || value <= 0 || value > DEAL_VALUE_MAX)) {
    return { ok: false, error: "Enter an amount like 85 L, 1.2 Cr or 25,000." };
  }
  const amount = value === null ? null : Math.round(value);
  const client = await loadClientFor(staff, String(clientId));
  if (!client) return notFound;
  const changed = await db.update("clients", { deal_value: amount }, "id = ? AND NOT (deal_value <=> ?)", [client.id, amount]);
  if (changed) {
    const lt = client.listing_type ?? undefined;
    await logClientActivity({
      clientId: client.id,
      type: "field",
      body: amount
        ? `Deal value: ${client.deal_value ? `${formatPrice(Number(client.deal_value), lt)} → ` : ""}${formatPrice(amount, lt)}`
        : `Deal value cleared (was ${client.deal_value ? formatPrice(Number(client.deal_value), lt) : "not set"})`,
      actorId: staff.userId,
    });
    refresh();
  }
  return { ok: true };
}

/**
 * Replaces a lead's tags with `tagIds`. Only active tags can be added; a tag that was
 * deactivated stays on leads that already have it until someone removes it.
 */
export async function setLeadTags(clientId: string, tagIds: number[]): Promise<FlagResult & { tags?: TagChip[] }> {
  const staff = await requireStaff();
  if (!Array.isArray(tagIds) || tagIds.length > 30) return { ok: false, error: "Too many tags." };
  const wanted = [...new Set(tagIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const client = await loadClientFor(staff, String(clientId));
  if (!client) return notFound;
  const library = await allTags();
  const byId = new Map(library.map((t) => [t.id, t]));

  const result = await transaction(async (tx) => {
    const current = (await tx.all<{ tag_id: number }>("SELECT tag_id FROM client_tags WHERE client_id = ? FOR UPDATE", [client.id])).map((r) => r.tag_id);
    const added = wanted.filter((id) => !current.includes(id));
    const removed = current.filter((id) => !wanted.includes(id));
    if (added.some((id) => !byId.get(id)?.isActive)) return { ok: false as const, error: "One of those tags is no longer available. Reload the page." };
    if (removed.length) await tx.run("DELETE FROM client_tags WHERE client_id = ? AND tag_id IN (?)", [client.id, removed]);
    for (const id of added) await tx.run("INSERT IGNORE INTO client_tags (client_id, tag_id, created_by) VALUES (?, ?, ?)", [client.id, id, staff.userId]);
    if (added.length || removed.length) {
      const names = (ids: number[]) => ids.map((id) => byId.get(id)?.label ?? "a removed tag").join(", ");
      const body = [added.length ? `Added ${names(added)}` : "", removed.length ? `Removed ${names(removed)}` : ""].filter(Boolean).join(" · ");
      await logClientActivity({ clientId: client.id, type: "tag", body, actorId: staff.userId }, tx);
    }
    return { ok: true as const, changed: added.length + removed.length > 0 };
  });
  if (!result.ok) return result;
  if (result.changed) refresh();
  return { ok: true, tags: await tagsForClient(client.id) };
}

// ---------------------------------------------------------------------------
// Tag library (admins)
// ---------------------------------------------------------------------------

function cleanLabel(v: unknown) {
  return typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, TAG_LABEL_MAX) : "";
}

async function labelTaken(label: string, exceptId?: number) {
  // lead_tags.label is unique (case-insensitive collation).
  const row = await db.one<{ id: number }>("SELECT id FROM lead_tags WHERE label = ? AND id <> ?", [label, exceptId ?? 0]);
  return Boolean(row);
}

/** Adds a tag to the library (Settings, or "Create tag" in a tag picker). Admins only. */
export async function createLeadTag(input: { label: string; color?: string }): Promise<FlagResult & { tag?: TagOption }> {
  await requireAdminFor("lead_setup");
  const label = cleanLabel(input.label);
  if (label.length < 1) return { ok: false, error: "Give the tag a name." };
  const color = isHexColor(input.color) ? input.color.toLowerCase() : tagColor(null);
  if (await labelTaken(label)) return { ok: false, error: `There's already a tag called “${label}”.` };
  try {
    const res = await db.run("INSERT INTO lead_tags (label, color, position) SELECT ?, ?, COALESCE(MAX(position), -1) + 1 FROM lead_tags", [label, color]);
    refresh();
    return { ok: true, message: "Tag added.", tag: { id: res.insertId, label, color, isActive: true } };
  } catch (err) {
    if ((err as { code?: string }).code === "ER_DUP_ENTRY") return { ok: false, error: `There's already a tag called “${label}”.` };
    throw err;
  }
}

/** Renames and / or recolours a tag. Admins only. */
export async function updateLeadTag(id: number, input: { label?: string; color?: string }): Promise<FlagResult> {
  await requireAdminFor("lead_setup");
  const tagId = Number(id);
  if (!Number.isInteger(tagId) || tagId <= 0) return { ok: false, error: "Unknown tag." };
  const set: Record<string, unknown> = {};
  if (input.label !== undefined) {
    const label = cleanLabel(input.label);
    if (!label) return { ok: false, error: "Give the tag a name." };
    if (await labelTaken(label, tagId)) return { ok: false, error: `There's already a tag called “${label}”.` };
    set.label = label;
  }
  if (input.color !== undefined) {
    if (!isHexColor(input.color)) return { ok: false, error: "Choose a colour." };
    set.color = input.color.toLowerCase();
  }
  if (!Object.keys(set).length) return { ok: true };
  try {
    const changed = await db.update("lead_tags", set, "id = ?", [tagId]);
    if (!changed) return { ok: false, error: "That tag was deleted. Reload the page." };
  } catch (err) {
    if ((err as { code?: string }).code === "ER_DUP_ENTRY") return { ok: false, error: "There's already a tag with that name." };
    throw err;
  }
  refresh();
  return { ok: true, message: "Tag saved." };
}

/** Deactivated tags stay on leads but can't be added any more. Admins only. */
export async function setLeadTagActive(id: number, active: boolean): Promise<FlagResult> {
  await requireAdminFor("lead_setup");
  const changed = await db.update("lead_tags", { is_active: active ? 1 : 0 }, "id = ?", [Number(id)]);
  if (!changed) return { ok: false, error: "That tag was deleted. Reload the page." };
  refresh();
  return { ok: true, message: active ? "Tag turned on." : "Tag turned off. Leads keep it until someone removes it." };
}

/** Moves a tag one place up or down in the library order. Admins only. */
export async function moveLeadTag(id: number, direction: "up" | "down"): Promise<FlagResult> {
  await requireAdminFor("lead_setup");
  const tags = await db.all<{ id: number }>("SELECT id FROM lead_tags ORDER BY position, id");
  const i = tags.findIndex((t) => t.id === Number(id));
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= tags.length) return { ok: true };
  [tags[i], tags[j]] = [tags[j], tags[i]];
  await transaction(async (tx) => {
    for (const [pos, t] of tags.entries()) await tx.run("UPDATE lead_tags SET position = ? WHERE id = ?", [pos, t.id]);
  });
  refresh();
  return { ok: true };
}

/**
 * Moves a tag to the bin, with the leads it was on (restoring puts it back on them). Admins
 * only.
 */
export async function deleteLeadTag(id: number): Promise<FlagResult> {
  const admin = await requireAdminFor("lead_setup");
  const tagId = Number(id);
  if (!Number.isInteger(tagId) || tagId <= 0) return { ok: false, error: "Unknown tag." };
  const tag = await db.one<{ label: string }>("SELECT label FROM lead_tags WHERE id = ?", [tagId]);
  if (!tag) return { ok: false, error: "That tag is no longer here. Reload the page." };
  const used = await db.count("SELECT COUNT(*) FROM client_tags WHERE tag_id = ?", [tagId]);
  await copyToBin({
    kind: "tag",
    entityId: String(tagId),
    label: tag.label,
    detail: used ? `On ${used} lead${used === 1 ? "" : "s"}` : null,
    actorId: admin.userId,
    tables: [
      { table: "lead_tags", where: "id = ?", values: [tagId] },
      { table: "client_tags", where: "tag_id = ?", values: [tagId] },
    ],
  });
  refresh();
  return { ok: true, message: "Tag moved to the bin." };
}
