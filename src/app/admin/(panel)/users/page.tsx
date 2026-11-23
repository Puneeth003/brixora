import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db, likeEscape } from "@/lib/db";
import { displayPhone, formatDate, normalizeIndianPhone } from "@/lib/format";
import { Empty } from "@/components/admin/ui";
import "@/styles/users.css";
import { DESKS, type Desk } from "@/lib/desks";

export const metadata: Metadata = { title: "Users" };

const PER_PAGE = 50;

type Kind = "admin" | "agent" | "auditor" | "broker" | "owner" | "visitor";

type Row = {
  id: string;
  kind: Kind;
  name: string | null;
  email: string | null;
  phone: string | null;
  work_phone: string | null;
  company: string | null;
  desk: Desk | null;
  is_active: boolean;
  has_password: boolean;
  totp_enabled: boolean;
  mfa_required: boolean | number;
  wa_opt_out: boolean;
  created_at: string;
  last_seen: string | null;
  open_clients: number;
  referred: number;
  listings: number;
  live: number;
  enquiries: number;
  saved: number;
  client_id: string | null;
};

const TABS = [
  { key: "all", label: "All" },
  { key: "admins", label: "Admins" },
  { key: "agents", label: "Agents" },
  { key: "auditors", label: "Auditors" },
  { key: "brokers", label: "Brokers" },
  { key: "owners", label: "Owners" },
  { key: "visitors", label: "Visitors" },
  { key: "blocked", label: "Blocked" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

// Every user falls into exactly one kind. Members (role 'owner') with at least one
// non-draft listing are Owners; the rest are Visitors.
const HAS_LISTING = "EXISTS (SELECT 1 FROM properties p WHERE p.owner_id = u.id AND p.status <> 'draft')";
const KIND_SQL = `CASE
  WHEN u.role = 'admin' THEN 'admin'
  WHEN u.role = 'agent' AND u.agent_type = 'broker' THEN 'broker'
  WHEN u.role = 'agent' AND u.agent_type = 'auditor' THEN 'auditor'
  WHEN u.role = 'agent' THEN 'agent'
  WHEN ${HAS_LISTING} THEN 'owner'
  ELSE 'visitor' END`;

const TAB_WHERE: Record<TabKey, string | null> = {
  all: null,
  admins: "u.role = 'admin'",
  agents: "u.role = 'agent' AND (u.agent_type IS NULL OR u.agent_type = 'agent')",
  auditors: "u.role = 'agent' AND u.agent_type = 'auditor'",
  brokers: "u.role = 'agent' AND u.agent_type = 'broker'",
  owners: `u.role = 'owner' AND ${HAS_LISTING}`,
  visitors: `u.role = 'owner' AND NOT ${HAS_LISTING}`,
  blocked: "u.is_active = 0",
};

const KIND_BADGE: Record<Kind, { label: string; cls: string }> = {
  admin: { label: "Admin", cls: "uu-admin" },
  agent: { label: "Agent", cls: "uu-agent" },
  auditor: { label: "Auditor", cls: "uu-auditor" },
  broker: { label: "Broker", cls: "uu-broker" },
  owner: { label: "Owner", cls: "uu-owner" },
  visitor: { label: "Visitor", cls: "uu-visitor" },
};

function initials(name: string | null, fallback: string | null) {
  const src = (name ?? fallback ?? "?").trim();
  const parts = src.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : src.slice(0, 2);
  return letters.toUpperCase() || "?";
}

/** One place to manage every account: staff, partner brokers and public members. */
export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const active: TabKey = TABS.find((t) => t.key === sp.tab)?.key ?? "all";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const saved = typeof sp.saved === "string" ? sp.saved.slice(0, 200) : null;
  const pageParam = typeof sp.page === "string" ? Number.parseInt(sp.page, 10) : 1;
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  // Members only count once their phone is verified; staff always count.
  const base = ["(u.role IN ('admin', 'agent') OR u.phone_verified_at IS NOT NULL)"];
  const baseValues: unknown[] = [];
  if (q) {
    const like = `%${likeEscape(q)}%`;
    const phone = normalizeIndianPhone(q);
    const phoneLike = phone ? `%${phone.slice(2)}%` : like;
    base.push("(u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR u.work_phone LIKE ?)");
    baseValues.push(like, like, phoneLike, phoneLike);
  }

  const counts = await db.one<Record<TabKey, number>>(
    `SELECT COUNT(*) AS \`all\`,
            ${TABS.filter((t) => t.key !== "all")
              .map((t) => `COALESCE(SUM(${TAB_WHERE[t.key]}), 0) AS \`${t.key}\``)
              .join(",\n            ")}
       FROM users u WHERE ${base.join(" AND ")}`,
    baseValues,
  );
  const tabWhere = TAB_WHERE[active];
  const where = tabWhere ? [...base, `(${tabWhere})`] : base;
  const total = Number(counts?.[active] ?? 0);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));

  const rows = await db.all<Row>(
    `SELECT u.id, ${KIND_SQL} AS kind, u.name, u.email, u.phone, u.work_phone, u.company, u.desk,
            u.is_active, (u.password_hash IS NOT NULL) AS has_password, u.totp_enabled, u.mfa_required, u.wa_opt_out, u.created_at,
            CASE WHEN u.role = 'owner' THEN u.last_login_at
                 ELSE (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) END AS last_seen,
            CASE WHEN u.role <> 'owner' THEN (SELECT COUNT(*) FROM clients c WHERE c.assigned_to = u.id AND c.status NOT IN ('won', 'lost') AND c.deleted_at IS NULL) ELSE 0 END AS open_clients,
            CASE WHEN u.role = 'agent' THEN (SELECT COUNT(*) FROM clients c WHERE c.broker_id = u.id AND c.deleted_at IS NULL) ELSE 0 END AS referred,
            CASE WHEN u.role = 'owner' THEN (SELECT COUNT(*) FROM properties p WHERE p.owner_id = u.id AND p.status <> 'draft') ELSE 0 END AS listings,
            CASE WHEN u.role = 'owner' THEN (SELECT COUNT(*) FROM properties p WHERE p.owner_id = u.id AND p.status = 'approved') ELSE 0 END AS live,
            CASE WHEN u.role = 'owner' THEN (SELECT COUNT(*) FROM enquiries e WHERE e.user_id = u.id OR e.phone = u.phone) ELSE 0 END AS enquiries,
            CASE WHEN u.role = 'owner' THEN (SELECT COUNT(*) FROM saved_properties s WHERE s.user_id = u.id) ELSE 0 END AS saved,
            CASE WHEN u.role = 'owner' AND u.phone IS NOT NULL THEN (SELECT c.id FROM clients c WHERE c.phone = u.phone AND c.deleted_at IS NULL LIMIT 1) END AS client_id
       FROM users u
      WHERE ${where.join(" AND ")}
      ORDER BY FIELD(u.role, 'admin', 'agent', 'owner'), u.is_active DESC,
               COALESCE(u.last_login_at, u.created_at) DESC, u.id
      LIMIT ? OFFSET ?`,
    [...baseValues, PER_PAGE, (page - 1) * PER_PAGE],
  );

  const href = (params: { tab?: string; page?: number }) => {
    const s = new URLSearchParams();
    const tab = params.tab ?? active;
    if (tab !== "all") s.set("tab", tab);
    if (q) s.set("q", q);
    if (params.page && params.page > 1) s.set("page", String(params.page));
    const qs = s.toString();
    return qs ? `/admin/users?${qs}` : "/admin/users";
  };

  const staffKinds: Kind[] = ["admin", "agent", "auditor", "broker"];

  return (
    <div className="users-ui">
      {/* Header: icon tile, title and description, the people artwork on a soft green wave. */}
      <section className="uu-hero">
        <div className="uu-title">
          <span className="uu-title-icon" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="8" r="3" />
              <circle cx="5.5" cy="9.5" r="2.2" />
              <circle cx="18.5" cy="9.5" r="2.2" />
              <path d="M6.5 19v-1.2a5.5 5.5 0 0 1 11 0V19" />
              <path d="M2 18.5v-.7A3.6 3.6 0 0 1 5.5 14.2M22 18.5v-.7a3.6 3.6 0 0 0-3.5-3.6" />
            </svg>
          </span>
          <div>
            <h1>Users</h1>
            <p>Every account in one place: admins, in-house agents, field auditors, partner brokers, property owners and visitors.</p>
          </div>
        </div>
        <svg className="uu-art" viewBox="0 0 150 110" aria-hidden>
          <circle cx="28" cy="40" r="13" fill="#2f7a55" />
          <path d="M6 96c0-17 10-28 22-28s22 11 22 28z" fill="#2f7a55" />
          <circle cx="118" cy="38" r="13" fill="#8cc9a3" />
          <path d="M96 96c0-17 10-28 22-28s22 11 22 28z" fill="#8cc9a3" />
          <circle cx="73" cy="26" r="18" fill="#1d5c3f" />
          <path d="M42 100c0-24 14-40 31-40s31 16 31 40z" fill="#1d5c3f" />
        </svg>
        <div className="uu-actions">
          <form className="uu-search" role="search">
            {active !== "all" && <input type="hidden" name="tab" value={active} />}
            <label className="uu-search-field">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input name="q" defaultValue={q} placeholder="Search name, email or phone" aria-label="Search users" maxLength={60} />
            </label>
            <button className="uu-btn">Search</button>
          </form>
          <Link href="/admin/users/new" className="uu-btn uu-btn-primary">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
            Add staff
          </Link>
        </div>
      </section>

      {saved && (
        <p role="status" className="uu-saved">
          {saved}
        </p>
      )}

      <nav className="uu-tabs" aria-label="User type">
        {TABS.map((t) => (
          <Link key={t.key} href={href({ tab: t.key })} aria-current={active === t.key ? "page" : undefined} className={`uu-tab${active === t.key ? " active" : ""}`}>
            {t.label}
            <span className="uu-tab-count">{Number(counts?.[t.key] ?? 0)}</span>
          </Link>
        ))}
      </nav>

      {rows.length ? (
        <div className="uu-card">
          <table className="uu-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Status</th>
                <th>Activity</th>
                <th>Joined</th>
                <th>Last seen</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const staff = staffKinds.includes(u.kind);
                const badge = KIND_BADGE[u.kind];
                const contact = staff
                  ? [u.email ?? "No login", u.work_phone ? displayPhone(u.work_phone) : null, u.company].filter(Boolean).join(" · ")
                  : displayPhone(u.phone);
                return (
                  <tr key={u.id} className={u.is_active ? undefined : "is-blocked"}>
                    <td>
                      <div className="uu-user">
                        <span className="uu-avatar" aria-hidden>
                          {initials(u.name, u.email)}
                        </span>
                        <span className="min-w-0">
                          <Link href={`/admin/users/${u.id}`} className="uu-name">
                            {u.name ?? (staff ? u.email : null) ?? "Unnamed"}
                            {u.id === me.userId && <span className="uu-you"> (you)</span>}
                          </Link>
                          {contact && <span className="uu-sub">{contact}</span>}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={`uu-pill ${badge.cls}`}>{badge.label}</span>
                      {/* The desk an agent or auditor works; admins see every desk. */}
                      {(u.kind === "agent" || u.kind === "auditor") && <span className="uu-desk">{DESKS.find((d) => d.value === u.desk)?.label ?? "No desk"}</span>}
                    </td>
                    <td>
                      <span className="uu-status">
                        {!u.is_active ? (
                          <span className="uu-pill uu-blocked">Blocked</span>
                        ) : staff && u.email && !u.has_password ? (
                          <span className="uu-pill uu-pending">Invite pending</span>
                        ) : (
                          <span className="uu-pill uu-active">Active</span>
                        )}
                        {staff && u.kind !== "broker" && !Number(u.mfa_required) ? (
                          <span className="uu-pill uu-warn">2FA off</span>
                        ) : (
                          u.totp_enabled && <span className="uu-pill uu-grey">2FA</span>
                        )}
                        {!staff && u.wa_opt_out && <span className="uu-pill uu-grey">WA opt-out</span>}
                      </span>
                    </td>
                    <td className="uu-num">
                      {u.kind === "broker"
                        ? `${u.referred} referred`
                        : staff
                          ? `${u.open_clients} open client${u.open_clients === 1 ? "" : "s"}`
                          : u.kind === "owner"
                            ? `${u.listings} listing${u.listings === 1 ? "" : "s"} (${u.live} live)`
                            : `${u.enquiries} enquir${u.enquiries === 1 ? "y" : "ies"} · ${u.saved} saved`}
                    </td>
                    <td className="uu-num">{formatDate(u.created_at)}</td>
                    <td className="uu-num">{u.last_seen ? formatDate(u.last_seen) : <span className="uu-dash">—</span>}</td>
                    <td className="uu-manage-cell">
                      <span className="uu-manage">
                        Manage
                        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                          <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.17 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z" clipRule="evenodd" />
                        </svg>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>{q ? `No users match “${q}”.` : "No users here yet."}</Empty>
      )}

      {pages > 1 && (
        <nav className="uu-pager" aria-label="Pagination">
          <span>
            {(page - 1) * PER_PAGE + 1}–{Math.min(page * PER_PAGE, total)} of {total}
          </span>
          <span className="flex gap-2">
            {page > 1 && (
              <Link href={href({ page: page - 1 })} className="uu-btn">
                Previous
              </Link>
            )}
            {page < pages && (
              <Link href={href({ page: page + 1 })} className="uu-btn">
                Next
              </Link>
            )}
          </span>
        </nav>
      )}
    </div>
  );
}
