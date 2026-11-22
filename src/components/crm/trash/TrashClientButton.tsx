import type { Staff } from "@/lib/auth";
import type { Client } from "@/lib/types";
import { TrashLeadButton } from "@/components/crm/bulk/TrashLeadButton";

// "Move to Trash" on the client page (feature: trash). Admins only. A soft delete
// (clients.deleted_at) behind a confirm popup; the lead can be restored from
// /admin/clients/trash for 30 days, after which the daily cron deletes it for good.

export function TrashClientButton({ client, staff }: { client: Pick<Client, "id" | "name">; staff: Staff }) {
  if (staff.role !== "admin") return null;
  return <TrashLeadButton clientId={client.id} name={client.name} />;
}
