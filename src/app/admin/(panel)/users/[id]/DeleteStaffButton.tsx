"use client";

import { useState, useTransition } from "react";
import { binOptions, useConfirm } from "@/components/ConfirmDialog";
import { binStaff } from "../../../crm-actions";

/** "Move to bin" for a staff or partner account, behind the typed "move to bin" pop-up. */
export function DeleteStaffButton({ userId, name, leads, deals }: { userId: string; name: string; leads: number; deals: number }) {
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    const ok = await confirm(
      binOptions(
        name,
        <div className="space-y-2">
          <p>They are signed out and can&apos;t sign in while it is in the bin. If it is deleted for good:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{leads ? `${leads} lead${leads === 1 ? "" : "s"} assigned to them will become unassigned.` : "No leads are assigned to them."}</li>
            <li>{deals ? `${deals} deal${deals === 1 ? "" : "s"} will keep their record without the name.` : "No deals are linked to them."}</li>
            <li>Notes, visits and history they added stay, without their name.</li>
          </ul>
        </div>,
      ),
    );
    if (!ok) return;
    setError(null);
    start(async () => {
      const res = await binStaff(userId);
      if (res && !res.ok) setError(res.error);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className="rounded-xl bg-red-600 px-3.5 py-2 text-sm font-bold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
      >
        {pending ? "Moving to bin…" : "Move to bin"}
      </button>
      {error && (
        <p role="alert" className="mt-2 w-full text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      {dialog}
    </>
  );
}
