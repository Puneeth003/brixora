import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { staffOptions } from "@/lib/crm";
import { deskLabel, type Desk } from "@/lib/desks";
import { activeDesk } from "@/lib/desks-server";
import { PageHeader } from "@/components/admin/ui";
import { ClientForm } from "@/components/crm/forms";
import { CustomFieldInputs } from "@/components/crm/fields/CustomFieldInputs";
import { allSources, sourceOptions } from "@/lib/lead-sources";
import type { Client } from "@/lib/types";

export const metadata: Metadata = { title: "Add client" };

// A new client starts as the type the active desk usually works with.
const DESK_DEFAULT_TYPE: Record<Desk, Client["type"]> = { sale: "seller", rent: "tenant", buy: "buyer" };

export default async function NewClientPage() {
  const staff = await requireStaff();
  const [staffList, desk, sources] = await Promise.all([staffOptions(), activeDesk(staff), allSources()]);
  return (
    <>
      <Link href="/admin/clients" className="inline-flex items-center gap-1 text-sm font-bold text-[var(--s-muted)] hover:text-[var(--brand)]">
        ← Clients
      </Link>
      <PageHeader
        title="Add client"
        eyebrow={desk ? deskLabel(desk) : undefined}
        description={staff.role === "admin" ? undefined : "The client will be assigned to you."}
      />
      <div className="card max-w-3xl p-6 sm:p-8">
        <ClientForm
          staff={staffList}
          isAdmin={staff.role === "admin"}
          defaultType={desk ? DESK_DEFAULT_TYPE[desk] : undefined}
          sources={sourceOptions(sources)}
          extraFields={<CustomFieldInputs desk={desk} values={null} />}
        />
      </div>
    </>
  );
}
