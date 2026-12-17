"use client";

import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { deleteStaffPermanently } from "../../../crm-actions";

/** "Delete permanently" for a deactivated staff account, behind a designed confirm. */
export function DeleteStaffButton({ userId, name, leads, deals }: { userId: string; name: string; leads: number; deals: number }) {
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    const ok = await confirm({
      title: `Delete ${name} permanently?`,
      message: (
        <div className="space-y-2">
          <p>This can&apos;t be undone. Their account, sign-in and invite links are removed.</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{leads ? `${leads} lead${leads === 1 ? "" : "s"} assigned to them will become unassigned.` : "No leads are assigned to them."}</li>
            <li>{deals ? `${deals} deal${deals === 1 ? "" : "s"} will keep their record without the agent's name.` : "No deals are linked to them."}</li>
            <li>Notes, visits and history they added stay, without their name. The activity log is kept.</li>
          </ul>
        </div>
      ),
      confirmLabel: "Delete permanently",
      danger: true,
    });
    if (!ok) return;
    setError(null);
    start(async () => {
      const res = await deleteStaffPermanently(userId);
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
        {pending ? "Deleting…" : "Delete permanently"}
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
