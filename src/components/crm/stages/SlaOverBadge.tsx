import { slaOverHours, type LeadStage } from "@/lib/lead-stages-shared";

// "Over time in stage" badge from data already loaded: client-safe (no database). Use it on
// list rows and board cards that hold the desk's stages; the server version that looks the
// stages up is <StageSlaBadge client now /> in StageSlaBadge.tsx.

/** "3h over" / "2d over": compact time over the limit. */
export function overLabel(hours: number) {
  if (hours < 1) return "just over";
  if (hours < 48) return `${Math.floor(hours)}h over`;
  return `${Math.floor(hours / 24)}d over`;
}

/** Same badge from data already loaded (no database): renders nothing when within the limit. */
export function SlaOverBadge({ stage, stageChangedAt, now, compact }: { stage: LeadStage | undefined; stageChangedAt: string | null | undefined; now: number; compact?: boolean }) {
  const over = slaOverHours(stage, stageChangedAt, now);
  if (!over || !stage?.slaHours) return null;
  const limit = stage.slaHours % 24 === 0 ? `${stage.slaHours / 24} day${stage.slaHours === 24 ? "" : "s"}` : `${stage.slaHours} hour${stage.slaHours === 1 ? "" : "s"}`;
  return (
    <span
      className="badge inline-flex items-center gap-1 bg-red-50 text-red-700"
      title={`Over the ${limit} time limit for “${stage.label}” by ${overLabel(over).replace(" over", "")}`}
    >
      <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden>
        <path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />
      </svg>
      {compact ? overLabel(over) : `Over time in stage · ${overLabel(over)}`}
    </span>
  );
}
