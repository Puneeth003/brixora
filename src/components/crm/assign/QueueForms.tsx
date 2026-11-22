"use client";

import { useActionState, useState } from "react";
import { assignFromQueue, retryAutoAssign } from "@/app/admin/assign-actions";
import { Dropdown, type DropdownOption } from "@/components/Dropdown";
import type { Desk } from "@/lib/desks";

// Client forms for the Unassigned leads queue (feature: assign).

/** Pick a person and assign one lead to them. */
export function QueueAssignForm({ clientId, options }: { clientId: string; options: DropdownOption[] }) {
  const [state, action, pending] = useActionState(assignFromQueue, null);
  const [agent, setAgent] = useState("");
  return (
    <form action={action} className="flex flex-col gap-1 sm:items-end">
      <input type="hidden" name="client_id" value={clientId} />
      <div className="flex items-center gap-2">
        <Dropdown
          name="agent_id"
          label="Assign to"
          placeholder="Choose…"
          options={options}
          value={agent}
          onChange={setAgent}
          searchable={options.length > 8}
          className="min-w-0 flex-1 sm:w-52 sm:flex-none"
        />
        <button className="btn-primary shrink-0 px-4" disabled={pending || !agent}>
          {pending ? "Assigning…" : "Assign"}
        </button>
      </div>
      {state && !state.ok && (
        <p role="alert" className="text-xs font-bold text-[var(--s-late)]">
          {state.error}
        </p>
      )}
    </form>
  );
}

/** Run the desk round-robin again for every waiting lead. */
export function RetryAutoAssignButton({ desk }: { desk: Desk | null }) {
  const [state, action, pending] = useActionState(retryAutoAssign, null);
  return (
    <form action={action} className="flex flex-col items-start gap-1 sm:items-end">
      <input type="hidden" name="desk" value={desk ?? ""} />
      <button className="btn-secondary px-4" disabled={pending}>
        {pending ? "Assigning…" : "Try auto-assign again"}
      </button>
      {state && (
        <p role="status" className={`max-w-xs text-xs font-bold sm:text-right ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
          {state.ok ? state.message : state.error}
        </p>
      )}
    </form>
  );
}
