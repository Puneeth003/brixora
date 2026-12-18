"use server";

import { revalidatePath } from "next/cache";
import { requireStaff, requireFullAdmin } from "@/lib/auth";
import { loadClientFor } from "@/lib/crm";
import { db } from "@/lib/db";
import { assignLead } from "@/lib/assign";
import { cleanIds, deleteForever, moveToTrash, restoreFromTrash } from "@/lib/lead-trash";
import type { ActionState } from "@/lib/types";

// Trash actions (feature: trash). Moving leads to Trash, restoring them and deleting them
// for good are admin-only: an agent can't make a lead disappear from the brokerage.
// Every action re-checks the session and works only on rows still in the expected state.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function refresh() {
  revalidatePath("/admin/clients");
  revalidatePath("/admin/clients/trash");
  revalidatePath("/admin/trash");
}

/** "Move to bin" on a lead: anyone who can work the lead (admins any; agents their own). */
export async function trashClient(clientId: string): Promise<ActionState> {
  const staff = await requireStaff();
  const ids = cleanIds([clientId]);
  if (!ids.length || !(await loadClientFor(staff, ids[0]))) return { ok: false, error: "That lead could not be found." };
  const moved = await moveToTrash(ids, staff.userId, "Moved to the bin.");
  refresh();
  if (!moved.length) return { ok: false, error: "This lead is already in the bin." };
  return { ok: true, message: "Moved to the bin. An admin can restore it within 30 days." };
}

/** Restore one or more leads from Trash. Leads whose agent has left go back through assignment. */
export async function restoreClients(ids: string[]): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const clean = cleanIds(ids);
  if (!clean.length) return { ok: false, error: "Choose the leads to restore." };
  const restored = await restoreFromTrash(clean, admin.userId);
  for (const id of restored) await assignLead(id, { actorId: admin.userId }).catch((err) => console.error("[trash] assign failed", err));
  refresh();
  if (!restored.length) return { ok: false, error: "Those leads are no longer in Trash." };
  return { ok: true, message: `Restored ${plural(restored.length, "lead")}.` };
}

/** Delete chosen leads in Trash for good. */
export async function deleteClientsForever(ids: string[]): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const clean = cleanIds(ids);
  if (!clean.length) return { ok: false, error: "Choose the leads to delete." };
  const n = await deleteForever(clean, { id: admin.userId, type: "admin" });
  refresh();
  if (!n) return { ok: false, error: "Those leads are no longer in Trash." };
  return { ok: true, message: `Deleted ${plural(n, "lead")} for good.` };
}

/** Empty Trash: delete every lead in it for good. */
export async function emptyTrash(): Promise<ActionState> {
  const admin = await requireFullAdmin();
  let total = 0;
  for (let round = 0; round < 50; round++) {
    const rows = await db.all<{ id: string }>("SELECT id FROM clients WHERE deleted_at IS NOT NULL LIMIT 200");
    if (!rows.length) break;
    const n = await deleteForever(
      rows.map((r) => r.id),
      { id: admin.userId, type: "admin" },
    );
    total += n;
    if (!n) break;
  }
  refresh();
  return total ? { ok: true, message: `Trash emptied: ${plural(total, "lead")} deleted for good.` } : { ok: true, message: "Trash is already empty." };
}
