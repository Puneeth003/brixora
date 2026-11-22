import type { Staff } from "@/lib/auth";
import { allTags, tagsForClient } from "@/lib/lead-tags";
import type { Client } from "@/lib/types";
import { FlagToggles, TagEditor, TemperatureControl } from "./LeadFlagControls";
import { DealValueEditor } from "./DealValueEditor";

// Client page header extras: temperature (hot / warm / cold), flags (priority, about to
// convert, highlighted), coloured tags with quick editing, and the deal value. The page
// already checked that this staff member may see the lead (loadClientFor); every change
// re-checks it in lead-flag-actions.ts.

export async function LeadHeaderExtras({ client, staff }: { client: Client; staff: Staff }) {
  const [tags, library] = await Promise.all([tagsForClient(client.id).catch(() => []), allTags()]);
  const state = {
    temperature: client.temperature ?? null,
    is_hot: Boolean(client.is_hot),
    is_highlighted: Boolean(client.is_highlighted),
    about_to_convert: Boolean(client.about_to_convert),
  };
  return (
    <div className="mt-3 space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <TemperatureControl clientId={client.id} value={state.temperature} />
        <FlagToggles clientId={client.id} state={state} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <DealValueEditor clientId={client.id} value={client.deal_value === null ? null : Number(client.deal_value)} listingType={client.listing_type} />
        <TagEditor clientId={client.id} tags={tags} library={library} canCreate={staff.role === "admin"} />
      </div>
    </div>
  );
}
