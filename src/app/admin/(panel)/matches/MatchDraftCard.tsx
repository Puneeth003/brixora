"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, useTransition } from "react";
import { dismissMatchDraft, sendMatchDraft } from "@/app/admin/match-actions";
import { useConfirm } from "@/components/ConfirmDialog";
import { displayPhone, formatPrice } from "@/lib/format";

export type DraftView = {
  id: string;
  kind: "new_lead" | "new_listing" | "more";
  createdAt: string;
  client: { id: string; name: string; phone: string; owner_name: string | null; requirement: string | null };
  listings: { id: string; reference_no: string; title: string; price: number; listing_type: "sale" | "rent"; locality: string; bedrooms: number | null; img: string | null }[];
};

const KIND: Record<DraftView["kind"], string> = {
  new_lead: "New lead",
  new_listing: "New listing suits them",
  more: "Asked for more options",
};

function ago(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

export function MatchDraftCard({ draft }: { draft: DraftView }) {
  const [kept, setKept] = useState<Set<string>>(() => new Set(draft.listings.map((l) => l.id)));
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string; waLink?: string } | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const done = result?.ok;

  const toggle = (id: string) =>
    setKept((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const send = () =>
    start(async () => {
      const res = await sendMatchDraft(draft.id, [...kept]);
      if (!res.ok) setResult({ ok: false, text: res.error });
      else if (res.sent === "manual") {
        setResult({ ok: true, text: res.message, waLink: res.waLink });
        window.open(res.waLink, "_blank", "noopener");
      } else setResult({ ok: true, text: res.message });
    });

  const dismiss = async () => {
    const yes = await confirm({ title: "Dismiss these matches?", message: `Nothing is sent to ${draft.client.name}.`, confirmLabel: "Dismiss" });
    if (!yes) return;
    start(async () => {
      const res = await dismissMatchDraft(draft.id);
      setResult(res.ok ? { ok: true, text: "Dismissed." } : { ok: false, text: res.error ?? "Couldn't dismiss." });
    });
  };

  return (
    <li className={`rounded-[24px] bg-white p-4 shadow-[var(--s-shadow)] sm:p-5 ${done ? "opacity-60" : ""}`}>
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-bold">
            <Link href={`/admin/clients/${draft.client.id}`} className="hover:underline">
              {draft.client.name}
            </Link>
            <span className="badge bg-[var(--s-brand-soft)] text-[var(--brand)]">{KIND[draft.kind]}</span>
          </p>
          <p className="text-sm text-[var(--s-muted)]">
            {displayPhone(draft.client.phone)}
            {draft.client.requirement ? ` · wants ${draft.client.requirement}` : ""}
            {` · ${draft.client.owner_name ? `Owner: ${draft.client.owner_name}` : "Unassigned"} · ${ago(draft.createdAt)}`}
          </p>
        </div>
        {!done && (
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={dismiss} disabled={pending} className="btn-secondary px-4 py-2 text-sm">
              Dismiss
            </button>
            <button type="button" onClick={send} disabled={pending || !kept.size} className="btn-primary px-4 py-2 text-sm">
              {pending ? "Sending…" : `Send ${kept.size} on WhatsApp`}
            </button>
          </div>
        )}
      </div>

      {draft.listings.length ? (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {draft.listings.map((l) => {
            const on = kept.has(l.id);
            return (
              <li key={l.id}>
                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-2xl p-2 ring-1 transition ${on ? "bg-white ring-[var(--brand)]" : "bg-[var(--s-seg)] opacity-60 ring-transparent"}`}
                >
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(l.id)} disabled={done || pending} />
                  <span
                    aria-hidden
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-md text-xs font-bold ${on ? "bg-[var(--brand)] text-white" : "bg-white ring-1 ring-[var(--s-line)]"}`}
                  >
                    {on ? "✓" : ""}
                  </span>
                  <span className="relative h-12 w-16 shrink-0 overflow-hidden rounded-xl bg-[var(--s-seg)]">
                    {l.img && <Image src={l.img} alt="" fill sizes="64px" className="object-cover" />}
                  </span>
                  <span className="min-w-0 text-sm">
                    <span className="block truncate font-semibold">{l.title}</span>
                    <span className="block truncate text-[var(--s-muted)]">
                      {formatPrice(l.price, l.listing_type)} · {l.locality} ·{" "}
                      <a href={`/properties/${l.reference_no}`} target="_blank" rel="noreferrer" className="underline" onClick={(e) => e.stopPropagation()}>
                        {l.reference_no}
                      </a>
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-[var(--s-muted)]">These listings are no longer live. Dismiss this draft.</p>
      )}

      {result && (
        <p role="status" className={`mt-3 text-sm font-semibold ${result.ok ? "text-emerald-700" : "text-red-600"}`}>
          {result.text}
          {result.waLink && (
            <>
              {" "}
              <a href={result.waLink} target="_blank" rel="noreferrer" className="underline">
                Open WhatsApp again
              </a>
            </>
          )}
        </p>
      )}
    </li>
  );
}
