import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAdmin } from "@/lib/auth";
import { inboxSettings } from "@/lib/wa-inbox";
import { pendingDraftCount } from "@/lib/lead-matches";
import { PageHeader } from "@/components/admin/ui";
import { ChatSettingsForm } from "../../chats/settings/ChatSettings";
import { AutomationTabs } from "../AutomationTabs";

export const metadata: Metadata = { title: "WhatsApp auto-replies" };

// Automations → WhatsApp auto-replies: the welcome message, business hours and away message,
// keyword replies, and what happens to new numbers (lib/wa-inbox settings). Quick replies the
// team types with "/" stay with Live chat (/admin/chats/settings).
export default async function WhatsAppRepliesPage() {
  const staff = await requireFullAdmin();
  const [settings, matches] = await Promise.all([inboxSettings(), pendingDraftCount(staff).catch(() => 0)]);
  return (
    <>
      <AutomationTabs active="replies" matches={matches} />
      <PageHeader
        title="WhatsApp auto-replies"
        description="Answers sent by themselves when customers write to your WhatsApp number. For longer journeys (wait, check, follow up), use Journeys with the “WhatsApp message received” trigger."
        actions={
          <Link href="/admin/chats/settings" className="btn-secondary">
            Quick replies for the team
          </Link>
        }
      />
      <div className="max-w-3xl">
        <ChatSettingsForm initial={settings} />
      </div>
    </>
  );
}
