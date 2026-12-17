"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setAutoAssign } from "@/app/admin/assign-actions";
import { useConfirm } from "@/components/ConfirmDialog";
import type { ActionState } from "@/lib/types";

/** On/off switch for automatic lead assignment (Automations → Lead routing). */
export function AutoAssignSwitch({ on }: { on: boolean }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionState>(null);

  async function toggle() {
    const next = !on;
    if (!next) {
      const ok = await confirm({
        title: "Stop assigning new leads automatically?",
        message: "New leads will wait in the Unassigned leads queue on the Clients page until an admin gives them to someone.",
        confirmLabel: "Switch off",
        danger: true,
      });
      if (!ok) return;
    }
    startTransition(async () => {
      setResult(await setAutoAssign(next));
      router.refresh();
    });
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-[var(--s-text)]">Assign new leads automatically</p>
          <p className="text-xs text-[var(--s-muted)]">{on ? "On · round-robin on each desk" : "Off · new leads wait in the Unassigned queue"}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Assign new leads automatically"
          onClick={toggle}
          disabled={pending}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${on ? "bg-[var(--brand)]" : "bg-zinc-300"}`}
        >
          <span className={`absolute top-1 left-1 size-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`} />
        </button>
      </div>
      {result && (
        <p role="status" className={`mt-2 text-xs font-bold ${result.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
          {result.ok ? result.message : result.error}
        </p>
      )}
      {dialog}
    </div>
  );
}
