"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useConfirm } from "@/components/ConfirmDialog";
import { endShortlist } from "@/app/admin/shortlist-actions";
import { formatDate, formatDateTime } from "@/lib/format";
import { ShareLink } from "./ShareLink";
import type { ShortlistSummary } from "@/lib/lead-shortlist";

// Shortlists already made for this client: sent or not, opened or not, and which
// listings on each were looked at.

export function PastShortlists({ client, lists }: { client: { id: string; name: string; phone: string }; lists: (ShortlistSummary & { message: string })[] }) {
  const [confirm, dialog] = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  async function turnOff(id: string) {
    const ok = await confirm({
      title: "Turn off this link?",
      message: `${client.name.split(/\s+/)[0]} will see "This shortlist has ended" if they open it. You can always make a new one.`,
      confirmLabel: "Turn off link",
      danger: true,
    });
    if (!ok) return;
    setBusy(id);
    start(async () => {
      await endShortlist(id);
      setBusy(null);
    });
  }

  return (
    <ul className="space-y-3">
      {dialog}
      {lists.map((s) => {
        const viewed = s.items.filter((i) => i.views > 0).length;
        return (
          <li key={s.id} className="space-y-2.5 rounded-2xl border border-[var(--s-border)] p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-bold text-[var(--s-text)]">{s.title || "Shortlist"}</p>
                <p className="text-xs text-[var(--s-muted)]">
                  {formatDate(s.createdAt)}
                  {s.creatorName ? ` · by ${s.creatorName}` : ""} · {s.items.length} listing{s.items.length === 1 ? "" : "s"}
                </p>
              </div>
              <Status s={s} />
            </div>

            <p className="text-xs text-[var(--s-text-2)]">
              {s.sentAt ? `Sent ${formatDateTime(s.sentAt)}` : "Not sent yet"}
              {s.firstViewedAt && ` · first opened ${formatDateTime(s.firstViewedAt)}`}
              {s.opens > 1 && ` · opened ${s.opens} times`}
              {s.lastViewedAt && s.opens > 1 && `, last ${formatDateTime(s.lastViewedAt)}`}
            </p>

            <ul className="space-y-1">
              {s.items.map((i) => (
                <li key={i.id} className="flex items-center gap-2 rounded-xl bg-[var(--s-bg)] px-3 py-1.5">
                  <span
                    aria-hidden
                    title={i.views ? "Viewed" : "Not viewed"}
                    className={`h-2 w-2 shrink-0 rounded-full ${i.views ? "bg-[var(--brand)]" : "bg-[var(--s-border)]"}`}
                  />
                  <Link href={`/properties/${i.reference_no}`} target="_blank" className="font-mono text-xs font-bold text-[var(--brand)] hover:underline">
                    {i.reference_no}
                  </Link>
                  <span className="min-w-0 flex-1 truncate text-[var(--s-text-2)]">{i.title}</span>
                  {!i.live && <span className="badge shrink-0 bg-[var(--s-seg)] text-[var(--s-muted)]">Not live</span>}
                  <span className="shrink-0 text-xs font-semibold text-[var(--s-muted)]">
                    {i.views ? `Viewed${i.views > 1 ? ` ×${i.views}` : ""}` : "Not viewed"}
                  </span>
                </li>
              ))}
            </ul>
            {s.firstViewedAt && (
              <p className="text-xs text-[var(--s-muted)]">
                {viewed ? `Opened ${viewed} of ${s.items.length} listing${s.items.length === 1 ? "" : "s"}.` : "Opened the list, but no listing yet."}
              </p>
            )}

            {!s.expired ? (
              <div className="flex flex-wrap items-end justify-between gap-2 border-t border-[var(--s-border)] pt-2.5">
                <ShareLink shortlistId={s.id} url={s.url} phone={client.phone} message={s.message} compact />
                <button
                  type="button"
                  onClick={() => turnOff(s.id)}
                  disabled={busy === s.id}
                  className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-late)] disabled:opacity-50"
                >
                  {busy === s.id ? "Turning off…" : "Turn off link"}
                </button>
              </div>
            ) : (
              <p className="border-t border-[var(--s-border)] pt-2.5 text-xs text-[var(--s-muted)]">Link ended {formatDate(s.expiresAt)}.</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Status({ s }: { s: ShortlistSummary }) {
  if (s.expired) return <span className="badge shrink-0 bg-[var(--s-seg)] text-[var(--s-muted)]">Ended</span>;
  if (s.firstViewedAt) return <span className="badge shrink-0 bg-[var(--s-brand-soft)] text-[var(--brand)]">Opened</span>;
  if (s.sentAt) return <span className="badge shrink-0 bg-amber-100 text-amber-800">Not opened</span>;
  return <span className="badge shrink-0 bg-[var(--s-seg)] text-[var(--s-text-2)]">Not sent</span>;
}
