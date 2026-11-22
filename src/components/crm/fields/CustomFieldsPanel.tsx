import Link from "next/link";
import type { Staff } from "@/lib/auth";
import { clientDesk, deskLabel } from "@/lib/desks";
import { fieldsFor, formatFieldValue, hasValue } from "@/lib/lead-fields";
import type { Client } from "@/lib/types";
import { CustomFieldsEditor } from "./CustomFieldsEditor";

// "More details" card on the client page: the custom fields of the lead's desk
// (Settings → Lead stages & fields) with their values from clients.custom_json, editable
// in place by anyone who can open the lead. Saved by saveClientCustomFields
// (stage-actions.ts), logged on the timeline.

export async function CustomFieldsPanel({ client, staff }: { client: Client; staff: Staff }) {
  const desk = clientDesk(client);
  const fields = await fieldsFor(desk);
  const isAdmin = staff.role === "admin";
  if (!fields.length) {
    if (!isAdmin) return null;
    return (
      <section className="card space-y-2 p-6 text-sm">
        <h2 className="text-[20px] font-extrabold tracking-tight">More details</h2>
        <p className="text-[var(--s-muted)]">
          No custom fields on the {deskLabel(desk).toLowerCase()} yet.{" "}
          <Link href={`/admin/settings/lead-stages?tab=fields`} className="font-bold text-[var(--brand)] hover:underline">
            Add fields
          </Link>{" "}
          like move-in date, family size or home loan needed.
        </p>
      </section>
    );
  }
  const values = client.custom_json && typeof client.custom_json === "object" ? client.custom_json : {};
  const missing = fields.filter((f) => f.is_required && (f.field_type === "checkbox" ? values[f.field_key] !== true : !hasValue(values[f.field_key]))).length;
  const rows = fields.map((f) => ({
    field: { id: f.id, desk: f.desk, field_key: f.field_key, label: f.label, field_type: f.field_type, options_json: f.options_json, is_required: f.is_required },
    display: formatFieldValue(f, values[f.field_key]) || (f.field_type === "checkbox" ? "No" : ""),
  }));
  return (
    <section className="card space-y-3 p-6" id="details">
      <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
        More details
        {missing > 0 && <span className="rounded-lg bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800 tabular-nums">{missing} required missing</span>}
      </h2>
      <CustomFieldsEditor clientId={client.id} rows={rows} values={values} settingsHref={isAdmin ? "/admin/settings/lead-stages?tab=fields" : null} />
    </section>
  );
}
