import "server-only";
import { db, uuid } from "./db";
import { KIND_TEXT, MAX_BYTES, MEDIA_TYPES, type HeaderKind, type MediaUploadResult } from "./broadcast-media";
import { site } from "./site";
import { putFile, removeFile } from "./storage";

export type { MediaUploadResult };

/**
 * A template header file (image / video / document) uploaded from the admin: checked, stored
 * with a random name and served publicly at /wa-media/… for Meta to fetch. The caller checks
 * who may upload (broadcasts, live chat, automations).
 */
export async function storeHeaderMedia(file: FormDataEntryValue | null, kindRaw: string, uploadedBy: string | null): Promise<MediaUploadResult> {
  const kind = kindRaw.toUpperCase() as HeaderKind;
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Choose a file." };
  if (!(kind in MAX_BYTES)) return { ok: false, error: "This template has no media header." };
  const type = MEDIA_TYPES[file.type];
  if (!type || type.kind !== kind) return { ok: false, error: `This template needs: ${KIND_TEXT[kind]}.` };
  if (file.size > MAX_BYTES[kind]) return { ok: false, error: `Too big: ${KIND_TEXT[kind]}. For bigger files, paste a public link instead.` };
  const data = Buffer.from(await file.arrayBuffer());
  // The bytes must match the type (no HTML or scripts saved as a "PDF").
  const head = data.subarray(0, 12);
  const ok =
    type.ext === "jpg" ? head[0] === 0xff && head[1] === 0xd8
    : type.ext === "png" ? head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    : type.ext === "pdf" ? head.subarray(0, 5).toString() === "%PDF-"
    : type.ext === "mp4" || type.ext === "3gp" ? head.subarray(4, 8).toString() === "ftyp"
    : type.ext === "txt" ? !/<\s*(script|html|svg|iframe)/i.test(data.subarray(0, 4096).toString())
    : head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) || head.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  if (!ok) return { ok: false, error: "That file looks damaged or isn't what its name says." };
  const key = `${uuid()}.${type.ext}`;
  const filename = file.name.replace(/[\\/\r\n]/g, "").slice(0, 200) || `file.${type.ext}`;
  await putFile("broadcast-media", key, data);
  // Listed in WhatsApp → Media (migration 024); the upload still works without the table.
  await db
    .insert("wa_media", { id: uuid(), file_key: key, kind, mime: file.type, filename, size_bytes: file.size, uploaded_by: uploadedBy })
    .catch((e) => console.error("[wa-media] not listed", e));
  return { ok: true, url: mediaUrl(key), filename };
}

export const mediaUrl = (key: string) => `${site.url.replace(/\/$/, "")}/wa-media/${key}`;

export type MediaItem = { id: string; file_key: string; kind: HeaderKind; mime: string; filename: string; size_bytes: number; uploaded_by_name: string | null; created_at: string };

/** WhatsApp → Media, newest first (one kind for the pickers). */
export function listMedia(kind?: HeaderKind, limit = 300) {
  return db.all<MediaItem>(
    `SELECT m.id, m.file_key, m.kind, m.mime, m.filename, m.size_bytes, u.name AS uploaded_by_name, m.created_at
       FROM wa_media m LEFT JOIN users u ON u.id = m.uploaded_by
      ${kind ? "WHERE m.kind = ?" : ""} ORDER BY m.created_at DESC LIMIT ${Math.max(1, Math.min(limit, 1000))}`,
    kind ? [kind] : [],
  );
}

/**
 * Deletes a file and its link. Refused while a broadcast that is still sending, scheduled or
 * paused uses it (Meta fetches the link for every message, so they would fail).
 */
export async function deleteMedia(id: string): Promise<{ ok: true; filename: string } | { ok: false; error: string }> {
  const m = await db.one<{ file_key: string; filename: string }>("SELECT file_key, filename FROM wa_media WHERE id = ?", [id]);
  if (!m) return { ok: false, error: "Already deleted." };
  const busy = await db.one<{ name: string }>("SELECT name FROM broadcasts WHERE status IN ('scheduled', 'sending', 'paused') AND config LIKE ? LIMIT 1", [`%/wa-media/${m.file_key}%`]);
  if (busy) return { ok: false, error: `The broadcast “${busy.name}” is still using it. Delete it after that broadcast is finished or cancelled.` };
  await removeFile("broadcast-media", m.file_key);
  await db.run("DELETE FROM wa_media WHERE id = ?", [id]);
  return { ok: true, filename: m.filename };
}
