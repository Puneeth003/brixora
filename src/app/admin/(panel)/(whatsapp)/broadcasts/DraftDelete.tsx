"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteBroadcastDraft } from "@/app/admin/broadcast-actions";
import { useConfirm } from "@/components/ConfirmDialog";

/** Broadcasts → Drafts: the Delete button on one draft. */
export function DraftDelete({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  async function onDelete() {
    const ok = await confirm({
      title: "Delete this draft?",
      message: `"${name || "Untitled broadcast"}" and everything entered in it will be removed. Nothing has been sent from it.`,
      confirmLabel: "Delete draft",
      danger: true,
    });
    if (!ok) return;
    setError(null);
    start(async () => {
      try {
        const res = await deleteBroadcastDraft(id);
        if (res?.ok) router.refresh();
        else setError(res?.error ?? "Couldn't delete the draft.");
      } catch {
        setError("Couldn't delete the draft. Check your connection and try again.");
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={onDelete}
        disabled={pending}
        className="rounded-full px-3 py-1.5 text-xs font-bold text-[var(--s-late)] hover:bg-[color-mix(in_srgb,var(--s-late)_8%,transparent)] disabled:opacity-50"
      >
        {pending ? "Deleting…" : "Delete"}
      </button>
      {error && <span className="block text-xs font-semibold text-[var(--s-late)]">{error}</span>}
      {dialog}
    </>
  );
}
