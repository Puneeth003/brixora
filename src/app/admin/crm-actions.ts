"use server";

import { notifyLeadAssigned } from "@/lib/push-events";
import { recordInBin } from "@/lib/bin";

import { afterWonMove, NEEDS_DEAL_ERROR, needsWonDeal } from "@/lib/won-gate";
import { createInviteToken } from "@/lib/staff-invite";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { endSession, recordAttempt, requireFullAdmin, requireStaff, tooManyAttempts, type Staff, requireAdminFor } from "@/lib/auth";
import { db, transaction, uuid } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { advanceStage, changeClientStage, clientScope, loadClientFor, logClientActivity } from "@/lib/crm";
import { clientDesk } from "@/lib/desks";
import { isValidSource } from "@/lib/lead-sources";
import { parseCustomFields } from "@/lib/lead-fields";
import { findStage, stagesFor } from "@/lib/lead-stages";
import { moveToTrash } from "@/lib/lead-trash";
import { normalizeIndianPhone } from "@/lib/format";
import { mailConfigured, mailErrorReason, passwordChangedEmail, sendMail, welcomeEmail } from "@/lib/mail";
import { passwordProblem } from "@/lib/password";
import { parseIstInput } from "@/lib/time";
import { site } from "@/lib/site";
import { notify, whatsappConnection } from "@/lib/whatsapp";
import { diffFields, logActivity } from "@/lib/activity";
import type { ActionState, AgentType } from "@/lib/types";
import { mfaGroupOf, mfaLock } from "@/lib/mfa-groups";
import { getMfaPolicy } from "@/lib/mfa-policy";

// CRM actions. Every action re-checks the session; agents can only touch clients
// assigned to them (loadClientFor), and only admins manage agents and members.

const opt = (v: FormDataEntryValue | null) => (typeof v === "string" && v.trim() ? v.trim() : null);
const optNum = (v: FormDataEntryValue | null) => {
  const n = Number(typeof v === "string" ? v.replace(/[,\s₹]/g, "") : NaN);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
/** What an agent is told when a phone number is already on any lead (never whose). */
const DUP_NEUTRAL = "This number is already a lead; ask an admin.";

/** Only active admin/agent ids may be assigned (never a channel partner). */
async function validStaffId(id: string | null, kind: "assignee" | "broker") {
  if (!id) return null;
  if (!isUuid(id)) return undefined;
  const row = await db.one<{ id: string }>(
    `SELECT id FROM users WHERE id = ? AND is_active = 1 AND ${kind === "broker" ? "role = 'agent' AND agent_type = 'broker'" : "role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type IN ('agent', 'auditor'))"}`,
    [id],
  );
  return row ? row.id : undefined;
}

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

const clientSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(120),
  phone: z.string().trim().min(10, "Enter a valid 10-digit mobile number"),
  alt_phone: z.string().trim().max(20).nullable(),
  email: z.string().trim().email("Enter a valid email").max(254).nullable(),
  type: z.enum(["buyer", "tenant", "seller", "landlord", "investor"]),
  // A lead_sources key; checked against the table below.
  source: z.string().trim().min(1, "Choose a source").max(60),
  listing_type: z.enum(["sale", "rent"]).nullable(),
  property_types: z.array(z.enum(["apartment", "villa", "independent_house", "plot", "commercial", "office", "shop", "warehouse"])).max(8),
  localities: z.string().trim().max(255).nullable(),
  bedrooms: z.number().int().min(0).max(20).nullable(),
  budget_min: z.number().int().max(10_000_000_000).nullable(),
  budget_max: z.number().int().max(10_000_000_000).nullable(),
  notes: z.string().trim().max(4000).nullable(),
  desk: z.enum(["sale", "rent", "buy"]).nullable(),
});

export async function saveClient(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const id = opt(formData.get("id"));
  const parsed = clientSchema.safeParse({
    name: formData.get("name"),
    phone: formData.get("phone"),
    alt_phone: opt(formData.get("alt_phone")),
    email: opt(formData.get("email")),
    type: formData.get("type"),
    source: formData.get("source"),
    listing_type: opt(formData.get("listing_type")),
    property_types: formData.getAll("property_types").map(String),
    localities: opt(formData.get("localities")),
    bedrooms: optNum(formData.get("bedrooms")),
    budget_min: optNum(formData.get("budget_min")),
    budget_max: optNum(formData.get("budget_max")),
    notes: opt(formData.get("notes")),
    // Empty = no fixed desk: it follows the client type (clientDesk in desks.ts).
    desk: opt(formData.get("desk")),
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const phone = normalizeIndianPhone(parsed.data.phone);
  if (!phone) return { ok: false, error: "Enter a valid 10-digit Indian mobile number." };
  if (parsed.data.budget_min && parsed.data.budget_max && parsed.data.budget_min > parsed.data.budget_max) {
    return { ok: false, error: "Minimum budget is higher than the maximum." };
  }

  // Agents always own what they create and can't reassign; admins choose.
  const assignee = staff.role === "admin" ? await validStaffId(opt(formData.get("assigned_to")), "assignee") : staff.userId;
  const broker = await validStaffId(opt(formData.get("broker_id")), "broker");
  if (assignee === undefined) return { ok: false, error: "Choose a valid agent." };
  if (broker === undefined) return { ok: false, error: "Choose a valid broker." };
  const nextFollowUp = parseIstInput(formData.get("next_follow_up"));

  // A form without the Desk field leaves the stored desk alone.
  const { desk, ...fields } = parsed.data;
  const before = id ? await loadClientFor(staff, id) : null;
  if (id && !before) return { ok: false, error: "Client not found." };
  if (!(await isValidSource(fields.source, before?.source))) return { ok: false, error: "Choose a source from the list." };
  // Custom fields of the desk the lead will be on (feature: custom fields).
  const fieldDesk = clientDesk({ desk: formData.has("desk") ? desk : (before?.desk ?? null), type: fields.type, listing_type: fields.listing_type });
  const custom = await parseCustomFields(formData, fieldDesk, before?.custom_json ?? null);
  if (!custom.ok) return { ok: false, error: custom.error };
  const row = {
    ...fields,
    ...(formData.has("desk") ? { desk } : {}),
    ...(custom.values !== undefined ? { custom_json: custom.values } : {}),
    phone,
    broker_id: broker,
    next_follow_up: nextFollowUp,
  };

  if (id && before) {
    const dup = await db.one<{ id: string }>("SELECT id FROM clients WHERE phone = ? AND id <> ?", [phone, id]);
    if (dup) return { ok: false, error: staff.role === "admin" ? "Another client already has this phone number." : DUP_NEUTRAL };
    // A desk change can leave the lead on a stage the new desk doesn't have: back to "new".
    const newDesk = clientDesk({ desk: formData.has("desk") ? desk : before.desk, type: fields.type, listing_type: fields.listing_type });
    const stageOk = findStage(await stagesFor(newDesk), before.status);
    await db.update("clients", { ...row, ...(staff.role === "admin" ? { assigned_to: assignee } : {}) }, "id = ?", [id]);
    if (!stageOk) {
      // Race-safe and on the timeline: only while the lead is still in the stage it had.
      await changeClientStage(
        { id, status: before.status, desk: formData.has("desk") ? desk : before.desk, type: fields.type, listing_type: fields.listing_type },
        "new",
        { actorId: staff.userId, note: "The lead's new desk has no such stage, so it went back to New." },
      );
    }
    if (staff.role === "admin" && assignee !== before.assigned_to) {
      await logClientActivity({ clientId: id, type: "assigned", body: await assigneeName(assignee), actorId: staff.userId });
      notifyLeadAssigned(id, assignee, staff.userId);
    }
    // The lead is shown in the Leads drawer and on its own page: redraw both.
    revalidatePath("/admin/clients");
    revalidatePath(`/admin/clients/${id}`);
    return { ok: true, message: "Saved." };
  }

  const dup = await db.one<{ id: string; deleted_at: string | null }>("SELECT id, deleted_at FROM clients WHERE phone = ?", [phone]);
  if (dup) {
    // Agents get one neutral answer, so the form can't tell them whose lead a number is
    // (or that it is in Trash). Admins see everything anyway.
    if (staff.role !== "admin") return { ok: false, error: DUP_NEUTRAL };
    return { ok: false, error: dup.deleted_at ? "A client with this phone number is in Trash. Restore it from Trash." : "A client with this phone number already exists." };
  }
  const newId = uuid();
  await db.insert("clients", { id: newId, ...row, status: "new", assigned_to: assignee, created_by: staff.userId });
  await logClientActivity({ clientId: newId, type: "note", body: "Client added.", actorId: staff.userId });
  notifyLeadAssigned(newId, assignee, staff.userId);
  // Added from the Leads list's "Add lead" popup: open the new lead in the list's drawer.
  redirect(formData.get("after") === "drawer" ? `/admin/clients?lead=${newId}` : `/admin/clients/${newId}`);
}

async function assigneeName(id: string | null) {
  if (!id) return "Unassigned";
  const u = await db.one<{ name: string | null; email: string | null }>("SELECT name, email FROM users WHERE id = ?", [id]);
  return `Assigned to ${u?.name ?? u?.email ?? "agent"}`;
}

/** ActionState, plus `needsDeal` when an admin must record the deal first (the Won pop-up). */
export type StageState = { ok: boolean; error?: string; message?: string; needsDeal?: boolean } | null;

export async function changeClientStatus(_prev: StageState, formData: FormData): Promise<StageState> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, String(formData.get("id") ?? ""));
  if (!client) return { ok: false, error: "Client not found." };
  const status = String(formData.get("status") ?? "");
  // Stages of the client's own desk (feature: stages).
  const stage = findStage(await stagesFor(clientDesk(client)), status);
  if (!stage) return { ok: false, error: "Choose a stage." };
  const lostReason = opt(formData.get("lost_reason"));
  if (stage.kind === "lost" && !lostReason) return { ok: false, error: "Add a reason for losing this client." };
  if (status === client.status) return { ok: true, message: "No change." };
  if (await needsWonDeal(staff, client.id, stage)) return { ok: false, error: NEEDS_DEAL_ERROR, needsDeal: true };

  const moved = await changeClientStage(client, status, { actorId: staff.userId, lostReason });
  if (!moved) return { ok: false, error: "Someone else just changed this client's stage. Reload to see it." };
  await afterWonMove(client.id, stage, staff.userId);
  revalidatePath("/admin", "layout");
  return { ok: true, message: stage.kind === "won" ? "Stage updated. The deal is in Deals as commission pending for an admin." : "Stage updated." };
}

const LOGGABLE = ["note", "call", "whatsapp", "email", "meeting", "site_visit"] as const;

export async function addClientActivity(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, String(formData.get("client_id") ?? ""));
  if (!client) return { ok: false, error: "Client not found." };
  const type = String(formData.get("type") ?? "note");
  if (!(LOGGABLE as readonly string[]).includes(type)) return { ok: false, error: "Choose an activity type." };
  const body = opt(formData.get("body"));
  if (!body || body.length > 4000) return { ok: false, error: "Write a short note (up to 4000 characters)." };
  const propertyId = opt(formData.get("property_id"));
  const property = propertyId && isUuid(propertyId) ? await db.one<{ id: string }>("SELECT id FROM properties WHERE id = ?", [propertyId]) : null;

  const nextFollowUp = parseIstInput(formData.get("next_follow_up"));

  await logClientActivity({ clientId: client.id, type: type as (typeof LOGGABLE)[number], body, propertyId: property?.id, actorId: staff.userId });
  // A logged contact moves an early-stage lead along the pipeline (when the desk has those stages).
  if (type === "site_visit") await advanceStage(client.id, ["new", "contacted"], "site_visit", staff.userId);
  else if (type !== "note") await advanceStage(client.id, ["new"], "contacted", staff.userId);
  await db.update(
    "clients",
    {
      ...(type === "note" ? {} : { last_contact_at: new Date() }),
      next_follow_up: nextFollowUp ?? (formData.get("clear_follow_up") === "on" ? null : client.next_follow_up),
    },
    "id = ?",
    [client.id],
  );
  return { ok: true, message: "Logged." };
}

/**
 * "Mark as shared": the staff member sent this listing to the client themselves (WhatsApp
 * link); record it on the timeline. That is also what takes the pair off "New matches".
 */
export async function markListingShared(clientId: string, propertyId: string) {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, clientId);
  if (!client || !isUuid(propertyId)) return;
  // Live listings only, read through the public view.
  const listing = await db.one<{ id: string; reference_no: string; title: string }>(
    "SELECT id, reference_no, title FROM public_properties WHERE id = ?",
    [propertyId],
  );
  if (!listing) return;

  await logClientActivity({
    clientId: client.id,
    type: "whatsapp",
    body: `Shared listing ${listing.reference_no} · ${listing.title}`,
    propertyId: listing.id,
    actorId: staff.userId,
  });
  await advanceStage(client.id, ["new"], "contacted", staff.userId);
  await db.update("clients", { last_contact_at: new Date() }, "id = ?", [client.id]);
  revalidatePath("/admin", "layout");
}

/**
 * "Delete" a client = move it to Trash (soft delete, restorable for 30 days). Deleting
 * for good happens only from Trash (trash-actions.ts → deleteForever in lead-trash.ts,
 * which strips the timeline bodies like this action used to).
 */
export async function deleteClient(id: string) {
  const admin = await requireFullAdmin();
  if (isUuid(id)) await moveToTrash([id], admin.userId);
  revalidatePath("/admin/clients");
  redirect("/admin/clients");
}

// ---------------------------------------------------------------------------
// Enquiry conversations (staff side)
// ---------------------------------------------------------------------------

/** An enquiry this staff member may answer (admin: any; agent: their clients' enquiries). */
async function enquiryFor(staff: Staff, enquiryId: string) {
  if (!isUuid(enquiryId)) return null;
  const scope = clientScope(staff);
  return db.one<{ id: string; user_id: string | null; client_id: string | null; name: string; phone: string; reference_no: string | null }>(
    `SELECT e.id, e.user_id, e.client_id, e.name, e.phone, p.reference_no
       FROM enquiries e LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN properties p ON p.id = e.property_id
      WHERE e.id = ? AND ${staff.role === "admin" ? "1 = 1" : scope.sql}`,
    [enquiryId, ...scope.values],
  );
}

export async function replyToEnquiry(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const enquiry = await enquiryFor(staff, String(formData.get("enquiry_id") ?? ""));
  if (!enquiry) return { ok: false, error: "Enquiry not found." };
  const body = opt(formData.get("body"));
  if (!body || body.length > 2000) return { ok: false, error: "Write a reply (up to 2000 characters)." };

  await transaction(async (tx) => {
    await tx.insert("enquiry_messages", { id: uuid(), enquiry_id: enquiry.id, sender: "staff", author_id: staff.userId, body });
    // Replying means the member's earlier messages have been seen.
    await tx.run("UPDATE enquiry_messages SET read_at = UTC_TIMESTAMP(3) WHERE enquiry_id = ? AND sender = 'member' AND read_at IS NULL", [enquiry.id]);
    if (enquiry.client_id) {
      await logClientActivity({ clientId: enquiry.client_id, type: "whatsapp", body: `Replied in account: ${body}`, actorId: staff.userId }, tx);
      await tx.update("clients", { last_contact_at: new Date() }, "id = ?", [enquiry.client_id]);
      await advanceStage(enquiry.client_id, ["new"], "contacted", staff.userId, tx);
    }
  });
  // Nudge on WhatsApp; the reply itself is read in the account area.
  await notify(enquiry.phone, "enquiry_reply", [enquiry.name, enquiry.reference_no ?? "your enquiry", `${site.url}/account/enquiries`]);
  return { ok: true, message: enquiry.user_id ? "Reply sent." : "Reply saved. The visitor will see it once they sign in with this number." };
}

export async function markEnquiryRead(enquiryId: string) {
  const staff = await requireStaff();
  const enquiry = await enquiryFor(staff, enquiryId);
  if (!enquiry) return;
  await db.run("UPDATE enquiry_messages SET read_at = UTC_TIMESTAMP(3) WHERE enquiry_id = ? AND sender = 'member' AND read_at IS NULL", [enquiry.id]);
}

// ---------------------------------------------------------------------------
// Agents & brokers (admin)
// ---------------------------------------------------------------------------

const agentSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(254).nullable(),
  work_phone: z.string().trim().max(20).nullable(),
  role: z.enum(["agent", "admin"]),
  agent_type: z.enum(["agent", "broker", "auditor"]),
  desk: z.enum(["sale", "rent", "buy"]).nullable(),
  company: z.string().trim().max(120).nullable(),
  rera_no: z.string().trim().max(80).nullable(),
  commission_pct: z.number().min(0).max(100).nullable(),
  notes: z.string().trim().max(2000).nullable(),
});

export async function saveAgent(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireFullAdmin();
  const id = opt(formData.get("id"));
  const pct = opt(formData.get("commission_pct"));
  const parsed = agentSchema.safeParse({
    name: formData.get("name"),
    email: opt(formData.get("email")),
    work_phone: opt(formData.get("work_phone")),
    role: formData.get("role") ?? "agent",
    agent_type: formData.get("agent_type") ?? "agent",
    desk: opt(formData.get("desk")),
    company: opt(formData.get("company")),
    rera_no: opt(formData.get("rera_no")),
    commission_pct: pct === null ? null : Number(pct),
    notes: opt(formData.get("notes")),
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const isAdminRole = parsed.data.role === "admin";
  // Admins see every desk and partners have their own portal: neither keeps a desk.
  const data = {
    ...parsed.data,
    agent_type: isAdminRole ? null : parsed.data.agent_type,
    desk: isAdminRole || parsed.data.agent_type === "broker" ? null : parsed.data.desk,
  };
  const password = String(formData.get("password") ?? "");
  if (password) {
    const problem = passwordProblem(password, data);
    if (problem) return { ok: false, error: problem };
  }

  if (data.email) {
    const taken = await db.one<{ id: string }>("SELECT id FROM users WHERE email = ? AND id <> ?", [data.email, id ?? ""]);
    if (taken) return { ok: false, error: "Another account already uses this email." };
  }

  let userId = id;
  if (id) {
    const before = await db.one<Record<string, unknown> & { role: string; email: string | null }>(
      "SELECT name, email, work_phone, role, agent_type, desk, company, rera_no, commission_pct, notes FROM users WHERE id = ? AND role IN ('admin', 'agent')",
      [id],
    );
    if (!before) return { ok: false, error: "Agent not found." };
    if (id === admin.userId && data.role !== "admin") return { ok: false, error: "You can't remove your own admin access." };
    await db.update("users", data, "id = ?", [id]);
    // A changed email or role signs the account out everywhere.
    if (before.email !== data.email || before.role !== data.role) await db.run("DELETE FROM sessions WHERE user_id = ?", [id]);
    const changes: Record<string, unknown> = diffFields(before, data);
    if (password) changes.password = "reset";
    if (Object.keys(changes).length) {
      await logActivity({ entityType: "user", entityId: id, action: "edited", actorType: "admin", actorId: admin.userId, diff: changes });
    }
  } else {
    userId = uuid();
    await db.insert("users", { id: userId, ...data, is_active: true });
    await logActivity({
      entityType: "user",
      entityId: userId,
      action: "created",
      actorType: "admin",
      actorId: admin.userId,
      diff: { name: data.name, role: data.role },
    });
  }
  if (password) {
    await db.update("users", { password_hash: await hashPassword(password), password_changed_at: new Date() }, "id = ?", [userId]);
    if (id) await db.run("DELETE FROM sessions WHERE user_id = ?", [id]);
  }

  const message = id ? "Saved." : "User added.";
  let invite: InviteResult | null = null;
  if (!id && data.email && formData.get("send_welcome") === "on") invite = await sendInvite(userId!);
  if (!id) {
    const q = invite && !invite.ok ? `saved=${encodeURIComponent(message)}&error=${encodeURIComponent(invite.message)}` : `saved=${encodeURIComponent(invite ? `${message} ${invite.message}` : message)}`;
    redirect(`/admin/users/${userId}?${q}`);
  }
  return { ok: true, message };
}

/**
 * Invites a staff member to set their password: an email with the link, and the same
 * link on WhatsApp (to their work phone). Returns a message saying what happened to each.
 */
type InviteResult = {
  /** Every channel that was tried went through. */
  ok: boolean;
  /** "sent": all of them. "partial": at least one. "failed": none. */
  status: "sent" | "partial" | "failed";
  message: string;
};

async function sendInvite(userId: string): Promise<InviteResult> {
  const u = await db.one<{ name: string | null; email: string | null; work_phone: string | null }>(
    "SELECT name, email, work_phone FROM users WHERE id = ?",
    [userId],
  );
  // Staff sign in with email + password, so without an email there's nothing to invite to.
  if (!u?.email) return { ok: false, status: "failed", message: "This user has no email address, so they can't sign in and no invite was sent." };
  // One-time link: works once, for INVITE_MINUTES; a new invite retires the old one.
  const link = `${site.url}/admin/join?t=${await createInviteToken(userId)}`;
  const done: string[] = [];
  const failed: string[] = [];
  /** Channels that were skipped for a known reason; not a failure of this invite. */
  const skipped: string[] = [];

  try {
    const how = await sendMail({ to: u.email, ...(await welcomeEmail({ name: u.name, email: u.email, link })) });
    if (how === "sent") done.push(`email to ${u.email}`);
    else failed.push("email: not set up here, so it was only printed in the dev server terminal");
  } catch (e) {
    console.error("[invite] email failed", e);
    failed.push(`email to ${u.email}: ${mailErrorReason(e)}`);
  }

  const phone = u.work_phone ? normalizeIndianPhone(u.work_phone) : null;
  if (!phone) {
    failed.push(u.work_phone ? "WhatsApp: the phone number isn't a valid Indian mobile" : "WhatsApp: no phone number on file");
  } else {
    const live = await whatsappConnection();
    if (!live && process.env.NODE_ENV === "production") {
      // Nothing to send from yet: don't queue a message that can only fail.
      skipped.push("WhatsApp isn't connected yet (Settings → WhatsApp), so nothing was sent there");
    } else {
      const wa = await notify(phone, "staff_invite", [u.name?.split(" ")[0] || "there", link]);
      if (!wa.ok) failed.push(`WhatsApp to +${phone}: ${wa.error ?? "not sent"} (see Admin → WhatsApp log)`);
      // Template not added in Automations → WhatsApp notifications (or the number opted out): nothing went out.
      else if (wa.suppressed) failed.push("WhatsApp: the staff invite template isn't added in Automations → WhatsApp notifications, so nothing was sent");
      else if (!live) failed.push("WhatsApp: not set up here, so it was only printed in the dev server terminal");
      else done.push(`WhatsApp to +${phone}`);
    }
  }

  const sent = done.length ? `Invite sent by ${done.join(" and ")}.` : "";
  const notSent = failed.length ? `Not sent: ${failed.join("; ")}.` : "";
  const notes = skipped.length ? `${skipped.join("; ")}.` : "";
  return {
    ok: failed.length === 0 && done.length > 0,
    status: !done.length ? "failed" : failed.length ? "partial" : "sent",
    message: [sent, notSent, notes].filter(Boolean).join(" "),
  };
}

export type InviteState = { status: InviteResult["status"]; message: string } | null;

/** Re-sends the sign-in invite. The result is shown next to the button (see InviteButton). */
export async function sendAgentWelcome(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const admin = await requireFullAdmin();
  const id = String(formData.get("id") ?? "");
  if (!isUuid(id)) return { status: "failed", message: "User not found." };
  const res = await sendInvite(id);
  await logActivity({
    entityType: "user",
    entityId: id,
    action: "invite_sent",
    actorType: "admin",
    actorId: admin.userId,
    diff: { delivered: res.status !== "failed", result: res.message },
  });
  revalidatePath("/admin", "layout");
  return { status: res.status, message: res.message };
}

export async function setStaffActive(id: string, active: boolean) {
  const admin = await requireFullAdmin();
  if (!isUuid(id) || id === admin.userId) return;
  // An account in the bin is restored from the Bin, not switched back on here.
  const changed = await db.update("users", { is_active: active }, "id = ? AND role IN ('admin', 'agent') AND deleted_at IS NULL", [id]);
  if (!active) await db.run("DELETE FROM sessions WHERE user_id = ?", [id]);
  if (changed) {
    await logActivity({ entityType: "user", entityId: id, action: active ? "reactivated" : "deactivated", actorType: "admin", actorId: admin.userId });
  }
  revalidatePath("/admin", "layout");
}

/**
 * Moves a staff or partner account to the bin (admins only, never your own, never the last
 * active admin). It is switched off and signed out at once; an admin can restore it from the
 * Bin within 30 days, after which it is deleted for good (leads become unassigned, deals and
 * history keep their records without the name).
 */
export async function binStaff(id: string): Promise<{ ok: false; error: string } | void> {
  const admin = await requireFullAdmin();
  if (!isUuid(id)) return { ok: false, error: "Unknown user." };
  if (id === admin.userId) return { ok: false, error: "You can't move your own account to the bin." };
  const u = await db.one<{ name: string | null; email: string | null; role: string; agent_type: string | null; is_active: boolean | number }>(
    "SELECT name, email, role, agent_type, is_active FROM users WHERE id = ? AND role IN ('admin', 'agent') AND deleted_at IS NULL",
    [id],
  );
  if (!u) return { ok: false, error: "That account is no longer here." };
  if (u.role === "admin" && Number(u.is_active)) {
    const others = await db.count("SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1 AND deleted_at IS NULL AND id <> ?", [id]);
    if (!others) return { ok: false, error: "This is the only active admin. Make someone else an admin first." };
  }
  const done = await transaction(async (tx) => {
    const n = await tx.update("users", { deleted_at: new Date(), deleted_by: admin.userId, is_active: false }, "id = ? AND deleted_at IS NULL", [id]);
    if (!n) return false;
    await tx.run("DELETE FROM sessions WHERE user_id = ?", [id]);
    await recordInBin(tx, {
      kind: "user",
      entityId: id,
      label: u.name ?? u.email ?? "User",
      detail: [u.role === "admin" ? "Admin" : u.agent_type === "broker" ? "Partner" : "Agent", u.email].filter(Boolean).join(" · "),
      payload: { was_active: Boolean(Number(u.is_active)) },
      actorId: admin.userId,
    });
    return true;
  });
  if (!done) return { ok: false, error: "That account is already in the bin." };
  await logActivity({ entityType: "user", entityId: id, action: "binned", actorType: "admin", actorId: admin.userId, diff: { name: u.name, email: u.email, role: u.role } });
  revalidatePath("/admin", "layout");
  redirect(u.agent_type === "broker" ? "/admin/partners" : "/admin/users");
}

/**
 * Two-factor sign-in on/off for one staff user (admins only). On: the next request
 * asks for the authenticator code (and sets it up if they never have). Off: email and
 * password are enough.
 */
export async function setStaffMfa(id: string, on: boolean): Promise<{ ok: boolean; message?: string; error?: string }> {
  const admin = await requireFullAdmin();
  if (!isUuid(id)) return { ok: false, error: "Unknown user." };
  const target = await db.one<{ role: string; agent_type: AgentType | null }>("SELECT role, agent_type FROM users WHERE id = ? AND role IN ('admin', 'agent')", [id]);
  if (!target) return { ok: false, error: "Unknown user." };
  const lock = mfaLock(await getMfaPolicy(), mfaGroupOf(target.role, target.agent_type));
  if (lock) {
    return { ok: false, error: lock === "off" ? "Two-factor sign-in is switched off for the whole workspace. Change it in Settings → Security." : "Two-factor sign-in is compulsory for this group. Change it in Settings → Security." };
  }
  const changed = await db.update("users", { mfa_required: on }, "id = ? AND role IN ('admin', 'agent') AND mfa_required <> ?", [id, on]);
  if (changed) {
    await logActivity({ entityType: "user", entityId: id, action: on ? "mfa_on" : "mfa_off", actorType: "admin", actorId: admin.userId });
  }
  revalidatePath("/admin", "layout");
  return {
    ok: true,
    message: on
      ? "Two-factor sign-in is on. They'll be asked for their authenticator code (and set it up if needed) on their next page."
      : "Two-factor sign-in is off. Email and password are enough for this account now.",
  };
}

// ---------------------------------------------------------------------------
// Members: visitors and owners (admin)
// ---------------------------------------------------------------------------

export async function setMemberActive(id: string, active: boolean) {
  const admin = await requireAdminFor("users");
  if (!isUuid(id)) return;
  const changed = await db.update("users", { is_active: active }, "id = ? AND role = 'owner'", [id]);
  if (!active) await db.run("DELETE FROM sessions WHERE user_id = ?", [id]);
  if (changed) {
    await logActivity({ entityType: "user", entityId: id, action: active ? "unblocked" : "blocked", actorType: "admin", actorId: admin.userId });
  }
  revalidatePath("/admin", "layout");
}

/** Opens (or creates) the CRM client for a member's phone number. */
export async function openMemberClient(id: string) {
  const staff = await requireAdminFor("users");
  const m = await db.one<{ id: string; name: string | null; phone: string | null }>("SELECT id, name, phone FROM users WHERE id = ? AND role = 'owner'", [id]);
  if (!m?.phone) redirect("/admin/members");
  const existing = await db.one<{ id: string; deleted_at: string | null }>("SELECT id, deleted_at FROM clients WHERE phone = ?", [m.phone]);
  if (existing?.deleted_at) {
    // Opening a member's client on purpose brings it back out of Trash.
    await db.update("clients", { deleted_at: null, deleted_by: null }, "id = ?", [existing.id]);
    await logClientActivity({ clientId: existing.id, type: "restore", body: "Restored from Trash (opened from the member account).", actorId: staff.userId });
  }
  if (existing) redirect(`/admin/clients/${existing.id}`);
  const owns = await db.count("SELECT COUNT(*) FROM properties WHERE owner_id = ? AND status <> 'draft'", [m.id]);
  const clientId = uuid();
  await db.insert("clients", {
    id: clientId,
    name: m.name ?? "Member",
    phone: m.phone,
    type: owns ? "seller" : "buyer",
    status: "new",
    source: "website",
    property_types: [],
    created_by: staff.userId,
  });
  await logClientActivity({ clientId, type: "note", body: "Client created from member account.", actorId: staff.userId });
  redirect(`/admin/clients/${clientId}`);
}

// ---------------------------------------------------------------------------
// Own password (any staff)
// ---------------------------------------------------------------------------

export async function changeOwnPassword(_prev: ActionState, formData: FormData): Promise<ActionState> {
  // Own password only, so partners may use it too.
  const staff = await requireStaff({ allowPartner: true });
  if (await tooManyAttempts("password_change", staff.userId, 5, 15)) {
    return { ok: false, error: "Too many attempts. Try again in 15 minutes." };
  }
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const u = await db.one<{ password_hash: string | null; name: string | null }>("SELECT password_hash, name FROM users WHERE id = ?", [staff.userId]);
  const valid = await verifyPassword(current, u?.password_hash ?? null);
  await recordAttempt("password_change", staff.userId, valid);
  if (!valid) return { ok: false, error: "Your current password is incorrect." };
  if (next !== confirm) return { ok: false, error: "New passwords don't match." };
  if (next === current) return { ok: false, error: "Choose a password you haven't used here." };
  const problem = passwordProblem(next, staff);
  if (problem) return { ok: false, error: problem };

  await db.update("users", { password_hash: await hashPassword(next), password_changed_at: new Date() }, "id = ?", [staff.userId]);
  // Sign out everywhere, including here, so a leaked session dies with the old password.
  await db.run("DELETE FROM sessions WHERE user_id = ?", [staff.userId]);
  await logActivity({ entityType: "user", entityId: staff.userId, action: "password_changed", actorType: "admin", actorId: staff.userId });
  if ((await mailConfigured()) || process.env.NODE_ENV !== "production") {
    await sendMail({ to: staff.email, ...(await passwordChangedEmail({ name: u?.name ?? null })) }).catch(() => {});
  }
  await endSession("admin");
  redirect("/admin/login");
}
