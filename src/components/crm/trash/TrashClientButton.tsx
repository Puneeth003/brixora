import type { Staff } from "@/lib/auth";
import type { Client } from "@/lib/types";
import { TrashLeadButton } from "@/components/crm/bulk/TrashLeadButton";

// "Move to bin" on the client page (feature: bin). Anyone who can open the lead. A soft
// delete (clients.deleted_at) behind the typed "move to bin" pop-up; an admin can restore it
// from the Bin for 30 days, after which the daily clean-up deletes it for good.

export function TrashClientButton({ client }: { client: Pick<Client, "id" | "name">; staff: Staff }) {
  return <TrashLeadButton clientId={client.id} name={client.name} />;
}
