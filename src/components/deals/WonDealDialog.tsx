"use client";

import { useEffect, useRef, useState } from "react";
import { wonDealSetup, type WonDealSetup } from "@/app/admin/deal-actions";
import { DealForm } from "./DealForm";

// The "Won" pop-up. When an admin moves a lead to Won, its deal is recorded first: deal
// value, brokerage fee and who gets what, pre-filled from the lead, its listing and the
// standard commission (Settings → Commission), all editable. Saving records the deal in
// Deals as "Commission pending" and moves the lead to Won (saveWonDeal); an admin closes it
// once the shares are final, then marks each person paid. Cancel leaves the lead as it was.

export function WonDealDialog({ clientId, onClose }: { clientId: string | null; onClose: (saved: string | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [setup, setSetup] = useState<WonDealSetup | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const open = clientId !== null;

  if (loadedFor !== clientId) {
    setLoadedFor(clientId);
    setSetup(null);
  }

  useEffect(() => {
    if (!clientId) return;
    let live = true;
    wonDealSetup(clientId)
      .then((s) => live && setSetup(s))
      .catch(() => live && setSetup({ ok: false, error: "Couldn't load the deal. Check your connection and try again." }));
    return () => {
      live = false;
    };
  }, [clientId]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose(null);
      }}
      aria-labelledby="won-deal-title"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(48rem,calc(100vw-2rem))] overflow-y-auto rounded-3xl bg-transparent p-0 backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      {open && (
        <div className="rounded-3xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-2xl animate-[dropdown-in_120ms_ease-out] sm:p-7">
          <div className="mb-5 flex items-start gap-3">
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-600">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" />
              </svg>
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="won-deal-title" className="text-lg font-extrabold tracking-tight">
                Deal done{setup?.ok ? `: ${setup.clientName}` : ""}
              </h2>
              <p className="mt-0.5 text-sm text-zinc-600">
                Check the deal value, the brokerage fee and who gets commission. Saving marks the lead Won and puts the deal in Deals as commission pending.
              </p>
            </div>
            <button type="button" onClick={() => onClose(null)} aria-label="Close" className="grid size-9 place-items-center rounded-xl text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
              ×
            </button>
          </div>

          {!setup && <p className="py-10 text-center text-sm font-semibold text-zinc-500">Loading the deal…</p>}
          {setup && !setup.ok && (
            <div className="space-y-4">
              <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
                {setup.error}
              </p>
              <button type="button" className="btn-secondary px-4" onClick={() => onClose(null)}>
                Close
              </button>
            </div>
          )}
          {setup?.ok && (
            <DealForm
              initial={setup.initial}
              clients={[]}
              listings={setup.listings}
              agents={setup.agents}
              partners={setup.partners}
              defaults={setup.defaults}
              won={{ clientName: setup.clientName, onCancel: () => onClose(null), onDone: (message) => onClose(message) }}
            />
          )}
        </div>
      )}
    </dialog>
  );
}
