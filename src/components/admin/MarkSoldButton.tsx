"use client";

import { useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";

/** "Mark sold" can't be undone and messages the owner, so it asks first. */
export function MarkSoldButton({ action, reference }: { action: () => Promise<void>; reference: string }) {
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
            title: `Mark ${reference} as sold?`,
            message: "The listing comes off the website for good, open visits are cancelled and the owner gets a WhatsApp message. This can't be undone.",
            confirmLabel: "Mark sold",
            danger: true,
          });
          if (ok) start(() => action());
        }}
      >
        {pending ? "Marking sold…" : "Mark sold"}
      </button>
      {dialog}
    </>
  );
}
