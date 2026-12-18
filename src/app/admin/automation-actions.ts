"use server";

import { revalidatePath } from "next/cache";
import { requireFullAdmin } from "@/lib/auth";
import { db, uuid } from "@/lib/db";
import { SETTINGS_ENTITY_ID, logActivity } from "@/lib/activity";
import { cleanSteps, cleanTrigger, journeyProblem, loadAutomation, stopRun, stopRuns } from "@/lib/automations";
import { decideApproval } from "@/lib/message-approvals";
import type { Step, Trigger } from "@/lib/automation-types";

type Result = { ok: true; id: string } | { ok: false; error: string };

export type AutomationInput = { id?: string | null; name: string; description?: string; trigger: Trigger; steps: Step[]; oncePerLead: boolean; enabled: boolean };

/** Activity log (workspace settings): who changed which automation. */
function audit(actorId: string, action: string, id: string, summary: string) {
  return logActivity({ entityType: "settings", entityId: SETTINGS_ENTITY_ID, action, actorType: "admin", actorId, diff: { automation: id, summary } });
}

function refresh() {
  revalidatePath("/admin/automations", "layout");
}

/** Creates or updates a journey. Switching it on needs every step filled in; drafts may be half done. */
export async function saveAutomation(input: AutomationInput): Promise<Result> {
  const staff = await requireFullAdmin();
  const name = String(input?.name ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (!name) return { ok: false, error: "Give the automation a name." };
  const trigger = cleanTrigger(input?.trigger);
  if (!trigger) return { ok: false, error: "Pick what starts this automation." };
  const cleaned = cleanSteps(input?.steps);
  if (!cleaned.ok) return cleaned;
  const enabled = Boolean(input.enabled);
  if (enabled) {
    const problem = journeyProblem(trigger, cleaned.steps);
    if (problem) return { ok: false, error: `Can't switch on yet. ${problem}` };
  }
  const row = {
    name,
    description: String(input.description ?? "").trim().slice(0, 300) || null,
    trigger_type: trigger.type,
    trigger_config: JSON.stringify(trigger.config),
    steps: JSON.stringify(cleaned.steps),
    once_per_lead: Boolean(input.oncePerLead),
    enabled,
  };

  if (input.id) {
    const current = await loadAutomation(String(input.id));
    if (!current) return { ok: false, error: "This automation was deleted." };
    await db.update("automations", { ...row, ...(enabled && !current.enabled ? { enabled_at: new Date() } : {}) }, "id = ?", [current.id]);
    if (!enabled && current.enabled) await stopRuns(current.id);
    await audit(staff.userId, "automation_update", current.id, `Automation “${name}” saved${enabled !== current.enabled ? (enabled ? " and switched on" : " and switched off") : ""}`);
    refresh();
    return { ok: true, id: current.id };
  }
  const id = uuid();
  await db.insert("automations", { id, ...row, enabled_at: enabled ? new Date() : null, created_by: staff.userId });
  await audit(staff.userId, "automation_create", id, `Automation “${name}” created`);
  refresh();
  return { ok: true, id };
}

export async function setAutomationEnabled(id: string, enabled: boolean): Promise<Result> {
  const staff = await requireFullAdmin();
  const a = await loadAutomation(String(id));
  if (!a) return { ok: false, error: "This automation was deleted." };
  if (enabled) {
    const problem = journeyProblem(a.trigger, a.stepList);
    if (problem) return { ok: false, error: `Open it and finish the setup first. ${problem}` };
  }
  await db.update("automations", { enabled, ...(enabled && !a.enabled ? { enabled_at: new Date() } : {}) }, "id = ?", [a.id]);
  if (!enabled) await stopRuns(a.id);
  await audit(staff.userId, "automation_update", a.id, `Automation “${a.name}” switched ${enabled ? "on" : "off"}`);
  refresh();
  return { ok: true, id: a.id };
}

export async function duplicateAutomation(id: string): Promise<Result> {
  const staff = await requireFullAdmin();
  const a = await loadAutomation(String(id));
  if (!a) return { ok: false, error: "This automation was deleted." };
  const copy = uuid();
  await db.insert("automations", {
    id: copy,
    name: `${a.name} (copy)`.slice(0, 120),
    description: a.description,
    trigger_type: a.trigger.type,
    trigger_config: JSON.stringify(a.trigger.config),
    steps: JSON.stringify(a.stepList),
    once_per_lead: a.once_per_lead,
    enabled: false,
    created_by: staff.userId,
  });
  refresh();
  return { ok: true, id: copy };
}

export async function deleteAutomation(id: string): Promise<Result> {
  const staff = await requireFullAdmin();
  const a = await loadAutomation(String(id));
  if (!a) return { ok: false, error: "Already deleted." };
  await db.run("DELETE FROM automations WHERE id = ?", [a.id]);
  await audit(staff.userId, "automation_delete", a.id, `Automation “${a.name}” deleted`);
  refresh();
  return { ok: true, id: a.id };
}

export async function stopAutomationRun(runId: string): Promise<Result> {
  await requireFullAdmin();
  const stopped = await stopRun(String(runId));
  refresh();
  return stopped ? { ok: true, id: String(runId) } : { ok: false, error: "This journey isn't waiting any more." };
}

/** Automations → Messages to approve: send or skip one waiting message. */
export async function decideMessage(id: string, send: boolean): Promise<{ ok: boolean; error?: string }> {
  const staff = await requireFullAdmin();
  const res = await decideApproval(String(id ?? ""), staff.userId, Boolean(send));
  revalidatePath("/admin/automations/approvals");
  revalidatePath("/admin/automations", "layout");
  return res;
}
