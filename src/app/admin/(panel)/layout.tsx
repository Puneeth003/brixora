import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireStaff } from "@/lib/auth";
import { activeDesk } from "@/lib/desks-server";
import { clientDeskExpr, clientDeskFilter, ownerSideDeskFilter } from "@/lib/desks";
import { configValue, db } from "@/lib/db";
import { getMfaPolicy, staffWithoutMfa } from "@/lib/mfa-policy";
import { parsePermissions, permissionsConfigName } from "@/lib/permissions";
import { getSite } from "@/lib/site-settings";
import { reminderBadgeCount } from "@/lib/reminders";
import { unreadChats } from "@/lib/wa-inbox";
import { pendingDraftCount } from "@/lib/lead-matches";
import { pendingApprovalCount } from "@/lib/message-approvals";
import { fromNow, startOfTodayIstIso } from "@/lib/time";
import { AdminSidebar, UserCard } from "@/components/admin/AdminNav";
import { adminSignOut } from "../actions";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Admin" },
  robots: { index: false, follow: false },
};

export default function PanelLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="flex-1 animate-pulse bg-[var(--s-bg)]" />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: React.ReactNode }) {
  // Partners get the same frame with only their portal in the sidebar; every internal page
  // and action still calls requireStaff(), which sends a partner back to their portal.
  const staff = await requireStaff({ allowPartner: true });
  const isAdmin = staff.role === "admin";
  const partner = staff.isPartner;
  const desk = partner ? null : await activeDesk(staff);
  // Admins' sidebar has its own For sale / For rent sections, so their badges count every
  // desk (sale and rent submissions separately). Desk agents' badges follow their desk.
  const countDesk = isAdmin ? null : desk;
  const ownerSide = ownerSideDeskFilter(countDesk, "p");
  // Follow-ups: admins count every desk (the Leads section isn't per desk); agents count
  // their own clients, whatever desk a client sits on.
  const clientDesk = clientDeskFilter(null, "c");
  const mine = (col: string) => (isAdmin ? "" : ` AND ${col} = ?`);
  const me = isAdmin ? [] : [staff.userId];
  const endOfToday = new Date(new Date(startOfTodayIstIso()).getTime() + 86_400_000);
  const [submissions, requests, failed, followUps, unread, theme, visits, enquiries, site, leadVisits, reminders] = await Promise.all([
    isAdmin
      ? db.one<{ sale: number | null; rent: number | null }>(
          "SELECT SUM(listing_type = 'sale') AS sale, SUM(listing_type = 'rent') AS rent FROM properties WHERE status IN ('pending', 'under_review')",
        )
      : null,
    // Per listing type, so the sidebar's Sale / Rent tab can show its own count.
    isAdmin
      ? db.one<{ sale: number | null; rent: number | null }>(
          `SELECT SUM(p.listing_type = 'sale') AS sale, SUM(p.listing_type = 'rent') AS rent
             FROM change_requests r JOIN properties p ON p.id = r.property_id WHERE r.status = 'pending' AND r.submitted = 1`,
        )
      : null,
    isAdmin ? db.count("SELECT COUNT(*) FROM messages WHERE status = 'failed'") : 0,
    partner
      ? 0
      : db.count(`SELECT COUNT(*) FROM clients c WHERE c.next_follow_up <= ? AND c.status NOT IN ('won', 'lost') AND c.deleted_at IS NULL AND ${clientDesk.sql}${mine("c.assigned_to")}`, [
          fromNow(86_400_000),
          ...clientDesk.values,
          ...me,
        ]),
    // Member messages on enquiries that staff haven't read yet.
    partner
      ? 0
      : db.count(
          `SELECT COUNT(*) FROM enquiry_messages m JOIN enquiries e ON e.id = m.enquiry_id LEFT JOIN clients c ON c.id = e.client_id
             LEFT JOIN properties p ON p.id = e.property_id
            WHERE m.sender = 'member' AND m.read_at IS NULL AND c.deleted_at IS NULL${mine("c.assigned_to")}`,
          // Not desk-filtered: the Inbox page lists every thread, so the badge must match it.
          me,
        ),
    // Colours chosen in Settings → Organization.
    db.all<{ name: string; value: string }>("SELECT name, value FROM app_config WHERE name IN ('brand_color', 'sidebar_color')"),
    // Open site visits (an agent's own), per listing type for the admin's Sale / Rent tab.
    partner
      ? null
      : db.one<{ sale: number | null; rent: number | null }>(
          `SELECT SUM(p.listing_type = 'sale') AS sale, SUM(p.listing_type = 'rent') AS rent
             FROM site_verifications v JOIN properties p ON p.id = v.property_id WHERE v.status = 'scheduled' AND ${ownerSide.sql}${mine("v.assigned_to")}`,
          [...ownerSide.values, ...me],
        ),
    // New leads nobody has contacted yet (the "New" marker on the Leads page): an admin's
    // across every desk, an agent's own.
    // Split Sale (sellers, buyers) / Rent for the admin's Sale leads and Rent leads links.
    partner
      ? null
      : db.one<{ sale: number | null; rent: number | null }>(
          `SELECT SUM(${clientDeskExpr("c")} IN ('sale', 'buy')) AS sale, SUM(${clientDeskExpr("c")} = 'rent') AS rent
             FROM clients c WHERE c.status = 'new' AND c.first_contact_at IS NULL AND c.deleted_at IS NULL${mine("c.assigned_to")}`,
          me,
        ),
    getSite(),
    // Buyer / tenant visits: requests to confirm, plus confirmed ones due by the end of today.
    partner
      ? 0
      : db.count(
          `SELECT COUNT(*) FROM lead_visits v JOIN clients c ON c.id = v.client_id
            WHERE (v.status = 'requested' OR (v.status = 'confirmed' AND v.scheduled_at < ?)) AND c.deleted_at IS NULL${mine("c.assigned_to")}`,
          [endOfToday, ...me],
        ),
    // Own reminders due by the end of today (feature: reminders).
    partner ? 0 : reminderBadgeCount(staff),
  ]);
  // Lead matches waiting for approval (table from migration 018; 0 if it isn't there yet).
  const matches = partner ? 0 : await pendingDraftCount(staff).catch(() => 0);
  // Messages set to "Review first" (migration 021; 0 if it isn't there yet). Admins only.
  const approvals = staff.role === "admin" ? await pendingApprovalCount() : 0;
  // Leads offered for claiming (migration 026; 0 if it isn't there yet): this person's, or every open one for admins.
  const claims = partner
    ? 0
    : await db
        .count(
          isAdmin
            ? "SELECT COUNT(*) FROM lead_offers WHERE status = 'open'"
            : "SELECT COUNT(*) FROM lead_offers o JOIN lead_offer_recipients r ON r.offer_id = o.id WHERE o.status = 'open' AND r.user_id = ?",
          isAdmin ? [] : [staff.userId],
        )
        .catch(() => 0);
  // WhatsApp chats with unread customer messages (table from migration 019; 0 if missing).
  const chats = partner ? 0 : await unreadChats(staff).catch(() => 0);
  const color = (name: string) => {
    const v = theme.find((t) => t.name === name)?.value;
    return v && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined;
  };
  const themeVars = { "--brand": color("brand_color"), "--sidebar-bg": color("sidebar_color") } as React.CSSProperties;

  // Admins see which staff accounts sign in with a password only.
  const mfaPolicy = isAdmin ? await getMfaPolicy() : null;
  const mfaOff = isAdmin && mfaPolicy?.on ? await staffWithoutMfa() : [];
  const displayName = staff.name ?? staff.email;
  // Agents and auditors: the pages ticked for them (null = never ticked: the agent default).
  const perms = isAdmin || partner ? null : parsePermissions(await configValue(permissionsConfigName(staff.userId)));
  const signOut = (
    <form action={adminSignOut}>
      <button className="w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-red-600 hover:bg-red-50">Sign out</button>
    </form>
  );

  return (
    <div className="admin-frame flex min-h-dvh flex-1 md:h-dvh md:max-h-dvh md:overflow-hidden" style={themeVars}>
      <AdminSidebar
        nav={{ role: staff.role, isPartner: partner, desk, perms }}
        brandName={site.name}
        counts={{
          saleSubmissions: Number(submissions?.sale ?? 0),
          rentSubmissions: Number(submissions?.rent ?? 0),
          saleRequests: Number(requests?.sale ?? 0),
          rentRequests: Number(requests?.rent ?? 0),
          failed,
          followUps,
          unread,
          leadVisits,
          saleVisits: Number(visits?.sale ?? 0),
          rentVisits: Number(visits?.rent ?? 0),
          enquiries: Number(enquiries?.sale ?? 0) + Number(enquiries?.rent ?? 0),
          saleLeads: Number(enquiries?.sale ?? 0),
          rentLeads: Number(enquiries?.rent ?? 0),
          reminders,
          chats,
          matches,
          approvals,
          claims,
        }}
        footer={<UserCard name={displayName} email={staff.email} role={partner ? "partner" : staff.role} signOut={signOut} />}
      />
      {/* Desktop: the content column scrolls on its own; the sidebar never moves with it. */}
      <div id="admin-scroll" className="flex min-w-0 flex-1 flex-col md:overflow-y-auto md:overscroll-contain md:py-3 md:pr-3">
        <div className="admin-canvas flex min-h-full flex-[1_0_auto] flex-col md:rounded-[28px]">
          {/* Phones: slim top bar beside the menu button. */}
          <header className="flex items-center justify-end gap-2 px-4 pt-3 pb-1 pl-[68px] md:hidden">
            {!partner && (
              <Link href="/admin/calendar" className="admin-chip" title="Follow-ups due in the next 24 hours">
                Follow-ups
                {followUps > 0 && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--brand)] px-1.5 text-[11px] font-extrabold text-white">
                    {followUps}
                  </span>
                )}
              </Link>
            )}
          </header>
          <main className="min-w-0 flex-1 px-4 pt-3 pb-10 sm:px-8 md:pt-8">
            {mfaPolicy && !mfaPolicy.on && (
              <p role="alert" className="mb-5 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">
                Two-factor sign-in is switched off for the whole workspace: a password alone gets anyone in.{" "}
                <Link href="/admin/settings?section=security" className="underline">Switch it on in Settings → Security</Link>.
              </p>
            )}
            {mfaOff.length > 0 && (
              <p role="alert" className="mb-5 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">
                Two-factor sign-in is off for {mfaOff.map((u) => u.name || u.email).join(", ")}: a password alone gets {mfaOff.length === 1 ? "that account" : "those accounts"} in.
                Switch it on from <Link href="/admin/users" className="underline">Users</Link> → the person → Access, or make it compulsory in{" "}
                <Link href="/admin/settings?section=security" className="underline">Settings → Security</Link>.
              </p>
            )}
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
