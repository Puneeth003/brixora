import type { Metadata } from "next";
import Link from "next/link";
import { requireFullAdmin } from "@/lib/auth";
import { pendingDraftCount } from "@/lib/lead-matches";
import { TEMPLATES, metaTemplates, templateSettings } from "@/lib/whatsapp";
import { PageHeader } from "@/components/admin/ui";
import { WhatsAppTemplates } from "../../settings/WhatsAppTemplates";
import { AutomationTabs } from "../AutomationTabs";

export const metadata: Metadata = { title: "WhatsApp notifications" };

// Automations → WhatsApp notifications: the messages the website sends by itself when
// something happens (listing approved, enquiry forwarded, site visit booked, staff alerts,
// login codes…), and which approved Meta template each one uses. A message with no template
// added isn't sent. (Formerly Settings → WhatsApp templates.)
export default async function WhatsAppNotificationsPage() {
  const staff = await requireFullAdmin();
  const [settings, meta, matches] = await Promise.all([templateSettings(), metaTemplates(), pendingDraftCount(staff).catch(() => 0)]);
  const templates = TEMPLATES.map((t) => ({ ...t, ...settings[t.key] }));
  const on = templates.filter((t) => t.added).length;
  return (
    <>
      <AutomationTabs active="notifications" matches={matches} />
      <PageHeader
        title="WhatsApp notifications"
        count={templates.length}
        description={`Messages the website sends by itself when something happens. ${on} of ${templates.length} are switched on (a template is added). Remove a template to stop that message; add one to start it.`}
        actions={
          <Link href="/admin/templates" className="btn-secondary">
            Create or edit templates
          </Link>
        }
      />
      <section className="card p-6 sm:p-7">
        <WhatsAppTemplates templates={templates} meta={meta} />
      </section>
      {meta === null && (
        <p className="mt-3 px-1 text-xs text-[var(--s-muted)]">
          Your Meta templates and their previews appear here once a number is connected, or once WHATSAPP_TOKEN and WHATSAPP_WABA_ID are set in{" "}
          <Link href="/admin/settings?section=env" className="underline">
            Environment variables
          </Link>
          . Until then, type the name and language.
        </p>
      )}
      <p className="mt-4 text-sm text-[var(--s-muted)]">
        Your own WhatsApp flows (follow-ups, reminders, A/B tests) are built in{" "}
        <Link href="/admin/automations" className="font-bold underline">
          Journeys
        </Link>
        ; replies to customers who write in are in{" "}
        <Link href="/admin/automations/whatsapp-replies" className="font-bold underline">
          WhatsApp auto-replies
        </Link>
        .
      </p>
    </>
  );
}
