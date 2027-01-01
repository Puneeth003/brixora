"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { setDeskView } from "@/app/admin/desk-actions";
import { NAV_ICONS } from "./NavIcons";
import { deskLabel, type Desk } from "@/lib/desks";
import { AGENT_DEFAULT, permissionForPath, type PermissionKey } from "@/lib/permissions";

type Counts = {
  saleSubmissions: number;
  rentSubmissions: number;
  saleRequests: number;
  rentRequests: number;
  failed: number;
  followUps: number;
  unread: number;
  /** Buyer / tenant site visits to confirm or due today (Leads). */
  leadVisits: number;
  /** Open site audits (the auditor's check), per listing type. */
  saleVisits: number;
  rentVisits: number;
  enquiries: number;
  /** New leads per side, for the admin's Sale leads / Rent leads links. */
  saleLeads: number;
  rentLeads: number;
  /** The signed-in person's open reminders due by the end of today (Leads → My reminders). */
  reminders: number;
  /** WhatsApp chats with unread customer messages (Live chat). */
  chats?: number;
  /** Lead matches waiting for approval that this person may send (Leads → Matches to approve). */
  matches?: number;
  /** Admins: journey / thank-you messages set to "Review first" (Automations → Messages to approve). */
  approvals?: number;
  /** Leads offered to this person (admins: every open offer) waiting for someone to take them (Leads to claim). */
  claims?: number;
};
type Item = {
  href: string;
  label: string;
  icon: string;
  count?: number;
  tone?: "warn" | "bad";
  /** Other paths that highlight this item. */
  match?: string[];
};
type Section = {
  title?: string;
  items: Item[];
  /** Starts folded (the "More" group); opens itself when one of its pages is open. */
  collapsible?: boolean;
};

export type NavContext = {
  role: "admin" | "agent";
  /** Channel partner (agent_type 'broker'): sees only the partner portal. */
  isPartner: boolean;
  /** The desk the lists are filtered by: an agent's own desk, or the admin's last choice. null = all desks. */
  desk: Desk | null;
  /** Agents and auditors: the pages ticked for them (permissions.ts). null = admin (everything). */
  perms?: PermissionKey[] | null;
};

// Sidebar (admins): Sale / Rent tabs on top, then that tab's listings section, Leads, and
// everything else folded under More. Opening a More page keeps the chosen Sale / Rent / All
// view: those pages just don't filter by it.
function sectionsFor({ role, isPartner, desk, perms }: NavContext, counts: Counts): Section[] {
  if (isPartner) {
    return [
      {
        items: [
          { href: "/admin/partner", label: "Dashboard", icon: "dashboard" },
          { href: "/admin/partner/leads/new", label: "Submit a lead", icon: "lead" },
          { href: "/admin/partner/leads", label: "My leads", icon: "clients" },
          { href: "/admin/partner/properties/new", label: "Submit a property", icon: "submissions" },
          { href: "/admin/partner/properties", label: "My properties", icon: "listings" },
          { href: "/admin/partner/commission", label: "My commission", icon: "deals" },
        ],
      },
      { title: "Account", items: [{ href: "/admin/settings", label: "Settings", icon: "settings" }] },
    ];
  }

  // Leads = enquiries and clients in one list (/admin/clients; List / Board switch). The
  // badge counts new leads nobody has contacted yet. Deleted items are in the Bin (/admin/trash).
  // Right under Dashboard for admins and agents alike: My reminders, Calendar, Inbox.
  const reminders: Item = { href: "/admin/reminders", label: "My reminders", icon: "reminders", count: counts.reminders, tone: "warn" };
  const calendar: Item = { href: "/admin/calendar", label: "Calendar", icon: "calendar" };
  const inbox: Item = { href: "/admin/inbox", label: "Inbox", icon: "inbox", count: counts.unread, tone: "bad" };
  // WhatsApp live chat (AiSensy / WATI style team inbox, lib/wa-inbox).
  const chats: Item = { href: "/admin/chats", label: "WhatsApp chats", icon: "chat", count: counts.chats ?? 0, tone: "bad" };
  const leads: Item[] = [
    { href: "/admin/sales", label: "Sales overview", icon: "sales" },
    { href: "/admin/clients", label: "Leads", icon: "clients", count: counts.enquiries, tone: "bad" },
    // Leads a routing rule offered to several people: first to take it gets it (lib/lead-routing).
    // Only shown while something is waiting.
    ...(counts.claims ? [{ href: "/admin/claims", label: "Leads to claim", icon: "lead", count: counts.claims, tone: "bad" as const }] : []),
  ];
  // Auto-picked listings for leads, sent only once someone approves them (lib/lead-matches).
  // Kept under Automations: a tab of /admin/automations for admins; agents (who don't build
  // automations) get an Automations item that opens the matches straight away.
  const matchCount = counts.matches ?? 0;
  // The admin's Sale / Rent / All switch (null or the buy desk show as All).
  const tab: "sale" | "rent" | "all" = desk === "sale" ? "sale" : desk === "rent" ? "rent" : "all";
  // Counts: the switch's side; agents get their own desk's total.
  const forTab = (sale: number, rent: number) => (role !== "admin" || tab === "all" ? sale + rent : tab === "sale" ? sale : rent);
  // Two kinds of visit: the auditor's check of a property (Site audits, property side) and a
  // buyer or tenant going to see one (Site visits, Leads).
  const audits: Item = { href: "/admin/verifications", label: "Site audits", icon: "verify", count: forTab(counts.saleVisits, counts.rentVisits), tone: "warn" };
  const leadVisits: Item = { href: "/admin/visits", label: "Site visits", icon: "visits", count: counts.leadVisits, tone: "warn" };

  if (role !== "admin") {
    // Agents and auditors: only the pages ticked for them (Users → person → Page access).
    // Leads is one item: their desk decides sale or rent. Settings (their account) always.
    const allowed = (it: Item) => {
      const key = permissionForPath(it.href.split("?")[0]);
      return !key || (perms ?? AGENT_DEFAULT).includes(key);
    };
    const sections: Section[] = [
      { items: [{ href: "/admin", label: "Dashboard", icon: "dashboard" }, reminders, calendar, inbox, chats] },
      {
        title: "Leads",
        items: [
          ...leads,
          leadVisits,
          { href: "/admin/insights/listings", label: "Hot & cold listings", icon: "insights" },
          { href: "/admin/deals", label: "Deals", icon: "deals" },
          { href: "/admin/partners", label: "Partners", icon: "partners" },
        ],
      },
      {
        title: "Listings",
        items: [
          { href: "/admin/submissions", label: "Submissions", icon: "submissions", count: counts.saleSubmissions + counts.rentSubmissions, tone: "warn" },
          audits,
          { href: "/admin/listings", label: "Listings", icon: "listings" },
          { href: "/admin/requests", label: "Change requests", icon: "requests", count: counts.saleRequests + counts.rentRequests, tone: "warn" },
        ],
      },
      {
        title: "More",
        collapsible: true,
        items: [
          { href: "/admin/users", label: "Users", icon: "users" },
          { href: "/admin/enquiries", label: "Enquiry log", icon: "enquiries" },
          { href: "/admin/workload", label: "Workload", icon: "workload" },
          { href: "/admin/activity", label: "Activity", icon: "activity" },
          { href: "/admin/reports", label: "Reports", icon: "reports" },
          { href: "/admin/broadcasts", label: "WhatsApp", icon: "messages", match: ["/admin/templates", "/admin/messages"] },
          { href: "/admin/matches", label: "Automations", icon: "automations", count: matchCount, tone: "warn" },
          { href: "/admin/trash", label: "Bin", icon: "trash" },
          { href: "/admin/settings", label: "Settings", icon: "settings" },
        ],
      },
    ];
    return sections.map((s) => ({ ...s, items: s.items.filter(allowed) })).filter((s) => s.items.length);
  }
  // Admins: one Leads item. The Sale / Rent / All switch at the top picks which leads it
  // shows (and which count the badge carries).
  const adminLeads: Item[] = leads.map((it) => (it.href === "/admin/clients" ? { ...it, count: forTab(counts.saleLeads, counts.rentLeads) } : it));
  return [
    { items: [{ href: "/admin", label: "Dashboard", icon: "dashboard" }, reminders, calendar, inbox, chats] },
    {
      title: tab === "sale" ? "For sale" : tab === "rent" ? "For rent" : "Listings",
      // The property side, in the order the work happens: submitted → live → changes.
      items: [
        { href: "/admin/submissions", label: "Submissions", icon: "submissions", count: forTab(counts.saleSubmissions, counts.rentSubmissions), tone: "warn" },
        audits,
        { href: "/admin/listings", label: "Listings", icon: "listings" },
        { href: "/admin/requests", label: "Change requests", icon: "requests", count: forTab(counts.saleRequests, counts.rentRequests), tone: "warn" },
      ],
    },
    {
      // Buyers and tenants, through to the deal.
      title: "Leads",
      items: [
        ...adminLeads,
        leadVisits,
        { href: "/admin/insights/listings", label: "Hot & cold listings", icon: "insights" },
        { href: "/admin/deals", label: "Deals", icon: "deals" },
        { href: "/admin/partners", label: "Partners", icon: "partners" },
      ],
    },
    {
      title: "More",
      collapsible: true,
      items: [
        { href: "/admin/users", label: "Users", icon: "users" },
        // The raw enquiry log (e.g. WhatsApp forwards that failed); every enquiry is also a lead.
        { href: "/admin/enquiries", label: "Enquiry log", icon: "enquiries" },
        { href: "/admin/workload", label: "Workload", icon: "workload" },
        { href: "/admin/activity", label: "Activity", icon: "activity" },
        { href: "/admin/reports", label: "Reports", icon: "reports" },
        // Broadcasts, Templates, Message log and Opt-outs are tabs inside this one item.
        { href: "/admin/broadcasts", label: "WhatsApp", icon: "messages", count: counts.failed, tone: "bad", match: ["/admin/templates", "/admin/messages"] },
        // Make.com / Zapier style journeys: trigger → steps (lib/automations). Admins only.
        { href: "/admin/automations", label: "Automations", icon: "automations", count: matchCount + (counts.approvals ?? 0), tone: "warn", match: ["/admin/matches"] },
        { href: "/admin/trash", label: "Bin", icon: "trash" },
        { href: "/admin/settings", label: "Settings", icon: "settings" },
      ],
    },
  ];
}

/** Exact or nested path match; the most specific item wins (My leads vs Submit a lead). */
function isActive(pathname: string, it: Item, siblings: Item[], leadsDesk: string) {
  if (it.href === "/admin" || it.href === "/admin/partner") return pathname === it.href;
  // A link like /admin/clients?desk=sale is active only for that desk.
  const [itPath, itQuery] = it.href.split("?");
  if (itQuery && new URLSearchParams(itQuery).get("desk") !== leadsDesk) return false;
  const path = (href: string) => href.split("?")[0];
  const hit = (href: string) => pathname === path(href) || pathname.startsWith(`${path(href)}/`);
  if (![itPath, ...(it.match ?? [])].some(hit)) return false;
  return !siblings.some((o) => o !== it && path(o.href).length > itPath.length && path(o.href).startsWith(itPath) && hit(o.href));
}

type DeskNav = { current: "sale" | "rent" | "all"; go: (view: "sale" | "rent" | "all", href: string) => void };

/**
 * The Sale / Rent / All switch: saves the choice (cookie, server action), then reopens the
 * page inside the app. Sidebar links are plain links and never change it.
 */
function useDeskNav(desk: Desk | null) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  // An old "buy" choice (the switch no longer offers it) shows and filters as All.
  const current = desk === "sale" || desk === "rent" ? desk : "all";
  const go = (view: "sale" | "rent" | "all", href: string) =>
    start(async () => {
      await setDeskView(view);
      if (href === pathname) router.refresh();
      else router.push(href);
    });
  return { nav: { current, go } as DeskNav, pending };
}

function NavSection({ s, all, leadsDesk, onNavigate }: { s: Section; all: Item[]; leadsDesk: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  // Specificity is checked against every item, so Trash (in More) wins over Leads on /admin/clients/trash.
  const activeItem = s.items.find((it) => isActive(pathname, it, all, leadsDesk));
  const [open, setOpen] = useState(!s.collapsible || Boolean(activeItem));
  // Opening a page inside a folded group unfolds it.
  const [lastActive, setLastActive] = useState(activeItem?.href);
  if (activeItem?.href !== lastActive) {
    setLastActive(activeItem?.href);
    if (activeItem) setOpen(true);
  }
  const needsAttention = s.items.some((it) => it.count);

  return (
    <div>
      {s.title &&
        (s.collapsible ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="admin-nav-heading flex w-full items-center gap-2 text-left hover:text-[var(--s-text)]"
          >
            {s.title}
            {!open && needsAttention && <span className="size-1.5 rounded-full bg-[var(--badge)]" aria-label="Something here needs attention" />}
            <svg viewBox="0 0 20 20" className={`ml-auto size-3.5 transition-transform ${open ? "rotate-180" : ""}`} fill="currentColor" aria-hidden>
              <path d="M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4Z" />
            </svg>
          </button>
        ) : (
          <p className="admin-nav-heading">{s.title}</p>
        ))}
      {open &&
        s.items.map((it) => {
          const active = it === activeItem;
          return (
            <Link
              key={it.href}
              href={it.href}
              onClick={() => onNavigate?.()}
              className="admin-nav-item"
              aria-current={active ? "page" : undefined}
            >
              {NAV_ICONS[it.icon]}
              <span className="truncate">{it.label}</span>
              {it.count ? (
                <span className="admin-nav-count" data-tone={it.tone}>
                  {it.count}
                </span>
              ) : null}
            </Link>
          );
        })}
    </div>
  );
}

function NavList({ sections, switchDesk, onNavigate }: { sections: Section[]; switchDesk: string; onNavigate?: () => void }) {
  // Which of Sale leads / Rent leads is open: the page's ?desk=, else the Sale / Rent switch.
  const deskParam = useSearchParams().get("desk");
  const leadsDesk = deskParam === "sale" || deskParam === "rent" || deskParam === "all" ? deskParam : switchDesk;
  return (
    <nav className="space-y-2.5">
      {sections.map((s, i) => (
        <NavSection key={i} s={s} all={sections.flatMap((x) => x.items)} leadsDesk={leadsDesk} onNavigate={onNavigate} />
      ))}
    </nav>
  );
}

// Sale and Rent are pills with an icon and a word (Sale's house fills in when on); All is only an icon.
const DESK_TABS: { value: "sale" | "rent" | "all"; label: string; icon: React.ReactNode }[] = [
  { value: "sale", label: "Sale", icon: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" /> },
  {
    value: "rent",
    label: "Rent",
    icon: (
      <>
        <path d="M4 21V9.5L12 4l8 5.5V21z" />
        <circle cx="10" cy="14" r="2.2" />
        <path d="M12.2 14H16v2.2M14.5 14v1.6" />
      </>
    ),
  },
  { value: "all", label: "All", icon: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" /> },
];
// Pages shared by every desk (team, system, settings). Switching there opens Leads instead.
const COMMON_PAGES = ["/admin/settings", "/admin/users", "/admin/workload", "/admin/activity", "/admin/reports", "/admin/broadcasts", "/admin/templates", "/admin/messages", "/admin/enquiries"];

/**
 * Admin switch: Sale | Rent tabs and an All icon. Listings and Leads follow it
 * (Sale = sale listings, sellers and buyers; Rent = rent listings, landlords and tenants).
 * It reopens the current page for that side; on a shared page it opens Leads.
 */
function DeskTabs({ desk, pending, onNavigate }: { desk: DeskNav; pending: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const current = desk.current;
  // The Leads page (and shared pages) open that side's leads: Sale → Sale leads, Rent → Rent leads.
  const onLeads = pathname === "/admin/clients" || COMMON_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const hrefFor = (view: "sale" | "rent" | "all") => (onLeads ? (view === "all" ? "/admin/clients" : `/admin/clients?desk=${view}`) : pathname);
  return (
    // Links that reopen the page for a side; the chosen one is marked aria-current.
    <div className={`admin-desk-switch transition-opacity ${pending ? "opacity-60" : ""}`} role="group" aria-label="Show sale, rent or all" aria-busy={pending}>
      {DESK_TABS.map((t) => {
        const on = current === t.value;
        return (
          <Link
            key={t.value}
            href={hrefFor(t.value)}
            onClick={(e) => {
              e.preventDefault();
              const to = hrefFor(t.value);
              if (t.value !== desk.current || to !== pathname) desk.go(t.value, to);
              onNavigate?.();
            }}
            aria-current={on ? "true" : undefined}
            aria-label={t.value === "all" ? "All (sale and rent)" : t.label}
            title={t.value === "all" ? "All (sale and rent)" : undefined}
            className={`admin-desk-btn${t.value === "all" ? " is-icon" : ""}`}
          >
            <svg viewBox="0 0 24 24" className="size-[18px]" fill={on && t.value === "sale" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {t.icon}
            </svg>
            {t.value !== "all" && <span>{t.label}</span>}
          </Link>
        );
      })}
    </div>
  );
}

function Brand({ nav, brandName }: { nav: NavContext; brandName: string }) {
  // Admins see just the logo; partners and desk agents also see whose workspace this is.
  const workspace = nav.isPartner ? "Partner" : nav.role === "admin" ? null : nav.desk ? deskLabel(nav.desk) : "Agent";
  return (
    <Link href="/admin" className="block px-2" aria-label={`${brandName} admin home`}>
      {/* The white-and-gold artwork (with the tagline) for the dark green sidebar. */}
      <Image src="/brand/logo-dark.svg" alt={brandName} width={1014} height={248} unoptimized loading="eager" className="h-[40px] w-auto" />
      {workspace && <span className="mt-1.5 block text-[11px] font-bold tracking-wider text-[var(--side-muted)] uppercase">{workspace} workspace</span>}
    </Link>
  );
}

/** Desktop: the light sidebar on the cream frame. Phones: the same panel as a drawer opened from the top bar. */
export function AdminSidebar({
  nav,
  brandName,
  counts,
  footer,
}: {
  nav: NavContext;
  brandName: string;
  counts: Counts;
  footer: React.ReactNode;
}) {
  const sections = sectionsFor(nav, counts);
  const isAdmin = nav.role === "admin" && !nav.isPartner;
  const { nav: deskNav, pending } = useDeskNav(nav.desk);
  const desk = isAdmin ? deskNav : null;
  const tabs = (onNavigate?: () => void) => (desk ? <DeskTabs desk={desk} pending={pending} onNavigate={onNavigate} /> : null);
  // The drawer closes itself on navigation (NavList onNavigate) and on Esc.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <aside className="admin-side sticky top-0 hidden h-dvh w-[232px] shrink-0 flex-col md:flex">
        <div className="px-4 pt-4 pb-3">
          <Brand nav={nav} brandName={brandName} />
        </div>
        {tabs()}
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 transition-opacity ${pending ? "opacity-60" : ""}`} aria-busy={pending}>
          <NavList sections={sections} switchDesk={deskNav.current} />
        </div>
        <div className="px-3 pt-1.5 pb-2.5">{footer}</div>
      </aside>

      <div className="fixed top-3 left-3 z-30 md:hidden">
        <button type="button" onClick={() => setOpen(true)} className="admin-chip w-11 justify-center p-0" aria-label="Open menu">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button type="button" className="absolute inset-0 bg-black/45" aria-label="Close menu" onClick={() => setOpen(false)} />
          <aside className="admin-side admin-sidebar absolute inset-y-0 left-0 flex w-[280px] flex-col">
            <div className="px-4 pt-6 pb-5">
              <Brand nav={nav} brandName={brandName} />
            </div>
            {tabs(() => setOpen(false))}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
              <NavList sections={sections} switchDesk={deskNav.current} onNavigate={() => setOpen(false)} />
            </div>
            <div className="px-3 pt-1.5 pb-2.5">{footer}</div>
          </aside>
        </div>
      )}
    </>
  );
}

/** User card at the foot of the sidebar: avatar, name, status; opens a small menu upwards. */
export function UserCard({ name, email, role, signOut }: { name: string; email: string; role: string; signOut: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const initials = name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

  return (
    <div ref={ref} className="relative">
      {open && (
        <div className="absolute right-0 bottom-[calc(100%+8px)] left-0 z-50 rounded-2xl bg-white p-1.5 text-[var(--s-text)] shadow-[0_0_0_1px_var(--s-border),var(--s-shadow-lg)]">
          <p className="truncate px-3 pt-2 pb-1 text-xs text-zinc-500">{email}</p>
          <Link href="/admin/settings" onClick={() => setOpen(false)} className="block rounded-xl px-3 py-2.5 text-sm font-semibold text-zinc-700 hover:bg-[var(--s-hover)]">
            Profile & settings
          </Link>
          {role !== "partner" && (
            <Link href="/admin/notifications" onClick={() => setOpen(false)} className="block rounded-xl px-3 py-2.5 text-sm font-semibold text-zinc-700 hover:bg-[var(--s-hover)]">
              Notifications & app
            </Link>
          )}
          <Link href="/" className="block rounded-xl px-3 py-2.5 text-sm font-semibold text-zinc-700 hover:bg-[var(--s-hover)]">
            View website
          </Link>
          {signOut}
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="admin-user-card">
        <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--gold-solid)] text-[13px] font-extrabold text-[#2a2208]">
          {initials}
          <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-[var(--side-bg)] bg-emerald-500" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-bold text-[var(--side-text)]">{name}</span>
          <span className="block text-xs font-medium text-[var(--side-muted)] capitalize">{role}</span>
        </span>
        <svg viewBox="0 0 24 24" className={`size-4 shrink-0 text-[var(--side-muted)] transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
    </div>
  );
}
