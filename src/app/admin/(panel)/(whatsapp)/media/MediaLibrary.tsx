"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteMediaAction, uploadMediaAction } from "@/app/admin/media-actions";
import { useConfirm } from "@/components/ConfirmDialog";
import { MediaUpload } from "@/components/admin/MediaUpload";
import { formatDateTime } from "@/lib/format";
import type { HeaderKind } from "@/lib/broadcast-media";

export type MediaRow = { id: string; kind: HeaderKind; filename: string; size: number; url: string; by: string | null; createdAt: string };

const KINDS: { key: HeaderKind | "ALL"; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "IMAGE", label: "Images" },
  { key: "VIDEO", label: "Videos" },
  { key: "DOCUMENT", label: "Documents" },
];

const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function MediaLibrary({ items }: { items: MediaRow[] }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [filter, setFilter] = useState<HeaderKind | "ALL">("ALL");
  const [addKind, setAddKind] = useState<HeaderKind>("IMAGE");
  const [copied, setCopied] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const shown = filter === "ALL" ? items : items.filter((m) => m.kind === filter);

  const copy = async (m: MediaRow) => {
    try {
      await navigator.clipboard.writeText(m.url);
      setCopied(m.id);
      setTimeout(() => setCopied((c) => (c === m.id ? null : c)), 2000);
    } catch {
      setNotice({ ok: false, text: "Couldn't copy: select the link under the file and copy it." });
    }
  };

  const remove = async (m: MediaRow) => {
    const ok = await confirm({
      title: `Delete “${m.filename}”?`,
      message: "Its link stops working. Templates already sent keep showing it on people's phones, but resending or a broadcast that still uses this link would fail.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const r = await deleteMediaAction(m.id);
      setNotice(r.ok ? { ok: true, text: `Deleted ${m.filename}.` } : { ok: false, text: r.error ?? "Couldn't delete." });
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      {dialog}
      <section className="rounded-3xl bg-white p-5 shadow-[var(--s-shadow)]">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <p className="mr-2 text-sm font-extrabold">Upload</p>
          {KINDS.slice(1).map((k) => (
            <button
              key={k.key}
              type="button"
              aria-pressed={addKind === k.key}
              onClick={() => setAddKind(k.key as HeaderKind)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold ${addKind === k.key ? "bg-[var(--brand)] text-white" : "bg-[var(--s-seg)] text-[var(--s-muted)]"}`}
            >
              {k.label.replace(/s$/, "")}
            </button>
          ))}
        </div>
        <MediaUpload
          key={addKind}
          kind={addKind}
          upload={uploadMediaAction}
          hideLibrary
          onUploaded={(_, filename) => {
            setNotice({ ok: true, text: `Saved ${filename}.` });
            router.refresh();
          }}
        />
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex gap-0.5 rounded-2xl bg-[var(--s-seg)] p-1">
          {KINDS.map((k) => {
            const n = k.key === "ALL" ? items.length : items.filter((m) => m.kind === k.key).length;
            return (
              <button
                key={k.key}
                type="button"
                aria-pressed={filter === k.key}
                onClick={() => setFilter(k.key)}
                className={`rounded-xl px-4 py-2 text-sm font-bold ${filter === k.key ? "bg-white text-[var(--s-text)] shadow-[0_1px_3px_rgba(10,16,12,0.1)]" : "text-[var(--s-muted)]"}`}
              >
                {k.label} <span className="tabular-nums opacity-70">{n}</span>
              </button>
            );
          })}
        </div>
        {notice && (
          <p role="status" className={`text-sm font-semibold ${notice.ok ? "text-emerald-700" : "text-red-700"}`}>
            {notice.text}
          </p>
        )}
      </div>

      {shown.length ? (
        <div className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 ${pending ? "opacity-70" : ""}`}>
          {shown.map((m) => (
            <div key={m.id} className="flex flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-[var(--s-border)]">
              <a href={m.url} target="_blank" rel="noreferrer" className="relative grid aspect-video place-items-center overflow-hidden bg-[var(--s-seg)]">
                {m.kind === "IMAGE" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- uploaded WhatsApp header image
                  <img src={m.url} alt={m.filename} className="absolute inset-0 h-full w-full object-contain" loading="lazy" />
                ) : m.kind === "VIDEO" ? (
                  <video src={m.url} className="absolute inset-0 h-full w-full object-contain" preload="metadata" muted />
                ) : (
                  <span className="text-4xl" aria-hidden>
                    📄
                  </span>
                )}
              </a>
              <div className="flex flex-1 flex-col gap-2 p-4">
                <p className="truncate font-bold" title={m.filename}>
                  {m.filename}
                </p>
                <p className="text-xs text-[var(--s-muted)]">
                  {m.kind.toLowerCase()} · {size(m.size)} · {formatDateTime(m.createdAt)}
                  {m.by && <> · {m.by}</>}
                </p>
                <input readOnly value={m.url} onFocus={(e) => e.target.select()} aria-label="Link" className="w-full truncate rounded-lg bg-[var(--s-seg)] px-2 py-1 font-mono text-[11px] text-[var(--s-text-2)]" />
                <div className="mt-auto flex gap-1.5 pt-1">
                  <button type="button" onClick={() => copy(m)} className="btn-primary flex-1 px-3 text-xs">
                    {copied === m.id ? "Copied ✓" : "Copy link"}
                  </button>
                  <button type="button" onClick={() => remove(m)} disabled={pending} className="btn-ghost px-3 text-xs text-red-600">
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-3xl bg-white p-8 text-center text-sm text-[var(--s-muted)] ring-1 ring-[var(--s-border)]">
          No {filter === "ALL" ? "files" : KINDS.find((k) => k.key === filter)!.label.toLowerCase()} yet. Upload one above, or in New broadcast / Live chat.
        </div>
      )}
    </div>
  );
}
