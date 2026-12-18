import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireFullAdmin } from "@/lib/auth";
import { pendingDraftCount } from "@/lib/lead-matches";
import { pendingApprovals } from "@/lib/message-approvals";
import { PageHeader } from "@/components/admin/ui";
import { AutomationTabs } from "../AutomationTabs";
import { ApprovalList } from "./ApprovalList";

export const metadata: Metadata = { title: "Messages to approve" };

// Automations → Messages to approve: journey messages and new-lead thank-yous set to
// "Review first" (lib/message-approvals). Property matches have their own queue.
export default async function ApprovalsPage() {
  const staff = await requireFullAdmin();
  await connection();
  const [rows, matches] = await Promise.all([pendingApprovals().catch(() => []), pendingDraftCount(staff).catch(() => 0)]);
  return (
    <>
      <AutomationTabs active="approvals" matches={matches} />
      <PageHeader
        title="Messages to approve"
        count={rows.length}
        description="Messages set to “Review first” wait here: in a journey (When to send on a WhatsApp or email step) or the thank-you to new leads (New-lead messages). Send or skip each one; the journey goes on after."
        actions={
          <Link href="/admin/matches" className="btn-secondary">
            Matches to approve{matches ? ` (${matches})` : ""}
          </Link>
        }
      />
      <ApprovalList
        items={rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          channel: r.channel,
          title: r.title,
          preview: r.preview,
          clientId: r.client_id,
          clientName: r.client_name,
          ownerName: r.owner_name,
          automationId: r.automation_id,
          phone: r.phone,
          to: r.channel === "email" ? (JSON.parse(r.payload ?? "{}") as { to?: string }).to ?? null : null,
          createdAt: r.created_at,
        }))}
      />
    </>
  );
}
