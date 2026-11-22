import "server-only";
import { cache } from "react";
import { db } from "./db";
import { tagColor, type TagChip, type TagOption } from "./lead-tags-shared";
import type { LeadTag } from "./types";

// Lead tags, server side: the tag library (lead_tags, Settings → Lead tags) and the tags
// on each lead (client_tags). Client components get tags as props, plus the helpers in
// lead-tags-shared.ts.

export * from "./lead-tags-shared";

const toOption = (r: LeadTag): TagOption => ({ id: r.id, label: r.label, color: tagColor(r.color), isActive: Boolean(r.is_active) });

/** Every tag in the library, ordered (inactive ones too). Empty if the table can't be read. */
export const allTags = cache(async (): Promise<TagOption[]> => {
  try {
    const rows = await db.all<LeadTag>("SELECT * FROM lead_tags ORDER BY position, id");
    return rows.map(toOption);
  } catch (err) {
    console.error("[lead-tags] read failed", err);
    return [];
  }
});

/** Tags staff can put on leads. */
export async function activeTags() {
  return (await allTags()).filter((t) => t.isActive);
}

/** The tags on each of these leads, in library order. */
export async function tagsForClients(clientIds: string[]): Promise<Map<string, TagChip[]>> {
  const out = new Map<string, TagChip[]>();
  if (!clientIds.length) return out;
  const rows = await db.all<{ client_id: string; id: number; label: string; color: string }>(
    `SELECT ct.client_id, t.id, t.label, t.color FROM client_tags ct JOIN lead_tags t ON t.id = ct.tag_id
      WHERE ct.client_id IN (?) ORDER BY t.position, t.id`,
    [clientIds],
  );
  for (const r of rows) {
    const list = out.get(r.client_id) ?? [];
    list.push({ id: r.id, label: r.label, color: tagColor(r.color) });
    out.set(r.client_id, list);
  }
  return out;
}

/** The tags on one lead. */
export async function tagsForClient(clientId: string) {
  return (await tagsForClients([clientId])).get(clientId) ?? [];
}

/** How many live leads carry each tag (Settings → Lead tags). */
export async function tagUsage(): Promise<Map<number, number>> {
  const rows = await db.all<{ tag_id: number; n: number }>(
    `SELECT ct.tag_id, COUNT(*) AS n FROM client_tags ct JOIN clients c ON c.id = ct.client_id
      WHERE c.deleted_at IS NULL GROUP BY ct.tag_id`,
  );
  return new Map(rows.map((r) => [r.tag_id, Number(r.n)]));
}
