"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { compressImage } from "@/lib/compress";
import { deleteLeadFile, uploadLeadFile } from "@/app/admin/file-actions";

// Upload (button or drop) and delete controls for the Files card on a lead.

const MAX_BYTES = 7 * 1024 * 1024;
const ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,application/pdf,image/jpeg,image/png,image/webp";

export function LeadFileUpload({ clientId }: { clientId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [, startTransition] = useTransition();

  async function upload(list: FileList | File[] | null) {
    const files = list ? Array.from(list) : [];
    if (!files.length || busy) return;
    setErrors([]);
    const failed: string[] = [];
    let uploaded = 0;
    for (const [i, original] of files.entries()) {
      setBusy(files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : "Uploading…");
      try {
        // Big photos are shrunk in the browser first; everything else goes as it is.
        const f = original.size > MAX_BYTES && original.type.startsWith("image/") ? await compressImage(original) : original;
        if (f.size > MAX_BYTES) {
          failed.push(`${original.name}: larger than 7 MB.`);
          continue;
        }
        const fd = new FormData();
        fd.set("client_id", clientId);
        fd.set("file", f);
        const res = await uploadLeadFile(fd);
        if (res?.ok) uploaded++;
        else failed.push(`${original.name}: ${res?.error ?? "upload failed."}`);
      } catch (e) {
        failed.push(`${original.name}: ${e instanceof Error ? e.message : "upload failed."}`);
      }
    }
    setBusy(null);
    setErrors(failed);
    if (uploaded) startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-2">
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void upload(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center gap-1 rounded-2xl border border-dashed px-4 py-4 text-center text-sm transition-colors ${
          over ? "border-[var(--brand)] bg-[var(--s-brand-soft)]" : "border-[var(--s-border-strong)] hover:border-[var(--brand)]"
        } ${busy ? "pointer-events-none opacity-70" : ""}`}
      >
        <span className="font-bold text-[var(--s-text)]">{busy ?? "Add files"}</span>
        {!busy && <span className="text-xs text-[var(--s-muted)]">Drop here or tap to choose · PDF, photos, Word, Excel · up to 7 MB each</span>}
        <input
          type="file"
          multiple
          accept={ACCEPT}
          className="sr-only"
          disabled={Boolean(busy)}
          onChange={(e) => {
            void upload(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {errors.map((m) => (
        <p key={m} className="text-sm font-semibold text-[var(--s-late)]">
          {m}
        </p>
      ))}
    </div>
  );
}

export function DeleteFileButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={pending}
        aria-label={`Delete ${name}`}
        title={error ?? "Delete"}
        onClick={async () => {
          if (!(await confirm({ title: "Delete this file?", message: name, confirmLabel: "Delete", danger: true }))) return;
          start(async () => {
            const res = await deleteLeadFile(id);
            setError(res && !res.ok ? (res.error ?? "Couldn't delete.") : null);
            router.refresh();
          });
        }}
        className={`grid size-8 shrink-0 place-items-center rounded-lg hover:bg-[color-mix(in_srgb,var(--s-late)_9%,#fff)] hover:text-[var(--s-late)] disabled:opacity-50 ${
          error ? "text-[var(--s-late)]" : "text-[var(--s-muted)]"
        }`}
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4.5 7h15M10 11v6M14 11v6M6 7l1 12.5h10L18 7M9.5 7V4.5h5V7" />
        </svg>
      </button>
      {dialog}
    </>
  );
}
