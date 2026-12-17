import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireFullAdmin } from "@/lib/auth";
import { leadMatchSettings, pendingDraftCount } from "@/lib/lead-matches";
import { PageHeader } from "@/components/admin/ui";
import { MatchSettingsForm } from "../../matches/MatchSettingsForm";
import { AutomationTabs } from "../AutomationTabs";

export const metadata: Metadata = { title: "New-lead messages" };

// Automations → New-lead messages: the automatic thank-you to new leads, best matches
// prepared for approval (and for new listings), and optional automatic sending
// (lib/lead-matches settings). The matches themselves: Matches to approve.
export default async function NewLeadMessagesPage() {
  const staff = await requireFullAdmin();
  await connection();
  const [settings, matches] = await Promise.all([leadMatchSettings(), pendingDraftCount(staff).catch(() => 0)]);
  return (
    <>
      <AutomationTabs active="new-leads" matches={matches} />
      <PageHeader
        title="New-lead messages"
        description="What new leads get on WhatsApp by themselves, and how their best property matches are prepared."
        actions={
          <Link href="/admin/matches" className="btn-secondary">
            Matches to approve{matches ? ` (${matches})` : ""}
          </Link>
        }
      />
      <div className="max-w-3xl">
        <MatchSettingsForm initial={settings} open />
      </div>
    </>
  );
}
