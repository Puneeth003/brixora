import "server-only";
import { db, transaction, uuid, type Db } from "./db";
import { logActivity } from "./activity";
import { removeStoredImage } from "./images";
import { removeFile, type Bucket } from "./storage";
import { deleteForever as deleteLeadsForever, restoreFromTrash } from "./lead-trash";

// The bin (migration 017). Everything deleted in the admin waits here for BIN_DAYS, then
// goes for good (purgeExpired, run daily and when the Bin page opens). Moving something
// to the bin follows the same rights as editing it; restoring it or deleting it for good
// is for admins only (the actions in bin-actions.ts check that).
//
// Two ways an item sits in the bin:
//   * "marked": leads, staff accounts and listings stay in their tables with deleted_at set
//     (staff are also switched off, listings archived), because many other records link to
//     them. Every list that shows them leaves deleted rows out.
//   * "copied": the rows are saved in bin_items.payload and deleted from their table, so no
//     other query has to know about the bin. Restoring inserts them again. Files stay in
//     storage until the item is deleted for good.

export const BIN_DAYS = 30;

export type BinKind =
  | "lead"
  | "user"
  | "listing"
  | "deal"
  | "note"
  | "reminder"
  | "lead_file"
  | "document"
  | "tag"
  | "lead_source"
  | "team"
  | "rule"
  | "field";

export const BIN_KINDS: { kind: BinKind; label: string; group: BinGroup }[] = [
  { kind: "lead", label: "Lead", group: "leads" },
  { kind: "deal", label: "Deal", group: "deals" },
  { kind: "user", label: "User", group: "users" },
  { kind: "listing", label: "Listing", group: "listings" },
  { kind: "note", label: "Note", group: "notes" },
  { kind: "reminder", label: "Reminder", group: "notes" },
  { kind: "lead_file", label: "Lead file", group: "files" },
  { kind: "document", label: "Listing document", group: "files" },
  { kind: "tag", label: "Lead tag", group: "settings" },
  { kind: "lead_source", label: "Lead source", group: "settings" },
  { kind: "team", label: "Team", group: "settings" },
  { kind: "rule", label: "Routing rule", group: "settings" },
  { kind: "field", label: "Lead field", group: "settings" },
];
export type BinGroup = "leads" | "deals" | "users" | "listings" | "notes" | "files" | "settings";
export const BIN_GROUPS: { key: BinGroup | "all"; label: string }[] = [
  { key: "all", label: "Everything" },
  { key: "leads", label: "Leads" },
  { key: "deals", label: "Deals" },
  { key: "users", label: "Users" },
  { key: "listings", label: "Listings" },
  { key: "notes", label: "Notes & reminders" },
  { key: "files", label: "Files" },
  { key: "settings", label: "Settings" },
];
export const kindLabel = (k: string) => BIN_KINDS.find((x) => x.kind === k)?.label ?? k;
export const isBinKind = (k: unknown): k is BinKind => BIN_KINDS.some((x) => x.kind === k);

type StoredFile = { bucket: Bucket; path: string; watermarked?: string };
type CopiedTable = { table: string; rows: Record<string, unknown>[] };

export type BinItem = {
  id: string;
  kind: BinKind;
  entity_id: string;
  label: string;
  detail: string | null;
  payload: { tables?: CopiedTable[]; [k: string]: unknown } | null;
  storage_json: StoredFile[] | null;
  deleted_by: string | null;
  deleted_by_name: string | null;
  deleted_at: string;
};

/** Table and column names in the bin come from this code, never from a request; checked anyway. */
const SAFE_NAME = /^[a-z][a-z0-9_]*$/;

export type BinResult = { ok: true; message: string } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Into the bin
// ---------------------------------------------------------------------------

/** Records a "marked" item (lead, user, listing): the caller has already set deleted_at. */
export async function recordInBin(
  tx: Db,
  item: { kind: BinKind; entityId: string; label: string; detail?: string | null; payload?: Record<string, unknown> | null; actorId: string | null },
) {
  await tx.insert("bin_items", {
    id: uuid(),
    kind: item.kind,
    entity_id: item.entityId,
    label: item.label.slice(0, 200) || "Untitled",
    detail: item.detail ? item.detail.slice(0, 255) : null,
    payload: item.payload ?? null,
    deleted_by: item.actorId,
  });
}

/**
 * Copies rows into the bin and deletes the main row (its child rows go with it by ON DELETE
 * CASCADE, and are copied too so restoring brings them back). `tables[0]` is the main row.
 * Returns false when the main row is already gone.
 */
export async function copyToBin(opts: {
  kind: BinKind;
  entityId: string;
  label: string;
  detail?: string | null;
  actorId: string;
  tables: { table: string; where: string; values: unknown[] }[];
  files?: StoredFile[];
  /** Runs in the same transaction after the rows are deleted (e.g. a timeline line). */
  after?: (tx: Db) => Promise<void>;
}): Promise<boolean> {
  for (const t of opts.tables) if (!SAFE_NAME.test(t.table)) throw new Error(`bin: bad table ${t.table}`);
  return transaction(async (tx) => {
    const [main, ...children] = opts.tables;
    const mainRows = await tx.all<Record<string, unknown>>(`SELECT * FROM \`${main.table}\` WHERE ${main.where} FOR UPDATE`, main.values);
    if (!mainRows.length) return false;
    const copied: CopiedTable[] = [{ table: main.table, rows: mainRows }];
    for (const c of children) copied.push({ table: c.table, rows: await tx.all<Record<string, unknown>>(`SELECT * FROM \`${c.table}\` WHERE ${c.where}`, c.values) });
    await tx.insert("bin_items", {
      id: uuid(),
      kind: opts.kind,
      entity_id: opts.entityId,
      label: opts.label.slice(0, 200) || "Untitled",
      detail: opts.detail ? opts.detail.slice(0, 255) : null,
      payload: { tables: copied },
      storage_json: opts.files?.length ? opts.files : null,
      deleted_by: opts.actorId,
    });
    await tx.run(`DELETE FROM \`${main.table}\` WHERE ${main.where}`, main.values);
    if (opts.after) await opts.after(tx);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Reading the bin
// ---------------------------------------------------------------------------

const ITEM_SELECT = `SELECT b.*, COALESCE(u.name, u.email) AS deleted_by_name FROM bin_items b LEFT JOIN users u ON u.id = b.deleted_by`;

export async function binItems(kinds: BinKind[] | null, limit = 300): Promise<BinItem[]> {
  return db.all<BinItem>(
    `${ITEM_SELECT} ${kinds ? "WHERE b.kind IN (?)" : ""} ORDER BY b.deleted_at DESC LIMIT ${Math.max(1, Math.min(1000, limit))}`,
    kinds ? [kinds] : [],
  );
}

export async function binCounts(): Promise<Record<string, number>> {
  const rows = await db.all<{ kind: string; n: number }>("SELECT kind, COUNT(*) AS n FROM bin_items GROUP BY kind");
  return Object.fromEntries(rows.map((r) => [r.kind, Number(r.n)]));
}

/** Days left before an item is deleted for good (0 = today). */
export function daysLeft(deletedAt: string, now: number) {
  const left = new Date(deletedAt).getTime() + BIN_DAYS * 86_400_000 - now;
  return Math.max(0, Math.ceil(left / 86_400_000));
}

// ---------------------------------------------------------------------------
// Restoring
// ---------------------------------------------------------------------------

async function insertRow(tx: Db, table: string, row: Record<string, unknown>, ignore: boolean) {
  const cols = Object.keys(row).filter((c) => SAFE_NAME.test(c));
  if (!cols.length) return;
  await tx.run(`INSERT ${ignore ? "IGNORE " : ""}INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, cols.map((c) => row[c]));
}

const isDuplicate = (e: unknown) => (e as { code?: string })?.code === "ER_DUP_ENTRY";
const isMissingParent = (e: unknown) => (e as { code?: string })?.code === "ER_NO_REFERENCED_ROW_2";

/** Puts a copied item's rows back (main row first; child rows whose parent is gone are skipped). */
async function restoreCopied(item: BinItem, fixMain?: (row: Record<string, unknown>, tx: Db) => Promise<string | null>): Promise<BinResult> {
  const tables = item.payload?.tables ?? [];
  if (!tables.length || !SAFE_NAME.test(tables[0].table)) return { ok: false, error: "This item can't be restored." };
  try {
    const err = await transaction(async (tx): Promise<string | null> => {
      const gone = await tx.run("DELETE FROM bin_items WHERE id = ?", [item.id]);
      if (!gone.affectedRows) return "It was just restored or deleted. Reload the page.";
      for (const [i, t] of tables.entries()) {
        if (!SAFE_NAME.test(t.table)) continue;
        for (const row of t.rows) {
          if (i === 0 && fixMain) {
            const problem = await fixMain(row, tx);
            if (problem) throw new RestoreError(problem);
          }
          await insertRow(tx, t.table, row, i > 0);
        }
      }
      return null;
    });
    if (err) return { ok: false, error: err };
  } catch (e) {
    if (e instanceof RestoreError) return { ok: false, error: e.message };
    if (isDuplicate(e)) return { ok: false, error: "Something with the same name or key exists now. Rename or remove it, then restore." };
    if (isMissingParent(e)) return { ok: false, error: "What this belonged to has been deleted for good, so it can't come back." };
    console.error("[bin] restore failed", item.kind, item.id, e);
    return { ok: false, error: "Couldn't restore this. Please try again." };
  }
  return { ok: true, message: `Restored ${item.label}.` };
}

class RestoreError extends Error {}

/** Restores one item. The caller has checked the admin. */
export async function restoreItem(id: string, actorId: string): Promise<BinResult> {
  const item = await db.one<BinItem>(`${ITEM_SELECT} WHERE b.id = ?`, [id]);
  if (!item) return { ok: false, error: "That item is no longer in the bin." };
  let res: BinResult;
  switch (item.kind) {
    case "lead": {
      const back = await restoreFromTrash([item.entity_id], actorId);
      res = back.length ? { ok: true, message: `Restored ${item.label}.` } : { ok: false, error: "That lead is no longer in the bin." };
      if (back.length) {
        const { assignLead } = await import("./assign");
        await assignLead(item.entity_id, { actorId }).catch((e) => console.error("[bin] assign failed", e));
      }
      break;
    }
    case "user": {
      const wasActive = item.payload?.was_active !== false;
      const done = await transaction(async (tx) => {
        const n = await tx.update("users", { deleted_at: null, deleted_by: null, is_active: wasActive }, "id = ? AND deleted_at IS NOT NULL", [item.entity_id]);
        await tx.run("DELETE FROM bin_items WHERE id = ?", [item.id]);
        return n;
      });
      res = done ? { ok: true, message: `Restored ${item.label}${wasActive ? "" : " (still switched off)"}.` } : { ok: false, error: "That account is no longer in the bin." };
      break;
    }
    case "listing": {
      const done = await transaction(async (tx) => {
        const n = await tx.update("properties", { deleted_at: null, deleted_by: null }, "id = ? AND deleted_at IS NOT NULL", [item.entity_id]);
        await tx.run("DELETE FROM bin_items WHERE id = ?", [item.id]);
        return n;
      });
      res = done
        ? { ok: true, message: `Restored ${item.label}. It is off the website: put it back from the listing page when ready.` }
        : { ok: false, error: "That listing is no longer in the bin." };
      break;
    }
    case "deal":
      res = await restoreCopied(item, async (row, tx) => {
        // A lead or listing deleted for good meanwhile: the deal comes back without that link.
        if (row.client_id && !(await tx.one("SELECT id FROM clients WHERE id = ?", [row.client_id]))) row.client_id = null;
        if (row.property_id && !(await tx.one("SELECT id FROM properties WHERE id = ?", [row.property_id]))) row.property_id = null;
        for (const k of ["agent_id", "partner_id", "created_by"]) if (row[k] && !(await tx.one("SELECT id FROM users WHERE id = ?", [row[k]]))) row[k] = null;
        if (row.status === "in_progress" && row.client_id) {
          const open = await tx.one("SELECT id FROM deals WHERE client_id = ? AND status = 'in_progress'", [row.client_id]);
          if (open) return "This lead has another deal in progress now. Cancel or close that one first.";
        }
        return null;
      });
      break;
    default:
      res = await restoreCopied(item);
  }
  if (res.ok) await logActivity({ entityType: "bin", entityId: item.entity_id, action: "restored", actorType: "admin", actorId, diff: { kind: item.kind, label: item.label } });
  return res;
}

// ---------------------------------------------------------------------------
// Deleting for good
// ---------------------------------------------------------------------------

async function removeFiles(files: StoredFile[] | null) {
  for (const f of files ?? []) {
    try {
      if (f.watermarked) await removeStoredImage(f.path, f.watermarked);
      else await removeFile(f.bucket, f.path);
    } catch (e) {
      console.error("[bin] file remove failed", f.bucket, f.path, e);
    }
  }
}

/** Deletes a listing in the bin and everything attached to it; enquiries and leads keep their records. */
async function deleteListingForGood(id: string) {
  const [images, visitPhotos, documents] = await Promise.all([
    db.all<{ storage_path: string; watermarked_path: string }>("SELECT storage_path, watermarked_path FROM property_images WHERE property_id = ?", [id]),
    db.all<{ storage_path: string }>(
      "SELECT ph.storage_path FROM site_verification_photos ph JOIN site_verifications v ON v.id = ph.verification_id WHERE v.property_id = ?",
      [id],
    ),
    db.all<{ storage_path: string }>("SELECT storage_path FROM property_documents WHERE property_id = ?", [id]),
  ]);
  const res = await db.run("DELETE FROM properties WHERE id = ? AND deleted_at IS NOT NULL", [id]);
  if (!res.affectedRows) return false;
  await removeFiles([
    ...images.filter((i) => !i.storage_path.startsWith("demo/")).map((i) => ({ bucket: "originals" as const, path: i.storage_path, watermarked: i.watermarked_path })),
    ...visitPhotos.map((p) => ({ bucket: "originals" as const, path: p.storage_path })),
    ...documents.map((d) => ({ bucket: "documents" as const, path: d.storage_path })),
  ]);
  return true;
}

/** Deletes one item for good. `actorId` null = the 30-day clean-up. */
export async function purgeItem(id: string, actorId: string | null): Promise<BinResult> {
  const item = await db.one<BinItem>(`${ITEM_SELECT} WHERE b.id = ?`, [id]);
  if (!item) return { ok: false, error: "That item is no longer in the bin." };
  try {
    switch (item.kind) {
      case "lead":
        await deleteLeadsForever([item.entity_id], { id: actorId, type: actorId ? "admin" : "system" });
        break;
      case "user":
        await db.run("DELETE FROM users WHERE id = ? AND deleted_at IS NOT NULL AND role IN ('admin', 'agent')", [item.entity_id]);
        break;
      case "listing":
        await deleteListingForGood(item.entity_id);
        break;
      case "field": {
        // The field's values stayed on leads while it was in the bin; they go now.
        const key = String(item.payload?.tables?.[0]?.rows?.[0]?.field_key ?? "");
        if (/^[a-z][a-z0-9_]*$/.test(key)) {
          const path = `$.${key}`;
          await db.run(
            "UPDATE clients SET custom_json = JSON_REMOVE(custom_json, ?), updated_at = updated_at WHERE custom_json IS NOT NULL AND JSON_CONTAINS_PATH(custom_json, 'one', ?)",
            [path, path],
          );
        }
        break;
      }
    }
  } catch (e) {
    console.error("[bin] delete for good failed", item.kind, item.id, e);
    return { ok: false, error: `Couldn't delete ${item.label} for good: other records still depend on it.` };
  }
  await db.run("DELETE FROM bin_items WHERE id = ?", [item.id]);
  await removeFiles(item.storage_json);
  await logActivity({
    entityType: "bin",
    entityId: item.entity_id,
    action: "deleted_for_good",
    actorType: actorId ? "admin" : "system",
    actorId,
    diff: { kind: item.kind, label: item.label },
  });
  return { ok: true, message: `Deleted ${item.label} for good.` };
}

/** Deletes everything that has been in the bin longer than BIN_DAYS. Never throws. */
export async function purgeExpired(): Promise<number> {
  let total = 0;
  try {
    for (let round = 0; round < 20; round++) {
      const old = await db.all<{ id: string }>(
        "SELECT id FROM bin_items WHERE deleted_at < UTC_TIMESTAMP(3) - INTERVAL ? DAY ORDER BY deleted_at LIMIT 100",
        [BIN_DAYS],
      );
      if (!old.length) break;
      let removed = 0;
      for (const o of old) if ((await purgeItem(o.id, null)).ok) removed++;
      total += removed;
      if (!removed) break;
    }
  } catch (e) {
    console.error("[bin] clean-up failed", e);
  }
  return total;
}
