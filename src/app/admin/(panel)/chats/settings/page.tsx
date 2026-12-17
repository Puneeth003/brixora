import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/admin/ui";
import { WhatsAppTabs } from "../../(whatsapp)/WhatsAppTabs";
import { QuickReplies } from "./ChatSettings";

export const metadata: Metadata = { title: "Quick replies" };

export default async function ChatSettingsPage() {
  await requireFullAdmin();
  const quick = await db.all<{ id: number; shortcut: string; body: string }>("SELECT id, shortcut, body FROM wa_quick_replies ORDER BY shortcut");
  return (
    <>
      <WhatsAppTabs />
      <PageHeader
        title="Quick replies"
        description="Saved answers your team types with “/” in Live chat."
        actions={
          <Link href="/admin/chats" className="btn-secondary">
            ← Back to chats
          </Link>
        }
      />
      <p className="mb-5 rounded-2xl bg-[var(--s-brand-soft)] px-4 py-3 text-sm font-semibold text-[var(--s-text-2)]">
        Welcome, away and keyword auto-replies are in{" "}
        <Link href="/admin/automations/whatsapp-replies" className="underline">
          Automations → WhatsApp auto-replies
        </Link>
        .
      </p>
      <div className="max-w-2xl">
        <QuickReplies initial={quick} />
      </div>
    </>
  );
}
