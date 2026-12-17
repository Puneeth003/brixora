"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { stopAutomationRun } from "@/app/admin/automation-actions";

/** Stops one lead's waiting journey (nothing more is sent to them by it). */
export function StopRunButton({ runId }: { runId: string }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const stop = async (e: React.MouseEvent) => {
    e.preventDefault();
    const ok = await confirm({ title: "Stop this lead's journey?", message: "The remaining steps won't run for this lead.", confirmLabel: "Stop", danger: true });
    if (!ok) return;
    start(async () => {
      const r = await stopAutomationRun(runId);
      if (!r.ok) setError(r.error);
      router.refresh();
    });
  };
  return (
    <>
      {dialog}
      {error && <span className="text-xs font-semibold text-red-600">{error}</span>}
      <button type="button" onClick={stop} disabled={pending} className="btn-ghost px-3 text-xs text-red-600">
        {pending ? "Stopping…" : "Stop"}
      </button>
    </>
  );
}
