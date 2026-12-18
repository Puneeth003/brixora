import Link from "next/link";

// The Settings side menu, shared by /admin/settings (sections by ?section=) and the lead
// setup pages under /admin/settings/… (each its own route, owned by its feature).

export const SETTINGS_SECTIONS = [
  { key: "profile", label: "Profile", hint: "Your name, phone and password", adminOnly: false },
  { key: "organization", label: "Organization", hint: "Colours, listings and verification", adminOnly: true },
  { key: "users", label: "Users & roles", hint: "Staff accounts and workload", adminOnly: true },
  { key: "whatsapp", label: "WhatsApp", hint: "Cloud API number and health check", adminOnly: true },
  { key: "env", label: "Environment variables", hint: "WhatsApp keys", adminOnly: true },
  { key: "security", label: "Security", hint: "Sign-in and integrations", adminOnly: true },
] as const;
export type SettingsSectionKey = (typeof SETTINGS_SECTIONS)[number]["key"];

/** Lead setup pages (admins). Each is a route of its own. */
export const LEAD_SETUP_PAGES = [
  { key: "lead-stages", href: "/admin/settings/lead-stages", label: "Lead stages & fields", hint: "Pipeline per desk, time limits, custom fields" },
  { key: "lead-tags", href: "/admin/settings/lead-tags", label: "Lead tags", hint: "Coloured tags for leads" },
  { key: "lead-sources", href: "/admin/settings/lead-sources", label: "Lead sources & integrations", hint: "Sources, portal and website webhooks" },
  { key: "facebook-ads", href: "/admin/settings/facebook-ads", label: "Facebook & Instagram ads", hint: "Lead Ads forms into the CRM" },
  { key: "teams", href: "/admin/settings/teams", label: "Teams", hint: "Teams, managers and team leads" },
] as const;
/** Deal setup pages (admins). */
export const DEAL_SETUP_PAGES = [{ key: "commission", href: "/admin/settings/commission", label: "Commission", hint: "Standard brokerage fee and shares" }] as const;
/** Data pages (full admins only). */
export const DATA_PAGES = [{ key: "backup", href: "/admin/settings/backup", label: "Backup", hint: "Download the whole database (.sql)" }] as const;
export type LeadSetupKey = (typeof LEAD_SETUP_PAGES)[number]["key"] | (typeof DEAL_SETUP_PAGES)[number]["key"] | (typeof DATA_PAGES)[number]["key"];

function NavLink({ href, label, hint, on }: { href: string; label: string; hint: string; on: boolean }) {
  return (
    <li className="shrink-0">
      <Link
        href={href}
        aria-current={on ? "page" : undefined}
        className={`block rounded-xl px-3 py-2 text-sm font-bold transition-colors ${
          on ? "bg-white text-[var(--s-text)] shadow-[0_1px_3px_rgba(10,16,12,0.1)]" : "text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--s-text)]"
        }`}
      >
        {label}
        <span className="hidden text-xs font-medium text-[var(--s-muted)] md:block">{hint}</span>
      </Link>
    </li>
  );
}

export function SettingsNav({ active, isAdmin }: { active: SettingsSectionKey | LeadSetupKey; isAdmin: boolean }) {
  const sections = SETTINGS_SECTIONS.filter((s) => isAdmin || !s.adminOnly);
  return (
    <nav aria-label="Settings sections" className="md:w-60 md:shrink-0">
      <ul className="flex gap-1 overflow-x-auto md:flex-col">
        {sections.map((s) => (
          <NavLink key={s.key} href={`/admin/settings?section=${s.key}`} label={s.label} hint={s.hint} on={s.key === active} />
        ))}
        {isAdmin && (
          <>
            <li className="hidden px-3 pt-4 pb-1 text-[11px] font-extrabold tracking-[0.08em] text-[var(--s-muted)] uppercase md:block">Leads</li>
            {LEAD_SETUP_PAGES.map((p) => (
              <NavLink key={p.key} href={p.href} label={p.label} hint={p.hint} on={p.key === active} />
            ))}
            <li className="hidden px-3 pt-4 pb-1 text-[11px] font-extrabold tracking-[0.08em] text-[var(--s-muted)] uppercase md:block">Deals</li>
            {DEAL_SETUP_PAGES.map((p) => (
              <NavLink key={p.key} href={p.href} label={p.label} hint={p.hint} on={p.key === active} />
            ))}
            <li className="hidden px-3 pt-4 pb-1 text-[11px] font-extrabold tracking-[0.08em] text-[var(--s-muted)] uppercase md:block">Data</li>
            {DATA_PAGES.map((p) => (
              <NavLink key={p.key} href={p.href} label={p.label} hint={p.hint} on={p.key === active} />
            ))}
          </>
        )}
      </ul>
    </nav>
  );
}

/** Frame for a lead setup page: the Settings menu on the left, the page on the right. */
export function SettingsFrame({ active, title, description, actions, children }: { active: LeadSetupKey; title: string; description?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="mb-1 text-[13px] font-bold text-[var(--s-muted)]">
            <Link href="/admin/settings" className="hover:text-[var(--brand)]">
              Settings
            </Link>
          </p>
          <h1 className="text-[28px] leading-tight font-extrabold tracking-tight text-[var(--s-text)]">{title}</h1>
          {description && <p className="mt-1 text-sm text-[var(--s-muted)]">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <SettingsNav active={active} isAdmin />
        <div className="min-w-0 flex-1 space-y-6">{children}</div>
      </div>
    </div>
  );
}
