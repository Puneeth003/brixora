"use server";

import { copyToBin } from "@/lib/bin";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { db, uuid } from "@/lib/db";
import { loadClientFor, logClientActivity } from "@/lib/crm";
import { LEAD_FILES_PER_LEAD, LeadFileError, storeLeadFile } from "@/lib/lead-files";
import { removeFile } from "@/lib/storage";
import type { ActionState } from "@/lib/types";

// Files on a lead. Anyone who can see the lead (loadClientFor: never a lead in Trash)
// uploads and opens files; deleting is for the uploader or an admin.

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

export async function uploadLeadFile(formData: FormData): Promise<ActionState> {
  const staff = await requireStaff();
  const client = await loadClientFor(staff, String(formData.get("client_id") ?? ""));
  if (!client) return { ok: false, error: "Lead not found." };
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "No file received." };
  const count = await db.count("SELECT COUNT(*) FROM client_files WHERE client_id = ?", [client.id]);
  if (count >= LEAD_FILES_PER_LEAD) return { ok: false, error: `A lead can hold up to ${LEAD_FILES_PER_LEAD} files. Delete some first.` };

  let stored: Awaited<ReturnType<typeof storeLeadFile>>;
  try {
    stored = await storeLeadFile(file, client.id);
  } catch (e) {
    if (e instanceof LeadFileError) return { ok: false, error: e.message };
    console.error("[lead-files] upload failed", e);
    return { ok: false, error: "Upload failed. Please try again." };
  }
  try {
    await db.insert("client_files", {
      id: uuid(),
      client_id: client.id,
      storage_path: stored.storagePath,
      original_name: stored.originalName,
      mime: stored.mime,
      size_bytes: stored.sizeBytes,
      uploaded_by: staff.userId,
    });
  } catch (e) {
    // The lead may have been deleted meanwhile; don't leave an orphan file behind.
    await removeFile("lead-files", stored.storagePath).catch(() => {});
    console.error("[lead-files] insert failed", e);
    return { ok: false, error: "Upload failed. Please try again." };
  }
  await logClientActivity({ clientId: client.id, type: "file", body: `Added ${stored.originalName}`, actorId: staff.userId });
  revalidatePath(`/admin/clients/${client.id}`);
  return { ok: true, message: "Uploaded." };
}

export async function deleteLeadFile(fileId: string): Promise<ActionState> {
  const staff = await requireStaff();
  if (!isUuid(fileId)) return { ok: false, error: "File not found." };
  const f = await db.one<{ id: string; client_id: string; storage_path: string; original_name: string; uploaded_by: string | null }>(
    "SELECT id, client_id, storage_path, original_name, uploaded_by FROM client_files WHERE id = ?",
    [fileId],
  );
  if (!f || !(await loadClientFor(staff, f.client_id))) return { ok: false, error: "File not found." };
  if (staff.role !== "admin" && f.uploaded_by !== staff.userId) return { ok: false, error: "Only the person who uploaded it or an admin can delete this file." };
  // The file stays in storage while it is in the bin; it is removed when deleted for good.
  const binned = await copyToBin({
    kind: "lead_file",
    entityId: f.id,
    label: f.original_name,
    detail: (await db.one<{ name: string }>("SELECT name FROM clients WHERE id = ?", [f.client_id]))?.name ?? null,
    actorId: staff.userId,
    tables: [{ table: "client_files", where: "id = ?", values: [f.id] }],
    files: [{ bucket: "lead-files", path: f.storage_path }],
  });
  if (binned) {
    await logClientActivity({ clientId: f.client_id, type: "file", body: `Moved ${f.original_name} to the bin`, actorId: staff.userId });
  }
  revalidatePath(`/admin/clients/${f.client_id}`);
  return { ok: true, message: "File moved to the bin." };
}
