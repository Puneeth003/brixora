"use client";

import { useEffect, useRef, useState } from "react";

const QUICK_REASONS = ["Bought / rented elsewhere", "Budget doesn't match", "Not reachable", "Plans on hold", "Chose another broker"];

/**
 * Asks why a lead was lost before a board card moves to a "lost" stage. Styled like the
 * confirm dialog (Esc or a click on the backdrop cancels).
 */
export function LostReasonDialog({
  open,
  name,
  stage,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  name: string;
  stage: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (open && shownFor !== name) {
    // A new lead: start with an empty reason.
    setShownFor(name);
    setReason("");
  }
  if (!open && shownFor !== null) setShownFor(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);

  const text = reason.trim();
  return (
    <dialog
      ref={ref}
      onClose={() => open && onCancel()}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      aria-labelledby="lost-title"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl bg-transparent p-0 backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text) onConfirm(text.slice(0, 255));
        }}
        className="rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-2xl animate-[dropdown-in_120ms_ease-out]"
      >
        <h3 id="lost-title" className="text-base font-extrabold tracking-tight">
          Move {name} to {stage}?
        </h3>
        <p className="mt-1.5 text-sm text-zinc-600">Say why this lead was lost. It goes on the lead&apos;s timeline and into the reports.</p>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {QUICK_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
              className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                reason === r ? "bg-[var(--brand)] text-white" : "bg-[var(--s-seg)] text-[var(--s-text-2)] hover:text-[var(--s-text)]"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        <label className="mt-3 block">
          <span className="sr-only">Reason</span>
          <input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={255}
            placeholder="Or type the reason"
            className="input"
          />
        </label>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="btn-secondary px-4 py-2 text-sm">
            Cancel
          </button>
          <button type="submit" disabled={!text} className="btn-primary px-4 py-2 text-sm disabled:opacity-50">
            Mark as lost
          </button>
        </div>
      </form>
    </dialog>
  );
}
