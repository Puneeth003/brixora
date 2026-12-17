"use server";

import { copyToBin } from "@/lib/bin";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadClientFor, logClientActivity } from "@/lib/crm";
import { logActivity } from "@/lib/activity";
import type { ActionState } from "@/lib/types";

// Quick notes on a lead: client_activities rows of type 'note' (no separate table).
// Anyone who can see the lead adds notes; only the author edits a note (edited_at marks
// it); the author or an admin deletes it. Every action re-checks the lead (loadClientFor,
// never a lead in Trash).

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const MAX = 4000;

type NoteRow = { id: string; client_id: string; actor_id: string | null; body: string | null; edited_at: string | null };

function readBody(formData: FormData) {
  const body = String(formData.get("body") ?? "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!body) return { error: "Write something first." } as const;
  if (body.length > MAX) return { error: `Keep a note under ${MAX} characters.` } as const;
  return { body } as const;
}

export async function addNote(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, String(formData.get("client_id") ?? ""));
  if (!client) return { ok: false, error: "Lead not found." };
  const f = readBody(formData);
  if ("error" in f) return { ok: false, error: f.error };
  await logClientActivity({ clientId: client.id, type: "note", body: f.body, actorId: staff.userId });
  revalidatePath(`/admin/clients/${client.id}`);
  return { ok: true, message: "Note added." };
}

async function loadNote(noteId: unknown) {
  if (!isUuid(noteId)) return null;
  return db.one<NoteRow>("SELECT id, client_id, actor_id, body, edited_at FROM client_activities WHERE id = ? AND type = 'note'", [noteId]);
}

export async function editNote(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const note = await loadNote(formData.get("id"));
  if (!note || !(await loadClientFor(staff, note.client_id))) return { ok: false, error: "Note not found." };
  if (note.actor_id !== staff.userId) return { ok: false, error: "You can only edit your own notes." };
  const f = readBody(formData);
  if ("error" in f) return { ok: false, error: f.error };
  if (f.body === note.body) return { ok: true, message: "No changes." };
  // Only if nobody (the author in another tab) saved it since this form was opened.
  const seen = String(formData.get("edited_at") ?? "");
  if (seen && Number.isNaN(new Date(seen).getTime())) return { ok: false, error: "Refresh the page and try again." };
  const res = await db.run(
    `UPDATE client_activities SET body = ?, edited_at = UTC_TIMESTAMP(3)
      WHERE id = ? AND type = 'note' AND actor_id = ? AND ${seen ? "edited_at = ?" : "edited_at IS NULL"}`,
    [f.body, note.id, staff.userId, ...(seen ? [new Date(seen)] : [])],
  );
  if (!res.affectedRows) return { ok: false, error: "This note changed meanwhile. Refresh and try again." };
  revalidatePath(`/admin/clients/${note.client_id}`);
  return { ok: true, message: "Note saved." };
}

export async function deleteNote(noteId: string): Promise<ActionState> {
  const staff = await requireStaff();
  const note = await loadNote(noteId);
  if (!note || !(await loadClientFor(staff, note.client_id))) return { ok: false, error: "Note not found." };
  const own = note.actor_id === staff.userId;
  if (!own && staff.role !== "admin") return { ok: false, error: "You can only delete your own notes." };
  const binned = await copyToBin({
    kind: "note",
    entityId: note.id,
    label: (note.body ?? "Note").replace(/\s+/g, " ").slice(0, 80) || "Note",
    detail: await leadName(note.client_id),
    actorId: staff.userId,
    tables: [{ table: "client_activities", where: `id = ? AND type = 'note'${own ? " AND actor_id = ?" : ""}`, values: [note.id, ...(own ? [staff.userId] : [])] }],
  });
  if (binned) {
    // The timeline row is gone; keep an audit trail of who removed what.
    await logActivity({
      entityType: "client",
      entityId: note.client_id,
      action: "note_deleted",
      actorType: "admin",
      actorId: staff.userId,
      diff: { author: note.actor_id, body: (note.body ?? "").slice(0, 500) },
    });
  }
  revalidatePath(`/admin/clients/${note.client_id}`);
  return { ok: true, message: "Note moved to the bin." };
}

async function leadName(clientId: string) {
  return (await db.one<{ name: string }>("SELECT name FROM clients WHERE id = ?", [clientId]))?.name ?? null;
}
