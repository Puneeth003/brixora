import type { Desk } from "@/lib/desks";
import { fieldsFor } from "@/lib/lead-fields";
import type { CustomFieldValue } from "@/lib/types";
import { CustomFieldInputsClient } from "./CustomFieldInputsClient";

// The desk's custom fields as inputs inside the client form (ClientForm extraFields),
// named cf_<field_key> and read by parseCustomFields() in lead-fields.ts. Every active
// field is sent down; the form shows those of the desk it is set to right now (the Desk,
// Client type and Looking to fields), so changing the desk swaps the fields before saving.
// `desk` null = a new client whose desk isn't decided yet: the form works it out.

export async function CustomFieldInputs({ desk, values }: { desk: Desk | null; values: Record<string, CustomFieldValue> | null }) {
  const fields = await fieldsFor(null);
  if (!fields.length) return null;
  return (
    <CustomFieldInputsClient
      desk={desk}
      values={values ?? {}}
      fields={fields.map(({ id, desk: d, field_key, label, field_type, options_json, is_required }) => ({ id, desk: d, field_key, label, field_type, options_json, is_required }))}
    />
  );
}
