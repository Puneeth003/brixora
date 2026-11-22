import type { Desk } from "./desks";
import type { CustomFieldType, CustomFieldValue, LeadCustomField } from "./types";

// Custom lead fields, the part client components may import (no database). The server
// side (reads lead_custom_fields, parses the client form) is src/lib/lead-fields.ts.

export const FIELD_TYPES: { value: CustomFieldType; label: string; hint: string }[] = [
  { value: "text", label: "Short text", hint: "One line, e.g. company name" },
  { value: "textarea", label: "Long text", hint: "Several lines, e.g. requirements in detail" },
  { value: "number", label: "Number", hint: "e.g. family size, car parks needed" },
  { value: "date", label: "Date", hint: "e.g. move-in date, loan approval date" },
  { value: "select", label: "Choice from a list", hint: "One option from a list you set" },
  { value: "checkbox", label: "Yes / no", hint: "A tick, e.g. home loan needed" },
];

export const fieldTypeLabel = (t: CustomFieldType) => FIELD_TYPES.find((f) => f.value === t)?.label ?? t;

/** Max lengths stored in custom_json. */
export const FIELD_TEXT_MAX = 250;
export const FIELD_TEXTAREA_MAX = 2000;
export const FIELD_OPTIONS_MAX = 40;

/** Form input name for a field (read by parseCustomFields). */
export const fieldInputName = (key: string) => `cf_${key}`;
/** Hidden input listing the field keys a form showed (unticked checkboxes send nothing). */
export const FIELDS_SHOWN_INPUT = "cf__shown";

/** Fields that apply to a desk (desk null on the field = every desk). */
export function fieldsOnDesk<T extends Pick<LeadCustomField, "desk">>(fields: T[], desk: Desk | null) {
  return fields.filter((f) => f.desk === null || f.desk === desk);
}

/** A new field key from a label: lowercase ascii slug, unique among `taken`. */
export function fieldKeyFrom(label: string, taken: string[]) {
  const base =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "field";
  const start = /^[a-z]/.test(base) ? base : `f_${base}`;
  let key = start;
  for (let i = 2; taken.includes(key); i++) key = `${start}_${i}`;
  return key;
}

/** True when a stored value counts as filled in. */
export function hasValue(v: CustomFieldValue | undefined) {
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return v.trim() !== "";
  return true;
}

/** A value as plain text (client page, CSV export). Checkbox → Yes / No; dates → 5 Mar 2026. */
export function formatFieldValue(field: Pick<LeadCustomField, "field_type">, v: CustomFieldValue | undefined) {
  if (!hasValue(v) && field.field_type !== "checkbox") return "";
  switch (field.field_type) {
    case "checkbox":
      return v === true || v === "1" || v === "true" ? "Yes" : v === false || v === "0" || v === "false" ? "No" : "";
    case "number":
      return typeof v === "number" ? v.toLocaleString("en-IN") : String(v);
    case "date": {
      const s = String(v);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
      return new Date(`${s}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    }
    default:
      return String(v);
  }
}
