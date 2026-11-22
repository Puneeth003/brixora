import "server-only";
import sharp from "sharp";
import { putFile } from "./storage";

// Files attached to a CRM lead (table client_files): agreements, ID copies, floor plans,
// payment receipts, photos. Stored privately in the "lead-files" bucket under
// <client_id>/<uuid>.<ext> and served only through /admin/lead-files/… to staff who can
// see the lead. The type is decided by the file's bytes, never by the browser; the name's
// extension only tells Word / Excel / PowerPoint apart inside a matching container.

export class LeadFileError extends Error {}

export const LEAD_FILE_MAX_BYTES = 7 * 1024 * 1024;
export const LEAD_FILES_PER_LEAD = 100;

type Kind = { ext: string; mime: string };

const KINDS = {
  pdf: { ext: "pdf", mime: "application/pdf" },
  jpg: { ext: "jpg", mime: "image/jpeg" },
  png: { ext: "png", mime: "image/png" },
  webp: { ext: "webp", mime: "image/webp" },
  docx: { ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xlsx: { ext: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  pptx: { ext: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  doc: { ext: "doc", mime: "application/msword" },
  xls: { ext: "xls", mime: "application/vnd.ms-excel" },
  ppt: { ext: "ppt", mime: "application/vnd.ms-powerpoint" },
  txt: { ext: "txt", mime: "text/plain" },
  csv: { ext: "csv", mime: "text/csv" },
} satisfies Record<string, Kind>;

/** Extension → content type for the download route (only the types stored here). */
export const LEAD_FILE_TYPES: Record<string, string> = Object.fromEntries(Object.values(KINDS).map((k) => [k.ext, k.mime]));

/** Shown inline in the browser (sandboxed); everything else downloads. */
export function isInlineType(mime: string) {
  return mime === "application/pdf" || mime === "image/jpeg" || mime === "image/png" || mime === "image/webp";
}

const has = (buf: Buffer, s: string) => buf.includes(Buffer.from(s, "latin1"));

function nameExt(name: string) {
  return /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase() ?? "";
}

/** Plain text: valid UTF-8 without NUL or other binary control bytes. */
function isText(buf: Buffer) {
  if (!buf.length) return false;
  for (const b of buf.subarray(0, 64 * 1024)) {
    if (b === 0 || (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c)) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

function sniff(buf: Buffer, name: string): Kind | null {
  const ext = nameExt(name);
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return KINDS.pdf;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return KINDS.jpg;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return KINDS.png;
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return KINDS.webp;
  // Office Open XML: a zip holding [Content_Types].xml and the app's folder.
  if (buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && has(buf, "[Content_Types].xml")) {
    // Macro-enabled documents are refused even under an innocent name.
    if (has(buf, "vbaProject.bin")) return null;
    if (has(buf, "word/")) return KINDS.docx;
    if (has(buf, "xl/")) return KINDS.xlsx;
    if (has(buf, "ppt/")) return KINDS.pptx;
    return null;
  }
  // Legacy Office (OLE compound file): the name says which application.
  if (buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    if (ext === "doc") return KINDS.doc;
    if (ext === "xls") return KINDS.xls;
    if (ext === "ppt") return KINDS.ppt;
    return null;
  }
  if ((ext === "txt" || ext === "csv") && isText(buf)) return ext === "csv" ? KINDS.csv : KINDS.txt;
  return null;
}

/** A display name: no path, no control characters, at most 200 characters. */
export function cleanFileName(name: string, ext: string) {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const safe = base || `file.${ext}`;
  return safe.length > 200 ? `${safe.slice(0, 190)}.${ext}` : safe;
}

/** Validates and stores one lead file privately. Returns what the client_files row needs. */
export async function storeLeadFile(file: File, clientId: string) {
  if (!file.size) throw new LeadFileError("That file is empty.");
  if (file.size > LEAD_FILE_MAX_BYTES) throw new LeadFileError(`Files must be under ${LEAD_FILE_MAX_BYTES / 1024 / 1024} MB.`);
  const input = Buffer.from(await file.arrayBuffer());
  const kind = sniff(input, file.name ?? "");
  if (!kind) throw new LeadFileError("Upload a PDF, a JPG / PNG / WebP photo, a Word, Excel or PowerPoint file, or a .txt / .csv.");

  // Photos are re-encoded: drops camera metadata (location) and anything hidden after the image.
  let data = input;
  const stored: Kind = kind;
  if (kind.mime.startsWith("image/")) {
    try {
      const img = sharp(input).rotate().resize({ width: 3000, height: 3000, fit: "inside", withoutEnlargement: true });
      data =
        kind === KINDS.png ? await img.png().toBuffer() : kind === KINDS.webp ? await img.webp({ quality: 88 }).toBuffer() : await img.jpeg({ quality: 88 }).toBuffer();
    } catch {
      throw new LeadFileError("That photo couldn't be read. Please try another file.");
    }
  }

  const storagePath = `${clientId}/${crypto.randomUUID()}.${stored.ext}`;
  await putFile("lead-files", storagePath, data);
  const display = cleanFileName(file.name ?? "", stored.ext);
  return {
    storagePath,
    mime: stored.mime,
    sizeBytes: data.length,
    // Keep the name the person knows, but with the extension of what is actually stored.
    originalName: nameExt(display) === stored.ext || (stored.ext === "jpg" && nameExt(display) === "jpeg") ? display : `${display.replace(/\.[a-z0-9]{2,5}$/i, "")}.${stored.ext}`,
  };
}

export function leadFileUrl(storagePath: string, opts: { download?: boolean } = {}) {
  return `/admin/lead-files/${storagePath}${opts.download ? "?download=1" : ""}`;
}
