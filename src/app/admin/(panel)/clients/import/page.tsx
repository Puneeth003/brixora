import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAdmin } from "@/lib/auth";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { DESKS, type Desk } from "@/lib/desks";
import { fieldsFor } from "@/lib/lead-fields";
import { activeSources } from "@/lib/lead-sources";
import { PageHeader } from "@/components/admin/ui";
import type { LeadCustomField } from "@/lib/types";
import { ImportWizard } from "./ImportWizard";

export const metadata: Metadata = { title: "Import leads" };

// Clients → Import CSV (feature: CSV import): upload, map columns, preview, import, report.
export default async function ImportLeadsPage() {
  await requireFullAdmin();
  const [sources, ...fieldLists] = await Promise.all([activeSources(), ...(["sale", "rent", "buy"] as Desk[]).map((d) => fieldsFor(d))]);
  const fields: LeadCustomField[] = [];
  for (const list of fieldLists) for (const f of list) if (!fields.some((x) => x.field_key === f.field_key)) fields.push(f);

  return (
    <>
      <PageHeader
        title="Import leads"
        description="Upload a CSV, match its columns to lead fields, check the preview, then import."
        actions={
          <Link href="/admin/clients" className="btn-secondary">
            Back to clients
          </Link>
        }
      />
      <ImportWizard
        sources={sources.map((s) => ({ value: s.key, label: s.label }))}
        types={CLIENT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
        desks={DESKS.map((d) => ({ value: d.value, label: d.label }))}
        customFields={fields.map((f) => ({
          key: `cf:${f.field_key}`,
          label: f.label,
          hint: `Custom field${f.desk ? ` · ${DESKS.find((d) => d.value === f.desk)?.label ?? f.desk}` : ""}${f.field_type === "select" && f.options_json?.length ? ` · ${f.options_json.slice(0, 4).join(", ")}${f.options_json.length > 4 ? "…" : ""}` : ""}`,
        }))}
      />
    </>
  );
}
