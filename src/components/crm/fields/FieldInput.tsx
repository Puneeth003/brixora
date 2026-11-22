"use client";

import { Dropdown } from "@/components/Dropdown";
import { DatePicker } from "@/components/DatePicker";
import { FIELD_TEXT_MAX, FIELD_TEXTAREA_MAX, fieldInputName } from "@/lib/lead-fields-shared";
import type { CustomFieldValue, LeadCustomField } from "@/lib/types";

// One custom field as a form input, named cf_<field_key> (parseCustomFields /
// parseFieldValue read it). Custom controls only: Dropdown, DatePicker and a styled tick.

export type FieldDef = Pick<LeadCustomField, "id" | "desk" | "field_key" | "label" | "field_type" | "options_json" | "is_required">;

export function FieldInput({ field, value, idPrefix }: { field: FieldDef; value: CustomFieldValue | undefined; idPrefix: string }) {
  const name = fieldInputName(field.field_key);
  const id = `${idPrefix}-${field.field_key}`;
  const str = value === null || value === undefined ? "" : String(value);
  const label = (
    <label htmlFor={id} className="label">
      {field.label}
      {field.is_required && (
        <span className="ml-0.5 text-[var(--s-late)]" aria-label="required">
          *
        </span>
      )}
    </label>
  );

  switch (field.field_type) {
    case "checkbox":
      return (
        <label htmlFor={id} className="flex cursor-pointer items-center gap-2.5 self-end rounded-xl py-2.5 text-sm font-semibold text-[var(--s-text-2)]">
          <input id={id} type="checkbox" name={name} value="1" defaultChecked={value === true} className="peer sr-only" />
          <span
            aria-hidden
            className="grid size-5 shrink-0 place-items-center rounded-md border-2 border-[var(--s-border-strong)] text-[11px] font-extrabold text-transparent transition peer-checked:border-[var(--brand)] peer-checked:bg-[var(--brand)] peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--brand)]"
          >
            ✓
          </span>
          {field.label}
          {field.is_required && <span className="text-[var(--s-late)]">*</span>}
        </label>
      );
    case "select":
      return (
        <div>
          {label}
          <Dropdown
            id={id}
            variant="field"
            name={name}
            label={field.label}
            defaultValue={str}
            required={field.is_required}
            options={[{ value: "", label: "—" }, ...(field.options_json ?? []).map((o) => ({ value: o, label: o }))]}
            searchable={(field.options_json?.length ?? 0) > 8}
          />
        </div>
      );
    case "date":
      return (
        <div>
          {label}
          <DatePicker id={id} name={name} defaultValue={/^\d{4}-\d{2}-\d{2}$/.test(str) ? str : ""} required={field.is_required} />
        </div>
      );
    case "number":
      return (
        <div>
          {label}
          <input id={id} name={name} inputMode="decimal" defaultValue={str} required={field.is_required} className="input" pattern="-?[0-9,.\s]*" />
        </div>
      );
    case "textarea":
      return (
        <div className="sm:col-span-2">
          {label}
          <textarea id={id} name={name} rows={3} defaultValue={str} required={field.is_required} maxLength={FIELD_TEXTAREA_MAX} className="input" />
        </div>
      );
    default:
      return (
        <div>
          {label}
          <input id={id} name={name} defaultValue={str} required={field.is_required} maxLength={FIELD_TEXT_MAX} className="input" />
        </div>
      );
  }
}
