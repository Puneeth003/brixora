import "server-only";
import { cache } from "react";
import { db } from "./db";
import { DEFAULT_SOURCES, sourceLabel, type LeadSource } from "./lead-sources-shared";
import type { LeadSourceRow } from "./types";

// Lead sources, server side (reads lead_sources; memoised per request). Settings → Lead
// sources edits the table (feature: integrations).

export * from "./lead-sources-shared";

/** Every source (active and not), ordered. Falls back to the seed list if the table can't be read. */
export const allSources = cache(async (): Promise<LeadSource[]> => {
  try {
    const rows = await db.all<LeadSourceRow>("SELECT * FROM lead_sources ORDER BY position, id");
    if (rows.length) {
      return rows.map((r) => ({ key: r.source_key, label: r.label, position: r.position, isActive: Boolean(r.is_active), isSystem: Boolean(r.is_system) }));
    }
  } catch (err) {
    console.error("[lead-sources] read failed, using defaults", err);
  }
  return DEFAULT_SOURCES;
});

export async function activeSources() {
  return (await allSources()).filter((s) => s.isActive);
}

/** A key a lead may be saved with: an active source, or `current` (the value it already has). */
export async function isValidSource(key: string, current?: string | null) {
  if (key === current) return true;
  return (await allSources()).some((s) => s.key === key && s.isActive);
}

export async function sourceLabelOf(key: string | null | undefined) {
  return sourceLabel(await allSources(), key);
}
