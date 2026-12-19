// WhatsApp broadcast header files (image / video / document) uploaded from the admin.
// Stored in the "broadcast-media" bucket as <uuid>.<ext> and served publicly at
// /wa-media/<uuid>.<ext>, because Meta downloads the file from that link for every
// message. Limits follow WhatsApp's (image 5 MB) and our upload limit (9 MB).

export type HeaderKind = "IMAGE" | "VIDEO" | "DOCUMENT";
export type MediaUploadResult = { ok: true; url: string; filename: string } | { ok: false; error: string };

export const MEDIA_TYPES: Record<string, { ext: string; kind: HeaderKind }> = {
  "image/jpeg": { ext: "jpg", kind: "IMAGE" },
  "image/png": { ext: "png", kind: "IMAGE" },
  "video/mp4": { ext: "mp4", kind: "VIDEO" },
  "video/3gpp": { ext: "3gp", kind: "VIDEO" },
  "application/pdf": { ext: "pdf", kind: "DOCUMENT" },
  "application/msword": { ext: "doc", kind: "DOCUMENT" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: "docx", kind: "DOCUMENT" },
  "application/vnd.ms-excel": { ext: "xls", kind: "DOCUMENT" },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: "xlsx", kind: "DOCUMENT" },
  "application/vnd.ms-powerpoint": { ext: "ppt", kind: "DOCUMENT" },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { ext: "pptx", kind: "DOCUMENT" },
  "text/plain": { ext: "txt", kind: "DOCUMENT" },
};

export const MAX_BYTES: Record<HeaderKind, number> = { IMAGE: 5 * 1024 * 1024, VIDEO: 9 * 1024 * 1024, DOCUMENT: 9 * 1024 * 1024 };

/** For the file chooser's accept attribute. */
export function acceptFor(kind: HeaderKind) {
  return Object.entries(MEDIA_TYPES)
    .filter(([, v]) => v.kind === kind)
    .flatMap(([mime, v]) => [mime, `.${v.ext}`])
    .join(",");
}

export const KIND_TEXT: Record<HeaderKind, string> = {
  IMAGE: "JPG or PNG, up to 5 MB",
  VIDEO: "MP4 or 3GP, up to 9 MB",
  DOCUMENT: "PDF, Word, Excel, PowerPoint or text, up to 9 MB",
};

export const contentTypeOf = (ext: string) => Object.entries(MEDIA_TYPES).find(([, v]) => v.ext === ext)?.[0] ?? null;
