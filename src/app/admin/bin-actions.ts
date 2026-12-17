"use server";

import { revalidatePath } from "next/cache";
import { requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { purgeItem, restoreItem } from "@/lib/bin";
import type { ActionState } from "@/lib/types";

// The Bin page's buttons. Restoring and deleting for good are for admins only (not agents
// with the Bin page ticked); every action re-checks the session.

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

function refresh() {
  revalidatePath("/admin", "layout");
}

export async function restoreBinItem(id: string): Promise<ActionState> {
  const admin = await requireFullAdmin();
  if (!isUuid(id)) return { ok: false, error: "That item is no longer in the bin." };
  const res = await restoreItem(id, admin.userId);
  refresh();
  return res.ok ? { ok: true, message: res.message } : { ok: false, error: res.error };
}

export async function deleteBinItemForGood(id: string): Promise<ActionState> {
  const admin = await requireFullAdmin();
  if (!isUuid(id)) return { ok: false, error: "That item is no longer in the bin." };
  const res = await purgeItem(id, admin.userId);
  refresh();
  return res.ok ? { ok: true, message: res.message } : { ok: false, error: res.error };
}

/** Deletes everything in the bin (or one group's kinds) for good. */
export async function emptyBin(kinds: string[] | null): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const clean = kinds?.filter((k) => /^[a-z_]{2,32}$/.test(k)) ?? null;
  let done = 0;
  let failed = 0;
  for (let round = 0; round < 20; round++) {
    const rows = await db.all<{ id: string }>(
      `SELECT id FROM bin_items ${clean?.length ? "WHERE kind IN (?)" : ""} ORDER BY deleted_at LIMIT 100`,
      clean?.length ? [clean] : [],
    );
    const todo = rows.slice(failed);
    if (!todo.length) break;
    for (const r of todo) {
      if ((await purgeItem(r.id, admin.userId)).ok) done++;
      else failed++;
    }
  }
  refresh();
  if (!done && !failed) return { ok: false, error: "The bin is already empty." };
  return failed
    ? { ok: true, message: `Deleted ${done} for good. ${failed} couldn't be deleted because other records depend on them.` }
    : { ok: true, message: `Deleted ${done} for good.` };
}
