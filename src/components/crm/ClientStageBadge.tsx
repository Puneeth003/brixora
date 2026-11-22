import { stagesForView } from "@/lib/lead-stages";
import { findStage, stageLabel } from "@/lib/lead-stages-shared";
import type { Desk } from "@/lib/desks";
import { StageBadge } from "./ClientBadges";
import { SlaOverBadge } from "./stages/SlaOverBadge";

/**
 * A lead's stage as a pill, with the label and colour of its desk's stage (server
 * component). Pass the client's desk (clientDesk(c)) where known; without it the key is
 * looked up across every desk.
 */
export async function ClientStatusBadge({
  status,
  desk = null,
  stageChangedAt,
  now,
}: {
  status: string;
  desk?: Desk | null;
  /** With `now`, also shows a compact "over time in stage" badge when the stage's limit is passed. */
  stageChangedAt?: string | null;
  now?: number;
}) {
  const stages = await stagesForView(desk);
  const s = findStage(stages, status);
  const badge = <StageBadge label={s?.label ?? stageLabel(stages, status)} color={s?.color ?? "#71717a"} />;
  if (now === undefined || !stageChangedAt) return badge;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {badge}
      <SlaOverBadge stage={s} stageChangedAt={stageChangedAt} now={now} compact />
    </span>
  );
}
