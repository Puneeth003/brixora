"use client";

import { useRef, useState } from "react";
import { uploadBroadcastMedia } from "@/app/admin/broadcast-actions";
import { KIND_TEXT, MAX_BYTES, MEDIA_TYPES, acceptFor, type HeaderKind } from "@/lib/broadcast-media";

/** Header image / video / document: drop or choose a file; it's stored and its public link filled in. */
export function MediaUpload({ kind, onUploaded }: { kind: HeaderKind; onUploaded: (url: string, filename: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const word = kind === "IMAGE" ? "image" : kind === "VIDEO" ? "video" : "document";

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
      const r = await uploadBroadcastMedia(form);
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
      {error && <p className="mt-1.5 text-xs font-bold text-[var(--s-late)]">{error}</p>}
      {done && <p className="mt-1.5 text-xs font-bold text-[var(--brand)]">Uploaded {done}: its link is filled in below.</p>}
    </div>
  );
}
