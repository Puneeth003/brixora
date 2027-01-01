import Link from "next/link";
import { pendingApprovalCount } from "@/lib/message-approvals";

// Sub-navigation for Automations (admins): everything that runs by itself lives here.
//   Journeys            the drag-and-click builder (lib/automations)
//   Lead routing        auto-assign on / off and the assignment rules (lib/assign, assign-rules)
//   WhatsApp replies    welcome, away and keyword auto-replies (lib/wa-inbox settings)
//   WhatsApp notifications  the messages the website sends on events, and their templates
//   New-lead messages   thank-you, auto-picked matches, auto-send (lib/lead-matches settings)
//   Messages to approve journey messages and thank-yous set to "Review first" (lib/message-approvals)
//   Matches to approve  the matches waiting for someone to send (/admin/matches)
// The sidebar has one Automations item for all of them.

export type AutomationTab = "journeys" | "routing" | "replies" | "notifications" | "new-leads" | "approvals" | "matches";

const TABS: { key: AutomationTab; href: string; label: string }[] = [
  { key: "journeys", href: "/admin/automations", label: "Journeys" },
  { key: "routing", href: "/admin/automations/routing", label: "Lead routing" },
  { key: "replies", href: "/admin/automations/whatsapp-replies", label: "WhatsApp auto-replies" },
  { key: "notifications", href: "/admin/automations/whatsapp-notifications", label: "WhatsApp notifications" },
  { key: "new-leads", href: "/admin/automations/new-leads", label: "New-lead messages" },
  { key: "approvals", href: "/admin/automations/approvals", label: "Messages to approve" },
  { key: "matches", href: "/admin/matches", label: "Matches to approve" },
];

export async function AutomationTabs({ active, matches = 0 }: { active: AutomationTab; matches?: number }) {
  const approvals = await pendingApprovalCount();
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
    <nav aria-label="Automations" className="max-w-full overflow-x-auto">
      <div className="inline-flex gap-0.5 rounded-2xl bg-[var(--s-seg)] p-1">
        {TABS.map((t) => {
          const on = active === t.key;
          const count = t.key === "matches" ? matches : t.key === "approvals" ? approvals : 0;
          return (
            <Link
              key={t.key}
              href={t.href}
              aria-current={on ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold whitespace-nowrap transition-colors ${
                on ? "bg-white text-[var(--s-text)] shadow-[0_1px_3px_rgba(10,16,12,0.1)]" : "text-[var(--s-muted)] hover:text-[var(--s-text)]"
              }`}
            >
              {t.label}
              {count > 0 && <span className="rounded-md bg-amber-100 px-1.5 py-px text-[11px] font-bold text-amber-800 tabular-nums">{count}</span>}
            </Link>
          );
        })}
      </div>
    </nav>
      {/* The WhatsApp screens open these two; a way back to them. */}
      {(active === "replies" || active === "notifications") && (
        <Link href="/admin/chats" className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-sm">
          <span aria-hidden>←</span>
          Back to WhatsApp
        </Link>
      )}
    </div>
  );
}
