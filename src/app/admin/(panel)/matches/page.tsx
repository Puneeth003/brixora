import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { pendingDrafts } from "@/lib/lead-matches";
import { publicImageUrl } from "@/lib/site";
import { templateSettings } from "@/lib/whatsapp";
import { Empty, PageHeader } from "@/components/admin/ui";
import { MatchDraftCard, type DraftView } from "./MatchDraftCard";
import { AutomationTabs } from "../automations/AutomationTabs";

export const metadata: Metadata = { title: "Matches to approve" };

// Leads → Matches to approve: listings the site picked for new leads (and for leads a new
// listing suits). Nothing reaches the client until the lead owner or an admin sends it.
export default async function MatchesPage() {
  const staff = await requireStaff();
  await connection();
  const isAdmin = staff.role === "admin";
  const [drafts, templates] = await Promise.all([pendingDrafts(staff), templateSettings()]);

  const missing = (["enquiry_welcome", "matches_ready", "new_listing_for_you", "staff_matches_pending", "staff_new_lead"] as const).filter((k) => !templates[k].added);
  const views: DraftView[] = drafts.map((d) => ({
    id: d.id,
    kind: d.kind,
    createdAt: d.created_at,
    client: d.client,
    listings: d.listings.map((l) => ({ ...l, img: publicImageUrl(l.cover_path) })),
  }));

  return (
    <>
      {/* Admins reach this page from Automations; agents straight from the sidebar. */}
      {isAdmin && <AutomationTabs active="matches" matches={drafts.length} />}
      <PageHeader
        title="Matches to approve"
        description="Properties picked for your leads. Check them, remove any that don't fit, and send. Nothing goes to the client until you do."
      />

      {missing.length > 0 && (
        <p className="mb-5 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">
          Not set up in WhatsApp yet: {missing.join(", ")}.{" "}
          {isAdmin ? (
            <>
              Create them from <Link href="/admin/templates" className="underline">WhatsApp → Templates</Link> (Create all missing). Until then, Send gives you a
              link to share from your own WhatsApp.
            </>
          ) : (
            "Until an admin adds them, Send gives you a link to share from your own WhatsApp."
          )}
        </p>
      )}

      {isAdmin && (
        <p className="mb-5 text-sm text-[var(--s-muted)]">
          Thank-you message, how matches are picked and automatic sending:{" "}
          <Link href="/admin/automations/new-leads" className="font-bold underline">
            Automations → New-lead messages
          </Link>
          .
        </p>
      )}

      {views.length ? (
        <ul className="space-y-4">
          {views.map((d) => (
            <MatchDraftCard key={d.id} draft={d} />
          ))}
        </ul>
      ) : (
        <Empty>
          Nothing waiting. New website and Facebook leads get their best matches here automatically, and so do leads a newly approved listing suits.
        </Empty>
      )}
    </>
  );
}
