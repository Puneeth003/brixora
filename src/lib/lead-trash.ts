import "server-only";
import { db, uuid } from "./db";
import { logActivity } from "./activity";
import { logClientActivity } from "./crm";
import { wonBodySql } from "./lead-stages";
import { removeFile } from "./storage";

// Leads in the bin (feature: bin, src/lib/bin.ts). Leads are soft-deleted
// (clients.deleted_at / deleted_by) and left out of every list by clientScope /
// NOT_DELETED in crm.ts; each one also has a bin_items row so it shows in the Bin.
// Admins restore them or delete them for good from /admin/trash; after 30 days the
// daily clean-up (purgeExpired in bin.ts) deletes them for good.

export const TRASH_DAYS = 30;

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Keeps only well-formed, distinct lead ids (at most `max`). */
export function cleanIds(ids: unknown, max = 500): string[] {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter(isUuid))].slice(0, max);
}

/**
 * Moves leads to Trash, race-safe: only rows still live are touched, and the timeline
 * gets a "Moved to Trash" line for each. Returns the ids actually moved.
 */
export async function moveToTrash(ids: string[], actorId: string, why = "Moved to Trash."): Promise<string[]> {
  if (!ids.length) return [];
  const live = await db.all<{ id: string; name: string; phone: string | null }>("SELECT id, name, phone FROM clients WHERE id IN (?) AND deleted_at IS NULL", [ids]);
  const moved: string[] = [];
  for (const { id, name, phone } of live) {
    const res = await db.run("UPDATE clients SET deleted_at = UTC_TIMESTAMP(3), deleted_by = ? WHERE id = ? AND deleted_at IS NULL", [actorId, id]);
    if (!res.affectedRows) continue;
    moved.push(id);
    await db.insert("bin_items", { id: uuid(), kind: "lead", entity_id: id, label: (name || "Lead").slice(0, 200), detail: phone ? `+${phone}` : null, deleted_by: actorId });
    await logClientActivity({ clientId: id, type: "trash", body: why, actorId });
  }
  return moved;
}

/** Brings leads back from Trash (only those still there). Returns the ids restored. */
export async function restoreFromTrash(ids: string[], actorId: string): Promise<string[]> {
  if (!ids.length) return [];
  const trashed = await db.all<{ id: string }>("SELECT id FROM clients WHERE id IN (?) AND deleted_at IS NOT NULL", [ids]);
  const restored: string[] = [];
  for (const { id } of trashed) {
    const res = await db.run("UPDATE clients SET deleted_at = NULL, deleted_by = NULL WHERE id = ? AND deleted_at IS NOT NULL", [id]);
    if (!res.affectedRows) continue;
    await db.run("DELETE FROM bin_items WHERE kind = 'lead' AND entity_id = ?", [id]);
    restored.push(id);
    await logClientActivity({ clientId: id, type: "restore", body: "Restored from Trash.", actorId });
  }
  return restored;
}

/**
 * Deletes leads in Trash for good. Live leads are never touched (deleted_at must be set).
 * Like the old permanent delete, the timeline rows outlive the lead (client_id becomes
 * NULL) so contact and win counts stay; what was written about the person is stripped
 * first, keeping only "… → Won" status lines, which wins are counted from. Files attached
 * to the lead are removed from storage after the rows are gone.
 */
export async function deleteForever(ids: string[], actor: { id: string | null; type: "admin" | "system" }): Promise<number> {
  if (!ids.length) return 0;
  const rows = await db.all<{ id: string; name: string }>("SELECT id, name FROM clients WHERE id IN (?) AND deleted_at IS NOT NULL", [ids]);
  if (!rows.length) return 0;
  const doomed = rows.map((r) => r.id);
  const files = await db.all<{ storage_path: string }>("SELECT storage_path FROM client_files WHERE client_id IN (?)", [doomed]);
  const won = await wonBodySql("client_activities");
  await db.run(`UPDATE client_activities SET body = CASE WHEN type = 'status' AND ${won.sql} THEN body ELSE NULL END WHERE client_id IN (?)`, [
    ...won.values,
    doomed,
  ]);
  // Tags, reminders and file rows go with the lead (ON DELETE CASCADE).
  const res = await db.run("DELETE FROM clients WHERE id IN (?) AND deleted_at IS NOT NULL", [doomed]);
  await db.run("DELETE FROM bin_items WHERE kind = 'lead' AND entity_id IN (?)", [doomed]);
  await Promise.all(
    files.map((f) => removeFile("lead-files", f.storage_path).catch((err) => console.error("[trash] file remove failed", f.storage_path, err))),
  );
  for (const r of rows) {
    await logActivity({ entityType: "client", entityId: r.id, action: "deleted", actorType: actor.type, actorId: actor.id, diff: { name: r.name, from: "trash" } });
  }
  return res.affectedRows;
}

/** Deletes leads that have been in Trash longer than TRASH_DAYS. Returns the number removed. Never throws. */
export async function purgeTrash(): Promise<number> {
  try {
    let total = 0;
    // In batches, so a big backlog never holds one huge statement.
    for (let round = 0; round < 20; round++) {
      const old = await db.all<{ id: string }>(
        "SELECT id FROM clients WHERE deleted_at IS NOT NULL AND deleted_at < UTC_TIMESTAMP(3) - INTERVAL ? DAY ORDER BY deleted_at LIMIT 200",
        [TRASH_DAYS],
      );
      if (!old.length) break;
      const removed = await deleteForever(
        old.map((r) => r.id),
        { id: null, type: "system" },
      );
      total += removed;
      if (!removed) break;
    }
    return total;
  } catch (err) {
    console.error("[trash] purge failed", err);
    return 0;
  }
}
