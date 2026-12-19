import type { Metadata } from "next";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listMedia, mediaUrl } from "@/lib/broadcast-media-store";
import { PageHeader } from "@/components/admin/ui";
import { MediaLibrary } from "./MediaLibrary";

export const metadata: Metadata = { title: "WhatsApp media" };

// WhatsApp → Media: images, videos and documents for template headers (migration 024).
// Uploaded here or from New broadcast, Live chat and Automations; copy a link or delete.
export default async function MediaPage() {
  await requireAdmin();
  await connection();
  const rows = await listMedia(undefined, 1000).catch(() => []);
  return (
    <>
      <PageHeader
        title="Media"
        count={rows.length}
        description="Images, videos and documents for WhatsApp templates with a media header. Everything uploaded in broadcasts, Live chat and automations is saved here too. Links are public (Meta downloads them for every message) but can't be guessed."
      />
      <MediaLibrary
        items={rows.map((m) => ({
          id: m.id,
          kind: m.kind,
          filename: m.filename,
          size: Number(m.size_bytes),
          url: mediaUrl(m.file_key),
          by: m.uploaded_by_name,
          createdAt: m.created_at,
        }))}
      />
    </>
  );
}
