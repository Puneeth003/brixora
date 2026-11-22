import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { allTags, tagUsage } from "@/lib/lead-tags";
import { SettingsFrame } from "../SettingsNav";
import { TagLibrary } from "./TagLibrary";

export const metadata: Metadata = { title: "Lead tags" };

// Settings → Lead tags: the tag library staff pick from on leads (add, rename, recolour,
// reorder, turn off, delete unused). Admins only; every action re-checks that.
export default async function LeadTagsSettingsPage() {
  await requireAdmin();
  return (
    <SettingsFrame
      active="lead-tags"
      title="Lead tags"
      description="Coloured labels your team puts on leads, like “NRI”, “Loan needed” or “Ready to move”. Filter the Clients list and board by them."
    >
      <Suspense fallback={<div className="card h-48 animate-pulse" />}>
        <Library />
      </Suspense>
    </SettingsFrame>
  );
}

async function Library() {
  await connection();
  const [tags, usage] = await Promise.all([allTags(), tagUsage().catch(() => new Map<number, number>())]);
  return <TagLibrary tags={tags.map((t) => ({ ...t, used: usage.get(t.id) ?? 0 }))} />;
}
