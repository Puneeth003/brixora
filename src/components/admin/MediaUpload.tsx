"use client";

import { useRef, useState } from "react";
import { Dropdown } from "@/components/Dropdown";
import { pickableMedia } from "@/app/admin/media-actions";
import { KIND_TEXT, MAX_BYTES, MEDIA_TYPES, acceptFor, type HeaderKind, type MediaUploadResult } from "@/lib/broadcast-media";

/**
 * Template header image / video / document: drop or choose a file; it's stored (public at
 * /wa-media/…) and its link filled in. Used by New broadcast, Live chat and Automations;
 * `upload` is that screen's server action (each checks who may upload), `extra` its fields.
 */
export function MediaUpload({
  kind,
  upload: action,
  extra,
  hideLibrary,
  onUploaded,
}: {
  kind: HeaderKind;
  upload: (form: FormData) => Promise<MediaUploadResult>;
  extra?: Record<string, string>;
  /** The Media screen itself: no "choose a saved file". */
  hideLibrary?: boolean;
  onUploaded: (url: string, filename: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const word = kind === "IMAGE" ? "image" : kind === "VIDEO" ? "video" : "document";
  // WhatsApp → Media: files uploaded before, loaded when the box is first used.
  const [library, setLibrary] = useState<{ url: string; filename: string }[] | null>(null);
  const [picked, setPicked] = useState("");
  const loadLibrary = () => {
    if (library) return;
    setLibrary([]);
    pickableMedia(kind).then(setLibrary, () => setLibrary([]));
  };

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    setError(null);
    setDone(null);
    // Checked again on the server; this just saves a slow upload that would be refused.
    if (MEDIA_TYPES[file.type]?.kind !== kind) return setError(`This template needs: ${KIND_TEXT[kind]}.`);
    if (file.size > MAX_BYTES[kind]) return setError(`Too big: ${KIND_TEXT[kind]}. For bigger files, paste a public link below.`);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", kind);
      for (const [k, v] of Object.entries(extra ?? {})) form.append(k, v);
      const r = await action(form);
      if (r.ok) {
        onUploaded(r.url, r.filename);
        setDone(r.filename);
      } else setError(r.error);
    } catch {
      setError("Upload failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void upload(e.dataTransfer.files?.[0]);
        }}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-dashed p-4 transition ${
          dragging ? "border-[var(--brand)] bg-[var(--s-brand-soft)]" : "border-[var(--s-border-strong)]"
        }`}
      >
        <div>
          <p className="text-sm font-bold text-[var(--s-text)]">{busy ? `Uploading the ${word}…` : `Drop the ${word} here, or choose it from your computer`}</p>
          <p className="text-xs text-[var(--s-muted)]">{KIND_TEXT[kind]}</p>
        </div>
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="btn-secondary px-3 py-1.5 text-xs">
          {busy ? "Uploading…" : `Upload ${word}…`}
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept={acceptFor(kind)}
        className="hidden"
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {!hideLibrary && (
      <div className="mt-2" onPointerEnter={loadLibrary} onFocus={loadLibrary}>
        <Dropdown
          label={`Or choose a saved ${word} (WhatsApp → Media)`}
          variant="field"
          searchable
          value={picked}
          placeholder={library === null ? `Choose from Media…` : library.length ? `${library.length} saved` : `No saved ${word}s yet`}
          options={(library ?? []).map((m) => ({ value: m.url, label: m.filename }))}
          onChange={(url) => {
            setPicked(url);
            setError(null);
            setDone(null);
            const m = library?.find((x) => x.url === url);
            if (m) onUploaded(m.url, m.filename);
          }}
        />
      </div>
      )}
      {error && <p className="mt-1.5 text-xs font-bold text-[var(--s-late)]">{error}</p>}
      {done && <p className="mt-1.5 text-xs font-bold text-[var(--brand)]">Uploaded {done}: its link is filled in.</p>}
    </div>
  );
}
