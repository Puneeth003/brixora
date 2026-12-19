// Tick-based page access for staff (feature: permissions). Admins always have every page.
// Agents and auditors get the pages ticked for them on their user page; until someone
// ticks anything, they get AGENT_DEFAULT (what agents always had). Partners (brokers) only
// ever see their own portal and aren't covered here.
//
// Plain module (no server-only imports) so the user page's tick list can use it too.
// Enforced in proxy.ts on every /admin request; the sidebar hides unticked pages.

export type PermissionKey =
  | "dashboard"
  | "leads"
  | "trash"
  | "reminders"
  | "inbox"
  | "chats"
  | "calendar"
  | "site_visits"
  | "sales"
  | "insights"
  | "deals"
  | "partners"
  | "submissions"
  | "site_audits"
  | "listings"
  | "requests"
  | "users"
  | "enquiries"
  | "workload"
  | "activity"
  | "reports"
  | "whatsapp"
  | "lead_setup";

export type PagePermission = { key: PermissionKey; label: string; hint?: string; group: string; paths: string[] };

/** Every page that can be ticked, in sidebar order. `paths` are /admin path prefixes. */
export const PAGE_PERMISSIONS: PagePermission[] = [
  { key: "dashboard", label: "Dashboard", group: "General", paths: ["/admin"] },
  { key: "leads", label: "Leads", hint: "Sale and rent leads (their desk decides which)", group: "Leads", paths: ["/admin/clients"] },
  { key: "reminders", label: "My reminders", group: "Leads", paths: ["/admin/reminders"] },
  { key: "inbox", label: "Inbox", group: "Leads", paths: ["/admin/inbox"] },
  { key: "chats", label: "WhatsApp live chat", hint: "Their own leads' chats and new chats nobody has taken", group: "Leads", paths: ["/admin/chats"] },
  { key: "calendar", label: "Calendar", group: "Leads", paths: ["/admin/calendar"] },
  { key: "site_visits", label: "Site visits", group: "Leads", paths: ["/admin/visits"] },
  { key: "sales", label: "Sales overview", group: "Leads", paths: ["/admin/sales"] },
  { key: "insights", label: "Hot & cold listings", group: "Leads", paths: ["/admin/insights"] },
  { key: "deals", label: "Deals", group: "Leads", paths: ["/admin/deals"] },
  { key: "partners", label: "Partners", group: "Leads", paths: ["/admin/partners"] },
  { key: "trash", label: "Bin (view only)", group: "Leads", paths: ["/admin/trash", "/admin/clients/trash"] },
  { key: "submissions", label: "Submissions", group: "Listings", paths: ["/admin/submissions"] },
  { key: "site_audits", label: "Site audits", group: "Listings", paths: ["/admin/verifications"] },
  { key: "listings", label: "Listings", group: "Listings", paths: ["/admin/listings", "/admin/properties"] },
  { key: "requests", label: "Change requests", group: "Listings", paths: ["/admin/requests"] },
  { key: "users", label: "Users", group: "Team & reports", paths: ["/admin/users", "/admin/members", "/admin/agents"] },
  { key: "enquiries", label: "Enquiry log", group: "Team & reports", paths: ["/admin/enquiries"] },
  { key: "workload", label: "Workload", group: "Team & reports", paths: ["/admin/workload"] },
  { key: "activity", label: "Activity", group: "Team & reports", paths: ["/admin/activity"] },
  { key: "reports", label: "Reports", group: "Team & reports", paths: ["/admin/reports"] },
  { key: "whatsapp", label: "WhatsApp (broadcasts, templates, messages)", group: "Team & reports", paths: ["/admin/broadcasts", "/admin/templates", "/admin/messages", "/admin/media"] },
  { key: "lead_setup", label: "Lead setup (stages, sources, tags, teams, Facebook ads)", group: "Team & reports", paths: ["/admin/settings/"] },
];

/** What agents and auditors could always open, used until their ticks are saved. */
export const AGENT_DEFAULT: PermissionKey[] = ["dashboard", "leads", "reminders", "inbox", "chats", "calendar", "site_visits", "sales", "site_audits"];

const KEYS = new Set<string>(PAGE_PERMISSIONS.map((p) => p.key));

/** app_config row holding a user's ticks (JSON array of keys). */
export const permissionsConfigName = (userId: string) => `perms:${userId}`;

/** Parses stored ticks; null when nothing usable is stored (then AGENT_DEFAULT applies). */
export function parsePermissions(raw: string | null | undefined): PermissionKey[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v.filter((k) => typeof k === "string" && KEYS.has(k)) as PermissionKey[]) : null;
  } catch {
    return null;
  }
}

/**
 * The page a path belongs to: the longest matching prefix, so /admin/clients/trash is Trash,
 * not Leads. /admin itself matches only exactly. null = not covered (always allowed: Settings
 * → your account, login, file downloads, the partner portal).
 */
export function permissionForPath(pathname: string): PermissionKey | null {
  let best: { key: PermissionKey; len: number } | null = null;
  for (const p of PAGE_PERMISSIONS) {
    for (const prefix of p.paths) {
      const hit =
        prefix === "/admin"
          ? pathname === "/admin"
          : prefix.endsWith("/")
            ? pathname.startsWith(prefix)
            : pathname === prefix || pathname.startsWith(`${prefix}/`);
      if (hit && (!best || prefix.length > best.len)) best = { key: p.key, len: prefix.length };
    }
  }
  return best?.key ?? null;
}

/** First page someone may open, for sending them somewhere useful when a page is closed to them. */
export function homeFor(perms: PermissionKey[]): string {
  const first = PAGE_PERMISSIONS.find((p) => perms.includes(p.key));
  return first ? first.paths[0].replace(/\/$/, "") : "/admin/settings";
}
