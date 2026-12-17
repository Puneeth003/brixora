"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { deleteBinItemForGood, emptyBin, restoreBinItem } from "@/app/admin/bin-actions";
import type { ActionState } from "@/lib/types";

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<ActionState>(null);
  const run = (fn: () => Promise<ActionState>) =>
    start(async () => {
      setState(await fn());
      router.refresh();
    });
  return { pending, state, run };
}

function Msg({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <span role={state.ok ? "status" : "alert"} className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
      {state.ok ? state.message : state.error}
    </span>
  );
}

/** Restore / Delete for good on one bin row (admins only). */
export function BinRowActions({ id, label }: { id: string; label: string }) {
  const [confirm, dialog] = useConfirm();
  const { pending, state, run } = useRun();
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Msg state={state && !state.ok ? state : null} />
      <button type="button" disabled={pending} onClick={() => run(() => restoreBinItem(id))} className="btn-secondary px-3 py-1.5 text-xs">
        Restore
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          const ok = await confirm({
            title: `Delete “${label}” for good?`,
            message: "This can't be undone. It and anything attached to it are removed now instead of after 30 days.",
            confirmLabel: "Delete for good",
            danger: true,
            typeToConfirm: "delete",
          });
          if (ok) run(() => deleteBinItemForGood(id));
        }}
        className="rounded-xl px-3 py-1.5 text-xs font-bold text-[var(--s-late)] hover:bg-red-50 disabled:opacity-50"
      >
        Delete for good
      </button>
      {dialog}
    </div>
  );
}

/** Empty the bin (or the open tab's kinds) for good. */
export function EmptyBinButton({ kinds, what, count }: { kinds: string[] | null; what: string; count: number }) {
  const [confirm, dialog] = useConfirm();
  const { pending, state, run } = useRun();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Msg state={state} />
      <button
        type="button"
        disabled={pending || !count}
        onClick={async () => {
          const ok = await confirm({
            title: `Delete ${count} ${what} for good?`,
            message: "This can't be undone. Everything listed here is removed now instead of after 30 days.",
            confirmLabel: "Empty the bin",
            danger: true,
            typeToConfirm: "delete",
          });
          if (ok) run(() => emptyBin(kinds));
        }}
        className="btn-danger px-4 text-sm disabled:opacity-50"
      >
        {pending ? "Deleting…" : "Empty the bin"}
      </button>
      {dialog}
    </div>
  );
}
