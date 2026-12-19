"use server";

import { revalidatePath } from "next/cache";
import { requireAdminFor, requireStaff } from "@/lib/auth";
import { deleteMedia, listMedia, mediaUrl, storeHeaderMedia } from "@/lib/broadcast-media-store";
import type { HeaderKind, MediaUploadResult } from "@/lib/broadcast-media";

// WhatsApp → Media: the images, videos and documents used as template headers.

/** Upload on the Media screen. */
export async function uploadMediaAction(form: FormData): Promise<MediaUploadResult> {
  const staff = await requireAdminFor("whatsapp");
  const r = await storeHeaderMedia(form.get("file"), String(form.get("kind") ?? ""), staff.userId);
  revalidatePath("/admin/media");
  return r;
}

export async function deleteMediaAction(id: string): Promise<{ ok: boolean; error?: string }> {
  await requireAdminFor("whatsapp");
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Unknown file." };
  const r = await deleteMedia(id);
  revalidatePath("/admin/media");
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/** "Choose from Media" in the upload boxes (broadcasts, live chat, automations). */
export async function pickableMedia(kind: HeaderKind): Promise<{ url: string; filename: string; created_at: string }[]> {
  await requireStaff();
  if (!["IMAGE", "VIDEO", "DOCUMENT"].includes(kind)) return [];
  const rows = await listMedia(kind, 200).catch(() => []);
  return rows.map((m) => ({ url: mediaUrl(m.file_key), filename: m.filename, created_at: m.created_at }));
}
