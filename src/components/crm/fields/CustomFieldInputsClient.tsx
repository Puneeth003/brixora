"use client";

import { useId } from "react";
import { fieldsOnDesk, FIELDS_SHOWN_INPUT } from "@/lib/lead-fields-shared";
import type { Desk } from "@/lib/desks";
import type { CustomFieldValue } from "@/lib/types";
import { useClientFormDesk } from "./desk-context";
import { FieldInput, type FieldDef } from "./FieldInput";

/** The custom field inputs of the form's current desk (see CustomFieldInputs). */
export function CustomFieldInputsClient({ desk, values, fields }: { desk: Desk | null; values: Record<string, CustomFieldValue>; fields: FieldDef[] }) {
  const formDesk = useClientFormDesk();
  const idPrefix = useId();
  const shown = fieldsOnDesk(fields, formDesk ?? desk);
  return (
    <>
      <input type="hidden" name={FIELDS_SHOWN_INPUT} value={shown.map((f) => f.field_key).join(",")} />
      {shown.length > 0 && (
        <>
          <p className="mt-2 border-t border-[var(--s-border)] pt-4 text-[11px] font-extrabold tracking-[0.08em] text-[var(--s-muted)] uppercase sm:col-span-2">More details</p>
          {shown.map((f) => (
            <FieldInput key={f.field_key} field={f} value={values[f.field_key]} idPrefix={idPrefix} />
          ))}
        </>
      )}
    </>
  );
}
