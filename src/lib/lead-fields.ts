import "server-only";
import { cache } from "react";
import { db } from "./db";
import type { Desk } from "./desks";
import {
  FIELD_TEXT_MAX,
  FIELD_TEXTAREA_MAX,
  FIELDS_SHOWN_INPUT,
  fieldInputName,
  fieldsOnDesk,
  hasValue,
} from "./lead-fields-shared";
import type { CustomFieldValue, LeadCustomField } from "./types";

// Custom lead fields per desk (Settings → Lead stages & fields → Fields). Definitions in
// lead_custom_fields (desk NULL = a field on every desk); values in clients.custom_json
// keyed by field_key. Keys never change once made, so values survive a rename.
//
//   * fieldsFor(desk): the active fields of a desk, ordered (every-desk fields included).
//     fieldsFor(null) = every active field on any desk (CSV export over all desks).
//   * parseCustomFields(formData, desk, current): the client form's inputs (cf_<key>),
//     validated and merged over the stored values.
//   * parseFieldValue(field, raw): one value (inline edit on the client page).

export * from "./lead-fields-shared";

type FieldRow = Omit<LeadCustomField, "options_json"> & { options_json: unknown };

function normalise(r: FieldRow): LeadCustomField {
  const options = Array.isArray(r.options_json) ? r.options_json.filter((o): o is string => typeof o === "string" && o.trim() !== "") : null;
  return { ...r, options_json: options };
}

/** Every field definition (active or hidden), ordered. Memoised per request. Empty if the table can't be read. */
export const allFieldDefs = cache(async (): Promise<LeadCustomField[]> => {
  try {
    const rows = await db.all<FieldRow>("SELECT * FROM lead_custom_fields ORDER BY position, id");
    return rows.map(normalise);
  } catch (err) {
    console.error("[lead-fields] read failed", err);
    return [];
  }
});

/** Active fields of a desk in order (fields for every desk included). desk null = every active field. */
export async function fieldsFor(desk: Desk | null): Promise<LeadCustomField[]> {
  const active = (await allFieldDefs()).filter((f) => f.is_active);
  return desk ? fieldsOnDesk(active, desk) : active;
}

export type CustomFieldParse = { ok: true; values: Record<string, CustomFieldValue> | undefined } | { ok: false; error: string };
export type FieldValueParse = { ok: true; value: CustomFieldValue } | { ok: false; error: string };

/**
 * One value from a form input. Empty → null (the key is removed). Checkbox: "1" / "on" →
 * true, anything else → false. Required fields must be filled in (a checkbox must be ticked).
 */
export function parseFieldValue(field: LeadCustomField, raw: FormDataEntryValue | null): FieldValueParse {
  const s = typeof raw === "string" ? raw.trim() : "";
  const missing = { ok: false as const, error: `${field.label} is required.` };
  switch (field.field_type) {
    case "checkbox": {
      const on = s === "1" || s === "on" || s === "true";
      if (field.is_required && !on) return { ok: false, error: `Tick “${field.label}”.` };
      return { ok: true, value: on };
    }
    case "number": {
      if (!s) return field.is_required ? missing : { ok: true, value: null };
      const n = Number(s.replace(/[,\s₹]/g, ""));
      if (!Number.isFinite(n) || Math.abs(n) > 1e13) return { ok: false, error: `${field.label} must be a number.` };
      return { ok: true, value: n };
    }
    case "date": {
      if (!s) return field.is_required ? missing : { ok: true, value: null };
      const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
      if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return { ok: false, error: `${field.label}: pick a valid date.` };
      return { ok: true, value: s };
    }
    case "select": {
      if (!s) return field.is_required ? missing : { ok: true, value: null };
      if (!(field.options_json ?? []).includes(s)) return { ok: false, error: `${field.label}: choose an option from the list.` };
      return { ok: true, value: s };
    }
    case "textarea":
    case "text": {
      if (!s) return field.is_required ? missing : { ok: true, value: null };
      const max = field.field_type === "textarea" ? FIELD_TEXTAREA_MAX : FIELD_TEXT_MAX;
      if (s.length > max) return { ok: false, error: `${field.label} is too long (up to ${max} characters).` };
      return { ok: true, value: s };
    }
  }
}

/**
 * Reads the client form's custom fields. Only the fields the form showed (listed in the
 * hidden cf__shown input) are read and validated; other stored values, including those of
 * another desk's fields, are kept. `values: undefined` = the form had no custom fields.
 */
export async function parseCustomFields(
  formData: FormData,
  desk: Desk,
  current: Record<string, CustomFieldValue> | null,
): Promise<CustomFieldParse> {
  if (!formData.has(FIELDS_SHOWN_INPUT)) return { ok: true, values: undefined };
  const shown = new Set(
    String(formData.get(FIELDS_SHOWN_INPUT) ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
  );
  const next: Record<string, CustomFieldValue> = { ...(current && typeof current === "object" ? current : {}) };
  let touched = false;
  for (const field of await fieldsFor(desk)) {
    if (!shown.has(field.field_key)) continue;
    touched = true;
    const parsed = parseFieldValue(field, formData.get(fieldInputName(field.field_key)));
    if (!parsed.ok) return parsed;
    if (field.field_type === "checkbox" ? parsed.value === true : hasValue(parsed.value)) next[field.field_key] = parsed.value;
    else delete next[field.field_key];
  }
  if (!touched) return { ok: true, values: undefined };
  return { ok: true, values: next };
}

/** Required fields of the desk that are empty in `values` (labels), for a "missing details" hint. */
export async function missingRequired(desk: Desk, values: Record<string, CustomFieldValue> | null) {
  return (await fieldsFor(desk)).filter((f) => f.is_required && (f.field_type === "checkbox" ? values?.[f.field_key] !== true : !hasValue(values?.[f.field_key]))).map((f) => f.label);
}
