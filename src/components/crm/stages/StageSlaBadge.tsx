import { clientDesk } from "@/lib/desks";
import { findStage, stagesFor } from "@/lib/lead-stages";
import { SlaOverBadge } from "./SlaOverBadge";
import type { Client } from "@/lib/types";

// "Over time in stage" badge: the lead's stage has a time limit (lead_stages.sla_hours)
// and clients.stage_changed_at is older than that. Server component (looks the desk's
// stages up); list rows and board cards that already hold the stages can use
// <SlaOverBadge stage stageChangedAt now /> from ./SlaOverBadge (client-safe, no database) instead.
// `now` comes from the server render (nowMs()).

type SlaClient = Pick<Client, "status" | "desk" | "type" | "listing_type" | "stage_changed_at">;

export async function StageSlaBadge({ client, now }: { client: SlaClient; now: number }) {
  const stage = findStage(await stagesFor(clientDesk(client)), client.status);
  return <SlaOverBadge stage={stage} stageChangedAt={client.stage_changed_at} now={now} />;
}
