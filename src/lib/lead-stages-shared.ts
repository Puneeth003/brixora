import type { CSSProperties } from "react";
import type { Desk } from "./desks";
import type { LeadStageRow, StageKind } from "./types";

// Lead stages, the part client components may import (no database). The server side,
// which reads lead_stages, is src/lib/lead-stages.ts.
//
// Each desk has its own ordered stages. clients.status holds the stage key of the lead's
// desk. Every desk has "new" (entry), "won" (kind won) and "lost" (kind lost): renameable,
// never deleted, so "status NOT IN ('won', 'lost')" always means an open lead.

export type LeadStage = {
  id: number;
  desk: Desk;
  key: string;
  label: string;
  /** #rrggbb */
  color: string;
  position: number;
  /** Time limit in this stage; null = none. */
  slaHours: number | null;
  kind: StageKind;
  /** new / won / lost: renameable, not deletable. */
  isSystem: boolean;
};

export type StageMap = Record<Desk, LeadStage[]>;

export const ENTRY_STAGE = "new";
export const WON_STAGE = "won";
export const LOST_STAGE = "lost";
export const SYSTEM_STAGE_KEYS = [ENTRY_STAGE, WON_STAGE, LOST_STAGE] as const;
/** SQL: an open lead (alias c). Stays true with custom stages because won / lost keys are fixed. */
export const OPEN_STAGE_SQL = "c.status NOT IN ('won', 'lost')";

/** The six stages every desk started with (migration 014). Fallback when lead_stages is empty or unreadable. */
export const DEFAULT_STAGES: Omit<LeadStage, "id" | "desk">[] = [
  { key: "new", label: "New", color: "#3b82f6", position: 0, slaHours: 24, kind: "open", isSystem: true },
  { key: "contacted", label: "Contacted", color: "#6366f1", position: 1, slaHours: null, kind: "open", isSystem: false },
  { key: "site_visit", label: "Site visit", color: "#8b5cf6", position: 2, slaHours: null, kind: "open", isSystem: false },
  { key: "negotiation", label: "Negotiation", color: "#f59e0b", position: 3, slaHours: null, kind: "open", isSystem: false },
  { key: "won", label: "Won", color: "#10b981", position: 4, slaHours: null, kind: "won", isSystem: true },
  { key: "lost", label: "Lost", color: "#a1a1aa", position: 5, slaHours: null, kind: "lost", isSystem: true },
];

export function defaultStagesFor(desk: Desk): LeadStage[] {
  return DEFAULT_STAGES.map((s, i) => ({ ...s, id: -(i + 1), desk }));
}

export function stageFromRow(r: LeadStageRow): LeadStage {
  return {
    id: r.id,
    desk: r.desk,
    key: r.stage_key,
    label: r.label,
    color: /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : "#64748b",
    position: r.position,
    slaHours: r.sla_hours ?? null,
    kind: r.kind,
    isSystem: Boolean(r.is_system),
  };
}

export function findStage(stages: LeadStage[], key: string | null | undefined) {
  return stages.find((s) => s.key === key);
}

/** The label for a key; an unknown key (a stage since deleted) shows as itself, tidied. */
export function stageLabel(stages: LeadStage[], key: string | null | undefined) {
  if (!key) return "—";
  return findStage(stages, key)?.label ?? key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function stageColor(stages: LeadStage[], key: string | null | undefined) {
  return findStage(stages, key)?.color ?? "#64748b";
}

export function stageKind(key: string): StageKind {
  return key === WON_STAGE ? "won" : key === LOST_STAGE ? "lost" : "open";
}

export const isOpenStage = (key: string) => key !== WON_STAGE && key !== LOST_STAGE;

/** Open stages only, in order (board columns before the closed ones, funnels). */
export const openStages = (stages: LeadStage[]) => stages.filter((s) => s.kind === "open");

/**
 * Every desk's stages as one list by key (admin views over all desks): the first desk's
 * label and colour win, ordered by position.
 */
export function mergedStages(map: StageMap): LeadStage[] {
  const byKey = new Map<string, LeadStage>();
  for (const desk of ["sale", "rent", "buy"] as Desk[]) for (const s of map[desk] ?? []) if (!byKey.has(s.key)) byKey.set(s.key, s);
  const kindOrder = { open: 0, won: 1, lost: 2 } as const;
  return [...byKey.values()].sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || a.position - b.position);
}

/** Inline style for a stage pill: tinted background, the colour as text. */
export function stageBadgeStyle(color: string): CSSProperties {
  return { backgroundColor: `color-mix(in srgb, ${color} 16%, white)`, color: `color-mix(in srgb, ${color} 75%, black)` };
}

/**
 * Over the stage's time limit? `stageChangedAt` is clients.stage_changed_at. Returns the
 * hours over the limit (> 0) or 0 when within it / no limit / closed.
 */
export function slaOverHours(stage: LeadStage | undefined, stageChangedAt: string | null | undefined, now: number) {
  if (!stage || stage.kind !== "open" || !stage.slaHours || !stageChangedAt) return 0;
  const since = new Date(stageChangedAt).getTime();
  if (!Number.isFinite(since)) return 0;
  const over = now - since - stage.slaHours * 3_600_000;
  return over > 0 ? over / 3_600_000 : 0;
}

/** A new stage key from a label: lowercase ascii slug, unique among `taken`. */
export function stageKeyFrom(label: string, taken: string[]) {
  const base =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32) || "stage";
  let key = base;
  for (let i = 2; taken.includes(key); i++) key = `${base}_${i}`;
  return key;
}
