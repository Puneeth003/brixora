"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, requireStaff } from "@/lib/auth";
import { loadClientFor } from "@/lib/crm";
import {
  AUTO_SEND_CHOICES,
  dismissDraft,
  draftClientId,
  draftMatches,
  leadMatchSettings,
  saveLeadMatchSettings,
  sendDraft,
  type SendDraftResult,
} from "@/lib/lead-matches";

// Leads → Matches to approve. Every action re-checks that this staff member may see the
// lead (admins: every lead; agents: their own and their team's).

async function draftFor(draftId: string) {
  const staff = await requireStaff();
  const clientId = await draftClientId(String(draftId ?? ""));
  if (!clientId) return null;
  const client = await loadClientFor(staff, clientId);
  return client ? { staff, client } : null;
}

export async function sendMatchDraft(draftId: string, propertyIds: string[]): Promise<SendDraftResult> {
  const found = await draftFor(draftId);
  if (!found) return { ok: false, error: "You can't send matches to this lead." };
  const ids = (Array.isArray(propertyIds) ? propertyIds : []).map(String).filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 20);
  const res = await sendDraft(draftId, found.staff.userId, ids);
  revalidatePath("/admin/matches");
  revalidatePath(`/admin/clients/${found.client.id}`);
  return res;
}

export async function dismissMatchDraft(draftId: string): Promise<{ ok: boolean; error?: string }> {
  const found = await draftFor(draftId);
  if (!found) return { ok: false, error: "You can't change this lead." };
  const ok = await dismissDraft(draftId, found.staff.userId);
  revalidatePath("/admin/matches");
  return ok ? { ok } : { ok, error: "This draft was already sent or dismissed." };
}

/** "Find matches now" on a lead page or the queue: drafts the lead's best new matches. */
export async function draftMatchesForLead(clientId: string): Promise<{ ok: boolean; message?: string; error?: string }> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, String(clientId ?? ""));
  if (!client) return { ok: false, error: "You can't see this lead." };
  const draft = await draftMatches(client, "more");
  revalidatePath("/admin/matches");
  return draft
    ? { ok: true, message: `${draft.count} match${draft.count === 1 ? "" : "es"} added to Matches to approve.` }
    : { ok: false, error: "No new matches: they already have a draft waiting, or nothing new suits them." };
}

export async function saveMatchSettings(input: { welcome: boolean; drafts: boolean; autoSendHours: number }): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();
  const hours = Number(input?.autoSendHours);
  await saveLeadMatchSettings({
    welcome: input?.welcome !== false,
    drafts: input?.drafts !== false,
    autoSendHours: (AUTO_SEND_CHOICES as readonly number[]).includes(hours) ? hours : (await leadMatchSettings()).autoSendHours,
  });
  revalidatePath("/admin/matches");
  revalidatePath("/admin/automations/new-leads");
  return { ok: true };
}
