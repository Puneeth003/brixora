import Link from "next/link";

/**
 * Sub-navigation for Automations (admins): the journeys, and the auto-picked listings
 * waiting for approval (/admin/matches, lib/lead-matches). The sidebar has one item for both.
 */
export function AutomationTabs({ active, matches }: { active: "journeys" | "matches"; matches: number }) {
  const tabs = [
    { key: "journeys", href: "/admin/automations", label: "Journeys", count: 0 },
    { key: "matches", href: "/admin/matches", label: "Matches to approve", count: matches },
  ];
  return (
    <nav aria-label="Automations" className="mb-6 max-w-full overflow-x-auto">
      <div className="inline-flex gap-0.5 rounded-2xl bg-[var(--s-seg)] p-1">
        {tabs.map((t) => {
          const on = active === t.key;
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
              {t.count > 0 && <span className="rounded-md bg-amber-100 px-1.5 py-px text-[11px] font-bold text-amber-800 tabular-nums">{t.count}</span>}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
