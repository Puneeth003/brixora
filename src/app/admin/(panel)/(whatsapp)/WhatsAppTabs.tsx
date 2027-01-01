"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/admin/chats", label: "Live chat" },
  { href: "/admin/broadcasts", label: "Broadcasts" },
  { href: "/admin/templates", label: "Templates" },
  { href: "/admin/messages", label: "Message log" },
  { href: "/admin/media", label: "Media" },
  { href: "/admin/broadcasts/opt-outs", label: "Opt-outs" },
];

/** Sub-navigation for the WhatsApp screens (the sidebar has a single WhatsApp item). */
export function WhatsAppTabs() {
  const pathname = usePathname();
  // The longest matching prefix wins, so /admin/broadcasts/opt-outs isn't also "Broadcasts".
  const active = TABS.filter((t) => pathname === t.href || pathname.startsWith(`${t.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
    <nav aria-label="WhatsApp" className="max-w-full overflow-x-auto">
      <div className="inline-flex gap-0.5 rounded-2xl bg-[var(--s-seg)] p-1">
        {TABS.map((t) => {
          const on = active === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={on ? "page" : undefined}
              className={`rounded-xl px-4 py-2 text-sm font-bold whitespace-nowrap transition-colors ${
                on ? "bg-white text-[var(--s-text)] shadow-[0_1px_3px_rgba(10,16,12,0.1)]" : "text-[var(--s-muted)] hover:text-[var(--s-text)]"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </div>
    </nav>
      {/* Auto-replies, notifications and WhatsApp journeys live in Automations, a separate
          section: a button, not a tab, so it doesn't look like it stays inside WhatsApp. */}
      <Link href="/admin/automations/whatsapp-replies" className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-sm">
        WhatsApp automations
        <span aria-hidden>→</span>
      </Link>
    </div>
  );
}
