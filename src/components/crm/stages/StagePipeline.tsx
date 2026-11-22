import type { Staff } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientDesk, deskLabel } from "@/lib/desks";
import { stageLabel, stagesFor } from "@/lib/lead-stages";
import { formatDateTime } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { StatusForm } from "@/components/crm/forms";
import { StageBadge } from "@/components/crm/ClientBadges";
import type { Client, ClientStageChange } from "@/lib/types";

// The Pipeline card's body on the client page: the lead's desk's stages, the stage picker,
// the lost reason, how long the lead has been in its stage against the stage's time limit,
// and the last few stage moves. Changes go through changeClientStatus (crm-actions.ts) →
// changeClientStage (crm.ts), race-safe and logged.

/** "3 days 4 hours", "5 hours", "12 minutes". */
export function durationText(ms: number) {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return `${days} days${rest ? ` ${rest} hour${rest === 1 ? "" : "s"}` : ""}`;
}

const limitText = (h: number) => (h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`);

export async function StagePipeline({ client, staff }: { client: Client; staff: Staff }) {
  void staff; // loadClientFor already limited the page to leads this person may see.
  const desk = clientDesk(client);
  const [stages, history] = await Promise.all([
    stagesFor(desk),
    db
      .all<ClientStageChange & { actor: string | null }>(
        `SELECT h.*, u.name AS actor FROM client_stage_changes h LEFT JOIN users u ON u.id = h.changed_by
          WHERE h.client_id = ? ORDER BY h.changed_at DESC, h.id DESC LIMIT 5`,
        [client.id],
      )
      .catch(() => []),
  ]);
  const current = stages.find((s) => s.key === client.status);
  const now = nowMs();
  const since = client.stage_changed_at ? new Date(client.stage_changed_at).getTime() : NaN;
  const inStage = Number.isFinite(since) ? now - since : null;
  const limitMs = current?.kind === "open" && current.slaHours ? current.slaHours * 3_600_000 : null;
  const over = limitMs !== null && inStage !== null && inStage > limitMs;

  return (
    <div className="space-y-4">
      <StatusForm client={client} stages={stages} />
      {!current && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          “{stageLabel(stages, client.status)}” is no longer a stage of the {deskLabel(desk).toLowerCase()}. Pick the stage this lead is in now.
        </p>
      )}
      {current?.kind === "lost" && client.lost_reason && <p className="text-sm text-[var(--s-muted)]">Lost: {client.lost_reason}</p>}

      {inStage !== null && current && (
        <div className="space-y-1.5">
          <p className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-[var(--s-muted)]">
            <span>
              In <span className="font-bold text-[var(--s-text-2)]">{current.label}</span> for {durationText(inStage)}
            </span>
            {limitMs !== null && <span className={over ? "font-bold text-red-600" : ""}>Time limit {limitText(current.slaHours!)}</span>}
          </p>
          {limitMs !== null && (
            <div className="h-1.5 rounded-full bg-[var(--s-seg)]" role="presentation">
              <div
                className={`h-full rounded-full ${over ? "bg-red-500" : inStage > limitMs * 0.75 ? "bg-amber-500" : "bg-[var(--brand)]"}`}
                style={{ width: `${Math.min(100, Math.max(2, (inStage / limitMs) * 100))}%` }}
              />
            </div>
          )}
          {over && <p className="text-xs font-semibold text-red-600">Over the time limit by {durationText(inStage - limitMs!)}. Move it on or log a follow-up.</p>}
        </div>
      )}

      {history.length > 0 && (
        <details className="group rounded-2xl border border-[var(--s-border)] px-3 py-2">
          <summary className="cursor-pointer list-none text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
            <span className="inline-block transition group-open:rotate-90">›</span> Stage history
          </summary>
          <ol className="mt-2 space-y-2">
            {history.map((h) => {
              const to = stages.find((s) => s.key === h.to_stage);
              return (
                <li key={h.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="text-[var(--s-muted)]">{h.from_stage ? stageLabel(stages, h.from_stage) : "—"} →</span>
                  <StageBadge label={to?.label ?? stageLabel(stages, h.to_stage)} color={to?.color ?? "#71717a"} />
                  <span className="text-[var(--s-muted)]">
                    {formatDateTime(h.changed_at)}
                    {h.actor ? ` · ${h.actor}` : ""}
                  </span>
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </div>
  );
}
