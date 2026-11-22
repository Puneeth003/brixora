"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { saveClientCustomFields } from "@/app/admin/stage-actions";
import { FIELDS_SHOWN_INPUT } from "@/lib/lead-fields-shared";
import type { ActionState, CustomFieldValue } from "@/lib/types";
import { FieldInput, type FieldDef } from "./FieldInput";

/** View / edit the lead's custom fields (CustomFieldsPanel). */
export function CustomFieldsEditor({
  clientId,
  rows,
  values,
  settingsHref,
}: {
  clientId: string;
  rows: { field: FieldDef; display: string }[];
  values: Record<string, CustomFieldValue>;
  settingsHref: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await saveClientCustomFields(prev, fd);
    // Back to the read view once saved (the page re-renders with the new values).
    if (res?.ok) setEditing(false);
    return res;
  }, null);
  const idPrefix = useId();

  if (!editing) {
    return (
      <>
        <dl className="divide-y divide-[var(--s-border)] text-sm">
          {rows.map(({ field, display }) => (
            <div key={field.field_key} className="flex items-start justify-between gap-3 py-2 first:pt-0">
              <dt className="shrink-0 text-[var(--s-muted)]">
                {field.label}
                {field.is_required && !display && <span className="ml-1 text-xs font-bold text-amber-700">required</span>}
              </dt>
              <dd className={`min-w-0 text-right font-semibold break-words whitespace-pre-line ${display ? "text-[var(--s-text)]" : "text-[var(--s-faint,var(--s-muted))]"}`}>{display || "—"}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={() => setEditing(true)}>
            Edit details
          </button>
          {state?.ok && <span className="text-xs font-bold text-[var(--brand)]">{state.message}</span>}
          {settingsHref && (
            <Link href={settingsHref} className="ml-auto text-xs font-bold text-[var(--s-muted)] hover:text-[var(--brand)]">
              Manage fields
            </Link>
          )}
        </div>
      </>
    );
  }

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="client_id" value={clientId} />
      <input type="hidden" name={FIELDS_SHOWN_INPUT} value={rows.map((r) => r.field.field_key).join(",")} />
      <div className="grid gap-3">
        {rows.map(({ field }) => (
          <FieldInput key={field.field_key} field={field} value={values[field.field_key]} idPrefix={idPrefix} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary px-4 py-2 text-sm" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" className="text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]" onClick={() => setEditing(false)}>
          Cancel
        </button>
        {state && !state.ok && <p className="text-xs font-bold text-[var(--s-late)]">{state.error}</p>}
      </div>
    </form>
  );
}
