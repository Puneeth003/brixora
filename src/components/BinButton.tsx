"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { binOptions, useConfirm } from "@/components/ConfirmDialog";

type Result = { ok: boolean; message?: string; error?: string } | null | undefined | void;

/**
 * A "Move to bin" button for server pages: shows the typed "move to bin" pop-up, then runs
 * the (bound) server action and refreshes. Pass `redirectTo` to leave the page afterwards.
 */
export function BinButton({
  name,
  action,
  label = "Move to bin",
  extra,
  className = "text-xs font-bold text-[var(--s-late)] hover:underline disabled:opacity-50",
  redirectTo,
}: {
  /** What is being binned, shown in the pop-up title. */
  name: string;
  action: () => Promise<Result>;
  label?: string;
  extra?: React.ReactNode;
  className?: string;
  redirectTo?: string;
}) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={pending}
        className={className}
        onClick={async () => {
          if (!(await confirm(binOptions(name, extra)))) return;
          setError(null);
          start(async () => {
            const res = await action();
            if (res && !res.ok) {
              setError(res.error ?? "Couldn't move it to the bin.");
              return;
            }
            if (redirectTo) router.push(redirectTo);
            else router.refresh();
          });
        }}
      >
        {pending ? "Moving to bin…" : label}
      </button>
      {error && (
        <span role="alert" className="ml-2 text-xs font-semibold text-[var(--s-late)]">
          {error}
        </span>
      )}
      {dialog}
    </>
  );
}
