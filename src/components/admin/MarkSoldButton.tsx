"use client";

import { useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";

/** "Mark sold" ("Mark rented out" for a rental) can't be undone and messages the owner, so it asks first. */
export function MarkSoldButton({ action, reference, rent = false }: { action: () => Promise<void>; reference: string; rent?: boolean }) {
  const done = rent ? "rented out" : "sold";
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  return (
    <>
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        onClick={async () => {
          const ok = await confirm({
            title: `Mark ${reference} as ${done}?`,
            message: "The listing comes off the website for good, open visits are cancelled and the owner gets a WhatsApp message. This can't be undone.",
            confirmLabel: `Mark ${done}`,
            danger: true,
          });
          if (ok) start(() => action());
        }}
      >
        {pending ? `Marking ${done}…` : `Mark ${done}`}
      </button>
      {dialog}
    </>
  );
}
