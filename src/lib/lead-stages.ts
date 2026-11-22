import "server-only";
import { cache } from "react";
import { db } from "./db";
import { clientDesk, isDesk, type Desk } from "./desks";
import {
  defaultStagesFor,
  ENTRY_STAGE,
  findStage,
  mergedStages,
  stageFromRow,
  stageLabel,
  type LeadStage,
  type StageMap,
} from "./lead-stages-shared";
import type { Client, LeadStageRow } from "./types";

// Lead stages per desk, server side (reads lead_stages; memoised per request with
// React cache). Client components get stages as props, plus the helpers in
// lead-stages-shared.ts. Settings → Lead stages edits the table (feature: stages).

export * from "./lead-stages-shared";

/** Every desk's stages, ordered. Falls back to the default six if the table can't be read. */
export const stageMap = cache(async (): Promise<StageMap> => {
  const map: StageMap = { sale: [], rent: [], buy: [] };
  try {
    const rows = await db.all<LeadStageRow>("SELECT * FROM lead_stages ORDER BY desk, position, id");
    for (const r of rows) if (isDesk(r.desk)) map[r.desk].push(stageFromRow(r));
  } catch (err) {
    console.error("[lead-stages] read failed, using defaults", err);
  }
  for (const desk of ["sale", "rent", "buy"] as Desk[]) if (!map[desk].length) map[desk] = defaultStagesFor(desk);
  return map;
});

/** A desk's stages in order (open stages first as positioned, won / lost wherever placed). */
export async function stagesFor(desk: Desk): Promise<LeadStage[]> {
  return (await stageMap())[desk];
}

/** Stages for a desk, or every desk merged by key when `desk` is null (admin "all desks" views). */
export async function stagesForView(desk: Desk | null): Promise<LeadStage[]> {
  const map = await stageMap();
  return desk ? map[desk] : mergedStages(map);
}

/**
 * Stages for a lead list on a desk view, matching clientDeskFilter: the Sale view holds
 * sellers and buyers, so it gets the sale and buy desks' stages merged; null = every desk.
 */
export async function stagesForLeadView(desk: Desk | null): Promise<LeadStage[]> {
  if (desk !== "sale") return stagesForView(desk);
  const map = await stageMap();
  return mergedStages({ sale: map.sale, rent: [], buy: map.buy });
}

/** The stages of a client's desk. */
export async function stagesForClient(c: Pick<Client, "desk" | "type" | "listing_type">) {
  return stagesFor(clientDesk(c));
}

/** The stage a client is in (undefined when its key no longer exists on its desk). */
export async function clientStage(c: Pick<Client, "desk" | "type" | "listing_type" | "status">) {
  return findStage(await stagesForClient(c), c.status);
}

/** Label of a key on a desk (desk null: any desk that has it). */
export async function stageLabelFor(desk: Desk | null, key: string) {
  return stageLabel(await stagesForView(desk), key);
}

/** True when `key` is a stage of `desk`. */
export async function isStageOf(desk: Desk, key: string) {
  return Boolean(findStage(await stagesFor(desk), key));
}

/**
 * LIKE patterns matching a "… → <won label>" status line on the timeline, for every desk's
 * won label (they can be renamed) plus the original "Won". Win counts that read the
 * timeline use these; newer code should read client_stage_changes (to_stage = 'won').
 */
export async function wonBodyPatterns(): Promise<string[]> {
  const map = await stageMap();
  const labels = new Set(["Won"]);
  for (const desk of ["sale", "rent", "buy"] as Desk[]) for (const s of map[desk]) if (s.kind === "won") labels.add(s.label);
  return [...labels].map((l) => `%→ ${l.replace(/[\\%_]/g, (c) => `\\${c}`)}`);
}

/** SQL "(alias.body LIKE ? OR …)" for wonBodyPatterns(). */
export async function wonBodySql(alias = "ca") {
  const patterns = await wonBodyPatterns();
  return { sql: `(${patterns.map(() => `${alias}.body LIKE ?`).join(" OR ")})`, values: patterns };
}

/**
 * The key to store for `key` on `desk`: itself when the desk has it, else the entry stage
 * "new" (a lead moved to another desk, an integration's default stage that was deleted).
 */
export async function resolveStage(desk: Desk, key: string | null | undefined) {
  if (key && (await isStageOf(desk, key))) return key;
  return ENTRY_STAGE;
}
