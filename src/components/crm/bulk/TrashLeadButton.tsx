"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { trashClient } from "@/app/admin/trash-actions";

/** The client part of TrashClientButton: confirm, move to Trash, back to the list. */
export function TrashLeadButton({ clientId, name }: { clientId: string; name: string }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    const ok = await confirm({
      title: `Move ${name} to Trash?`,
      message: "The lead leaves every list and stops getting follow-ups. An admin can restore it from Trash within 30 days, after that it is deleted for good.",
      confirmLabel: "Move to Trash",
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const res = await trashClient(clientId);
      if (res?.ok) router.push("/admin/clients");
      else setError(res?.error ?? "Could not move this lead to Trash.");
    });
  }

  return (
    <div className="px-1">
      <button type="button" onClick={onClick} disabled={pending} className="inline-flex items-center gap-2 text-sm font-bold text-[var(--s-late)] hover:underline disabled:opacity-60">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
        </svg>
        {pending ? "Moving to Trash…" : "Move to Trash"}
      </button>
      {error && (
        <p role="alert" className="mt-1 text-xs font-semibold text-[var(--s-late)]">
          {error}
        </p>
      )}
      {dialog}
    </div>
  );
}
