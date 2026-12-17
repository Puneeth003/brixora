import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { inboxSettings } from "@/lib/wa-inbox";
import { PageHeader } from "@/components/admin/ui";
import { WhatsAppTabs } from "../../(whatsapp)/WhatsAppTabs";
import { ChatSettingsForm, QuickReplies } from "./ChatSettings";

export const metadata: Metadata = { title: "Live chat settings" };

export default async function ChatSettingsPage() {
  await requireFullAdmin();
  const [settings, quick] = await Promise.all([inboxSettings(), db.all<{ id: number; shortcut: string; body: string }>("SELECT id, shortcut, body FROM wa_quick_replies ORDER BY shortcut")]);
  return (
    <>
      <WhatsAppTabs />
      <PageHeader
        title="Live chat settings"
        description="Automatic replies, business hours and the saved answers your team types with “/”."
        actions={
          <Link href="/admin/chats" className="btn-secondary">
            ← Back to chats
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <ChatSettingsForm initial={settings} />
        <QuickReplies initial={quick} />
      </div>
    </>
  );
}
