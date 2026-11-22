import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import "@/styles/leads.css";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { staffOptions } from "@/lib/crm";
import { displayPhone, formatDate, formatDateTime } from "@/lib/format";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { fromNow, istInputValue, nowMs } from "@/lib/time";
import { requirementSummary } from "@/components/crm/ClientBadges";
import { activeDesk } from "@/lib/desks-server";
import { clientDesk, deskLabel, DESKS, type Desk } from "@/lib/desks";
import { clientListQuery, clientListSearch, type ClientListParams } from "@/lib/client-filters";
import { activeSources, allSources, sourceLabel, sourceOptions } from "@/lib/lead-sources";
import { findStage, slaOverHours, stageBadgeStyle, stageMap } from "@/lib/lead-stages";
import { allTags, tagsForClients } from "@/lib/lead-tags";
import { LEAD_FLAGS, TEMPERATURES, tagColor } from "@/lib/lead-tags-shared";
import { fieldsFor } from "@/lib/lead-fields";
import { LeadQuickMenu } from "@/components/crm/lead-flags/LeadFlagControls";
import { UnassignedLeads, unassignedCount } from "@/components/crm/assign/UnassignedLeads";
import { CallbackTimer } from "@/components/crm/assign/CallbackTimer";
import { LeadsBoard } from "@/components/crm/board/LeadsBoard";
import { BulkSelection, RowSelect, SelectAll } from "@/components/crm/bulk/BulkSelection";
import { ClientForm } from "@/components/crm/forms";
import { CustomFieldInputs } from "@/components/crm/fields/CustomFieldInputs";
import { DrawerLoading, LeadsShell, type DrawerTab } from "@/components/leads/LeadsShell";
import { DRAWER_TABS, LeadDrawer } from "@/components/leads/LeadDrawer";
import { FilterBar, type FilterSelect } from "@/components/leads/FilterBar";
import { LeadModal } from "@/components/leads/LeadModal";
import { HighlightStar, LeadNameLink, LeadRow, OpenLeadButton, TrashButton } from "@/components/leads/LeadRowParts";
import {
  IconBell,
  IconBin,
  IconClock,
  IconCold,
  IconDoc,
  IconDownload,
  IconEdit,
  IconHot,
  IconInbox,
  IconList,
  IconPhone,
  IconPlus,
  IconSearch,
  IconStar,
  IconUpload,
  IconUser,
  IconWarm,
  IconWhatsApp,
} from "@/components/leads/icons";
import type { Client, LeadCustomField } from "@/lib/types";
import { ImportWizard } from "./import/ImportWizard";

export const metadata: Metadata = { title: "Leads" };

// The Leads list in the Luca CRM layout: stage tabs with counts, the filter bar, Table /
// Board, row tick boxes with the dark bulk bar, a pager, the Add lead and Import CSV
// popups, and the right-side lead drawer (?lead=<id>). Data, scope and actions are
// Brixora's own: clientListQuery (scope via clientScope, Trash excluded) builds the WHERE.

// Client types each desk usually works (the type filter offers only these on a desk).
const DESK_TYPES: Record<Desk, string[]> = { sale: ["seller"], rent: ["tenant", "landlord"], buy: ["buyer", "investor"] };
const DESK_DEFAULT_TYPE: Record<Desk, Client["type"]> = { sale: "seller", rent: "tenant", buy: "buyer" };
const PER_PAGE = [25, 50, 100];

type Row = Client & {
  agent_name: string | null;
  agent_email: string | null;
  creator_name: string | null;
  enquiries: number;
  unread: number;
  last_note: string | null;
  last_note_at: string | null;
  last_enquiry: string | null;
  last_enquiry_at: string | null;
};

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function ClientsPage({ searchParams }: PageProps<"/admin/clients">) {
  const staff = await requireStaff();
  await connection();
  const sp = await searchParams;
  const now = nowMs();
  const isAdmin = staff.role === "admin";
  // The desk the list is for (null = all desks): sellers, rent clients, or buyers and investors.
  const desk = await activeDesk(staff);
  // Filters, tabs (the desk's stages) and scope in one place, shared with the board and export.
  const query = await clientListQuery(staff, desk, sp);
  const { params, stages } = query;
  const board = params.view === "board";
  const per = PER_PAGE.includes(Number(one(sp.per))) ? Number(one(sp.per)) : PER_PAGE[0];
  const leadId = /^[0-9a-f-]{36}$/i.test(one(sp.lead)) ? one(sp.lead) : null;
  const leadTab: DrawerTab = (DRAWER_TABS as string[]).includes(one(sp.ltab)) ? (one(sp.ltab) as DrawerTab) : "overview";

  // Tab counts: the filters without the tab (scope, desk and Trash already in boardWhere).
  const boardWhere = query.boardWhere.join(" AND ");
  const [byStatus, dueCount, staffList, sources, library, map] = await Promise.all([
    db.all<{ status: string; n: number }>(`SELECT c.status, COUNT(*) AS n FROM clients c WHERE ${boardWhere} GROUP BY c.status`, query.boardValues),
    db.count(`SELECT COUNT(*) FROM clients c WHERE ${boardWhere} AND c.status NOT IN ('won', 'lost') AND c.next_follow_up <= ?`, [...query.boardValues, fromNow(86_400_000)]),
    isAdmin ? staffOptions() : Promise.resolve([]),
    allSources(),
    allTags(),
    stageMap(),
  ]);
  const countOf = new Map(byStatus.map((r) => [r.status, Number(r.n)]));
  const allCount = byStatus.reduce((t, r) => t + Number(r.n), 0);
  const openCount = byStatus.filter((r) => r.status !== "won" && r.status !== "lost").reduce((t, r) => t + Number(r.n), 0);
  const tabCount = (key: string) => (key === "open" ? openCount : key === "due" ? dueCount : key === "all" ? allCount : (countOf.get(key) ?? 0));
  const total = tabCount(params.tab);
  const pages = Math.max(1, Math.ceil(total / per));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(one(sp.page))) || 1));

  // New leads (fresh enquiries nobody has contacted yet) come first, newest first.
  const isNew = "(c.status = 'new' AND c.first_contact_at IS NULL)";
  const order =
    params.tab === "due"
      ? "c.next_follow_up ASC"
      : `${isNew} DESC, (CASE WHEN ${isNew} THEN c.created_at END) DESC, unread DESC, (c.next_follow_up IS NULL), c.next_follow_up ASC, c.updated_at DESC`;
  const rows =
    board || total === 0
      ? []
      : await db.all<Row>(
          `SELECT c.*, u.name AS agent_name, u.email AS agent_email, cb.name AS creator_name,
                  (SELECT COUNT(*) FROM enquiries e WHERE e.client_id = c.id) AS enquiries,
                  (SELECT COUNT(*) FROM enquiry_messages m JOIN enquiries e ON e.id = m.enquiry_id
                    WHERE e.client_id = c.id AND m.sender = 'member' AND m.read_at IS NULL) AS unread,
                  (SELECT a.body FROM client_activities a WHERE a.client_id = c.id AND a.type = 'note' ORDER BY a.created_at DESC LIMIT 1) AS last_note,
                  (SELECT MAX(a.created_at) FROM client_activities a WHERE a.client_id = c.id AND a.type = 'note') AS last_note_at,
                  (SELECT e.message FROM enquiries e WHERE e.client_id = c.id ORDER BY e.created_at DESC LIMIT 1) AS last_enquiry,
                  (SELECT MAX(e.created_at) FROM enquiries e WHERE e.client_id = c.id) AS last_enquiry_at
             FROM clients c LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN users cb ON cb.id = c.created_by
            WHERE ${query.where.join(" AND ")}
            ORDER BY ${order} LIMIT ${per} OFFSET ${(page - 1) * per}`,
          query.values,
        );
  const rowTags = await tagsForClients(rows.map((r) => r.id));

  // URLs. `extra` carries the list-only params (page, rows per page).
  const listOnly = (p: { page?: number; per?: number } = {}) => ({
    ...((p.page ?? page) > 1 ? { page: String(p.page ?? page) } : {}),
    ...((p.per ?? per) !== PER_PAGE[0] ? { per: String(p.per ?? per) } : {}),
  });
  const href = (over: Partial<ClientListParams>, extra: Record<string, string> = {}) => {
    const qs = clientListSearch({ ...params, ...over }, extra);
    return `/admin/clients${qs ? `?${qs}` : ""}`;
  };
  const search = clientListSearch(params, board ? {} : listOnly());
  const listHref = href({ view: "list" });
  const boardHref = href({ view: "board" });
  const keep: Record<string, string> = {
    ...(params.tab !== "open" ? { tab: params.tab } : {}),
    ...(board ? { view: "board" } : {}),
    ...(per !== PER_PAGE[0] ? { per: String(per) } : {}),
  };
  const exportSearch = clientListSearch({ ...params, view: "list" });
  const agentOptions = staffList.filter((s) => s.agent_type !== "broker").map((s) => ({ value: String(s.id), label: s.name ?? s.email ?? "" }));
  const trashed = isAdmin ? await db.count("SELECT COUNT(*) FROM clients WHERE deleted_at IS NOT NULL").catch(() => 0) : 0;
  const unassigned = await unassignedCount(staff, desk).catch(() => 0);

  const selects: FilterSelect[] = [
    {
      key: "type",
      label: "Type",
      options: [
        { value: "", label: "All" },
        ...CLIENT_TYPES.filter((t) => !desk || DESK_TYPES[desk].includes(t.value) || t.value === params.type).map((t) => ({ value: t.value, label: t.label })),
      ],
    },
    ...(isAdmin
      ? [
          {
            key: "agent" as const,
            label: "Agent",
            searchable: true,
            options: [{ value: "", label: "Everyone" }, { value: "none", label: "Unassigned" }, ...agentOptions],
          },
        ]
      : []),
    { key: "source", label: "Source", searchable: sources.length > 10, options: [{ value: "", label: "All" }, ...sourceOptions(sources, params.source)] },
    {
      key: "temp",
      label: "Temp",
      options: [{ value: "", label: "Any" }, ...TEMPERATURES.map((t) => ({ value: t.value, label: `${t.icon} ${t.label}` })), { value: "none", label: "Not set" }],
    },
    ...(library.length
      ? [
          {
            key: "tag" as const,
            label: "Tag",
            searchable: library.length > 8,
            options: [{ value: "", label: "All" }, ...library.map((t) => ({ value: String(t.id), label: t.label, hint: t.isActive ? undefined : "Turned off" }))],
          },
        ]
      : []),
    { key: "flag", label: "Flag", options: [{ value: "", label: "Any" }, ...LEAD_FLAGS.map((f) => ({ value: f.param, label: `${f.icon} ${f.short}` }))] },
  ];

  // "Filters active" banner chips (Luca).
  const chips: string[] = [];
  if (params.q) chips.push(`“${params.q}”`);
  for (const s of selects) {
    const v = params[s.key];
    if (v) chips.push(`${s.label}: ${s.options.find((o) => o.value === v)?.label ?? v}`);
  }
  if (params.from || params.to) chips.push(`Added ${params.from ? formatDate(`${params.from}T12:00:00+05:30`) : "…"} – ${params.to ? formatDate(`${params.to}T12:00:00+05:30`) : "now"}`);
  const clearHref = href({ q: "", agent: "", type: "", source: "", temp: "", tag: "", flag: "", from: "", to: "" });

  const today = istInputValue(new Date(now).toISOString()).slice(0, 10);

  return (
    <div className="leads-ui">
      <LeadsShell search={search} openId={leadId}>
        <div className="crm-head">
          <div className="crm-title">
            <h1>Leads</h1>
            {desk && <span className="crm-desk">{deskLabel(desk)}</span>}
            <p>{isAdmin ? "Website enquiries arrive here automatically." : `Leads assigned to you${desk ? ` on the ${deskLabel(desk).toLowerCase()}` : ""}.`}</p>
          </div>
          <div className="crm-toolbar">
            {isAdmin && (
              <LeadModal
                title="Import leads (CSV)"
                subtitle="Upload a CSV, match its columns to lead fields, check the preview, then import."
                trigger={
                  <>
                    <IconUpload /> Import
                  </>
                }
                triggerClassName="crm-tb-btn"
                wide
                refreshOnClose
              >
                <Suspense fallback={<div className="dw-skel h-64" />}>
                  <ImportBody />
                </Suspense>
              </LeadModal>
            )}
            {isAdmin && (
              <LeadModal
                title="Unassigned leads"
                subtitle="Open leads with no agent. Assign them by hand or run the round-robin again."
                trigger={
                  <>
                    <IconUser /> Unassigned
                    <span className="crm-tb-count tabular-nums">{unassigned}</span>
                  </>
                }
                triggerClassName={`crm-tb-btn crm-tb-unassigned${unassigned > 0 ? " crm-tb-warn" : ""}`}
                wide
                refreshOnClose
              >
                <Suspense fallback={<div className="dw-skel h-64" />}>
                  <UnassignedLeads staff={staff} desk={desk} inPopup />
                </Suspense>
              </LeadModal>
            )}
            <a href={`/admin/clients/export${exportSearch ? `?${exportSearch}` : ""}`} download className="crm-tb-btn" title="Download the leads in this view as a CSV file">
              <IconDownload /> Export
            </a>
            {isAdmin && (
              <Link href="/admin/clients/trash" className="crm-tb-btn" aria-label={`Trash, ${trashed} lead${trashed === 1 ? "" : "s"}`}>
                <IconBin /> Trash
                {trashed > 0 && <span className="crm-tb-count tabular-nums">{trashed}</span>}
              </Link>
            )}
            <LeadModal
              title="Add lead"
              subtitle={isAdmin ? undefined : "The lead will be assigned to you."}
              trigger={
                <>
                  <IconPlus /> Add Lead
                </>
              }
              triggerClassName="crm-tb-btn crm-tb-primary"
            >
              <Suspense fallback={<div className="dw-skel h-64" />}>
                <AddLeadBody isAdmin={isAdmin} desk={desk} />
              </Suspense>
            </LeadModal>
          </div>
        </div>

        {!board && (
          <nav className="crm-tabs" aria-label="Stages">
            {[
              { key: "open", label: "Open", icon: <IconInbox /> },
              { key: "due", label: "Follow-ups due", icon: <IconClock /> },
              ...stages.map((s) => ({ key: s.key, label: s.label, icon: <span className="crm-tab-dot" style={{ backgroundColor: s.color }} /> })),
              { key: "all", label: "All", icon: <IconList /> },
            ].map((t) => (
              <Link
                key={t.key}
                href={href({ tab: t.key, view: "list" }, listOnly({ page: 1 }))}
                scroll={false}
                aria-current={params.tab === t.key ? "page" : undefined}
                className={`crm-tab${params.tab === t.key ? " active" : ""}`}
              >
                <span className="crm-tab-ico">{t.icon}</span>
                <span>
                  {t.label} <span className="crm-tab-count">({tabCount(t.key).toLocaleString("en-IN")})</span>
                </span>
              </Link>
            ))}
          </nav>
        )}

        <FilterBar
          values={{ q: params.q, type: params.type, agent: params.agent, source: params.source, temp: params.temp, tag: params.tag, flag: params.flag, from: params.from, to: params.to }}
          selects={selects}
          keep={keep}
          view={params.view}
          listHref={listHref}
          boardHref={boardHref}
        />

        {chips.length > 0 && (
          <div className="crm-active-filters">
            <span className="af-label">Filters active</span>
            {chips.map((c) => (
              <span key={c} className="af-chip">
                {c}
              </span>
            ))}
            <Link href={clearHref} scroll={false} className="af-clear">
              Clear all
            </Link>
          </div>
        )}


        {board ? (
          <div className="crm-board">
            <LeadsBoard staff={staff} desk={desk} query={query} now={now} openInDrawer />
          </div>
        ) : (
          <BulkSelection stages={stages.map((s) => ({ value: s.key, label: s.label, color: s.color }))} agents={agentOptions} isAdmin={isAdmin}>
            <div className="crm-table-wrap">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>{rows.length > 0 && <SelectAll ids={rows.map((c) => c.id)} />}</th>
                    <th>
                      <span className="th-sort">Lead name</span>
                    </th>
                    {isAdmin && (
                      <th className="col-assign">
                        <span className="th-sort">Assign to</span>
                      </th>
                    )}
                    <th className="col-status">
                      <span className="th-sort">Stage &amp; tags</span>
                    </th>
                    <th className="col-source">
                      <span className="th-sort">Source</span>
                    </th>
                    <th className="col-note">
                      <span className="th-sort">Latest note / enquiry</span>
                    </th>
                    <th className="col-fu">
                      <span className="th-sort">Follow-up</span>
                    </th>
                    <th className="col-created">
                      <span className="th-sort">Created</span>
                    </th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={isAdmin ? 9 : 8} className="crm-empty">
                        <IconSearch />
                        <div>
                          {query.filtered
                            ? "No leads match the current filters."
                            : params.tab === "due"
                              ? "No follow-ups due. Nice."
                              : desk
                                ? `No ${deskLabel(desk).toLowerCase()} leads here yet.`
                                : "No leads here yet."}
                        </div>
                      </td>
                    </tr>
                  )}
                  {rows.map((c) => {
                    const cDesk = clientDesk(c);
                    const stage = findStage(map[cDesk], c.status);
                    const over = slaOverHours(stage, c.stage_changed_at, now);
                    const tags = rowTags.get(c.id) ?? [];
                    const fuAt = c.next_follow_up ? new Date(c.next_follow_up).getTime() : null;
                    const fuDay = c.next_follow_up ? istInputValue(c.next_follow_up).slice(0, 10) : "";
                    const fu = fuAt === null ? null : fuAt < now ? "overdue" : fuDay === today ? "today" : "upcoming";
                    const agent = c.assigned_to ? (c.agent_name ?? c.agent_email ?? "Agent") : null;
                    return (
                      <LeadRow key={c.id} id={c.id} name={c.name} highlighted={Boolean(c.is_highlighted)} unassigned={isAdmin && !c.assigned_to}>
                        <td>
                          <RowSelect id={c.id} label={c.name} />
                        </td>
                        <td>
                          <div className="cell-name">
                            <span className="lf-flags">
                              <span className={`lf-flag ${c.assigned_to ? "lf-assigned" : "lf-muted"}`} title={agent ? `Assigned to ${agent}` : "Unassigned"}>
                                <IconUser />
                              </span>
                              <HighlightStar id={c.id} on={Boolean(c.is_highlighted)} />
                              {c.temperature === "hot" ? (
                                <span className="lf-flag lf-hot" title="Hot">
                                  <IconHot />
                                </span>
                              ) : c.temperature === "warm" ? (
                                <span className="lf-flag lf-warm" title="Warm">
                                  <IconWarm />
                                </span>
                              ) : c.temperature === "cold" ? (
                                <span className="lf-flag lf-cold" title="Cold">
                                  <IconCold />
                                </span>
                              ) : (
                                <span className="lf-flag lf-placeholder" aria-hidden />
                              )}
                            </span>
                            <span className="cn-text">
                              <LeadNameLink id={c.id} name={c.name} className="cn-name">
                                <span>
                                  {c.is_hot ? (
                                    <span className="text-red-500" title="Priority (hot lead)">
                                      ★{" "}
                                    </span>
                                  ) : null}
                                  {c.name}
                                </span>
                                {c.status === "new" && !c.first_contact_at && <span className="cn-new">New</span>}
                                {c.unread > 0 && <span className="cn-new">{c.unread} new</span>}
                              </LeadNameLink>
                              <span className="cn-sub" title={requirementSummary(c)}>
                                {displayPhone(c.phone)}
                                {" · "}
                                {requirementSummary(c)}
                                {!desk && ` · ${DESKS.find((d) => d.value === cDesk)?.short ?? ""}`}
                                {c.enquiries > 0 && ` · ${c.enquiries} enquir${c.enquiries === 1 ? "y" : "ies"}`}
                              </span>
                            </span>
                          </div>
                        </td>
                        {isAdmin && (
                          <td>
                            {agent ? (
                              <span className="assign-cell" title={agent}>
                                <span className="assign-avt">{agent.charAt(0).toUpperCase()}</span>
                                <span className="assign-name">{agent}</span>
                              </span>
                            ) : (
                              <span className="assign-cell unassigned" title="No agent yet">
                                <IconUser />
                                Unassigned
                                <span className="assign-alert" aria-hidden>
                                  !
                                </span>
                              </span>
                            )}
                          </td>
                        )}
                        <td className="cell-status">
                          <span className="lf-pill" style={stageBadgeStyle(stage?.color ?? "#71717a")}>
                            <span className="dot" />
                            {stage?.label ?? c.status}
                          </span>
                          {over > 0 && <span className="lf-sla">{over >= 48 ? `${Math.floor(over / 24)}d over` : `${Math.max(1, Math.floor(over))}h over`}</span>}
                          <div className="lf-tags" data-no-row>
                            {tags.slice(0, 2).map((t) => (
                              <span key={t.id} className="lf-tag" style={{ backgroundColor: tagColor(t.color) }} title={t.label}>
                                {t.label}
                              </span>
                            ))}
                            <LeadQuickMenu
                              clientId={c.id}
                              name={c.name}
                              state={{ temperature: c.temperature ?? null, is_hot: Boolean(c.is_hot), is_highlighted: Boolean(c.is_highlighted), about_to_convert: Boolean(c.about_to_convert) }}
                              tags={tags}
                              library={library}
                              canCreate={isAdmin}
                              showTags={false}
                            />
                          </div>
                        </td>
                        <td>{sourceLabel(sources, c.source)}</td>
                        <td>
                          {c.last_note ? (
                            <div className="ln-box" title={`${c.last_note}${c.last_note_at ? `\n— ${formatDateTime(c.last_note_at)}` : ""}`}>
                              <span className="ln-text">{c.last_note}</span>
                            </div>
                          ) : c.last_enquiry ? (
                            // No note yet: show what they asked in their enquiry.
                            <div className="ln-box" title={`Enquiry: ${c.last_enquiry}${c.last_enquiry_at ? `\n— ${formatDateTime(c.last_enquiry_at)}` : ""}`}>
                              <span className="ln-text">“{c.last_enquiry}”</span>
                            </div>
                          ) : (
                            <div className="ln-box empty">—</div>
                          )}
                        </td>
                        <td>
                          {fu ? (
                            <span className={`fu-pill fu-${fu}`}>
                              <span className="fu-when">{fu === "overdue" ? "Overdue" : fu === "today" ? "Today" : "Upcoming"}</span>
                              <span className="fu-date">{formatDateTime(c.next_follow_up)}</span>
                            </span>
                          ) : (
                            <span className="fu-none">—</span>
                          )}
                          <CallbackTimer at={c.next_follow_up} now={now} status={c.status} />
                        </td>
                        <td className="created-cell">
                          <strong>{c.creator_name ?? sourceLabel(sources, c.source)}</strong>
                          <small>{formatDate(c.created_at)}</small>
                        </td>
                        <td>
                          <div className="row-actions">
                            <OpenLeadButton id={c.id} name={c.name} title="Open" className="row-act ra-edit">
                              <IconEdit />
                            </OpenLeadButton>
                            <OpenLeadButton id={c.id} name={c.name} tab="activity" title="History" className="row-act ra-history">
                              <IconClock />
                            </OpenLeadButton>
                            <OpenLeadButton id={c.id} name={c.name} tab="reminders" title="Reminders" className="row-act ra-bell">
                              <IconBell />
                            </OpenLeadButton>
                            <a href={`https://wa.me/${c.phone}`} target="_blank" rel="noopener" className="row-act ra-wa" title="WhatsApp" aria-label={`WhatsApp ${c.name}`}>
                              <IconWhatsApp />
                            </a>
                            <a href={`tel:+${c.phone}`} className="row-act ra-call" title={`Call ${displayPhone(c.phone)}`} aria-label={`Call ${c.name}`}>
                              <IconPhone />
                            </a>
                            <OpenLeadButton id={c.id} name={c.name} tab="files" title="Files" className="row-act ra-doc">
                              <IconDoc />
                            </OpenLeadButton>
                            {isAdmin && <TrashButton id={c.id} name={c.name} />}
                          </div>
                        </td>
                      </LeadRow>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="crm-foot">
              <div className="crm-legend">
                <span>
                  <IconUser className="lf-assigned" /> Assigned
                </span>
                <span>
                  <IconStar filled className="lf-star" /> Highlighted
                </span>
                <span>
                  <IconHot className="lf-hot" /> Hot
                </span>
                <span>
                  <IconWarm className="lf-warm" /> Warm
                </span>
                <span>
                  <IconCold className="lf-cold" /> Cold
                </span>
                <span>
                  <span className="text-red-500">★</span> Priority
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="crm-rows">
                  Rows
                  {PER_PAGE.map((n) => (
                    <Link key={n} href={href({}, listOnly({ page: 1, per: n }))} scroll={false} className={n === per ? "active" : undefined}>
                      {n}
                    </Link>
                  ))}
                </span>
                <span className="crm-page-info">
                  {total === 0 ? "0 leads" : `${((page - 1) * per + 1).toLocaleString("en-IN")}–${Math.min(total, page * per).toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}`}
                </span>
                <Pager page={page} pages={pages} hrefFor={(p) => href({}, listOnly({ page: p }))} />
              </div>
            </div>
          </BulkSelection>
        )}

        {leadId && (
          <Suspense key={leadId} fallback={<DrawerLoading id={leadId} />}>
            <LeadDrawer staff={staff} id={leadId} tab={leadTab} now={now} />
          </Suspense>
        )}
      </LeadsShell>
    </div>
  );
}

function Pager({ page, pages, hrefFor }: { page: number; pages: number; hrefFor: (p: number) => string }) {
  const shown = [...new Set([1, page - 1, page, page + 1, pages])].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  const items: (number | "gap")[] = [];
  for (const p of shown) {
    const last = items[items.length - 1];
    if (typeof last === "number" && p - last > 1) items.push("gap");
    items.push(p);
  }
  return (
    <nav className="crm-pager" aria-label="Pages">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} scroll={false} aria-label="Previous page">
          ‹
        </Link>
      ) : (
        <span className="disabled" aria-hidden>
          ‹
        </span>
      )}
      {items.map((p, i) =>
        p === "gap" ? (
          <span key={`gap-${i}`} className="gap">
            …
          </span>
        ) : p === page ? (
          <span key={p} className="active" aria-current="page">
            {p}
          </span>
        ) : (
          <Link key={p} href={hrefFor(p)} scroll={false}>
            {p}
          </Link>
        ),
      )}
      {page < pages ? (
        <Link href={hrefFor(page + 1)} scroll={false} aria-label="Next page">
          ›
        </Link>
      ) : (
        <span className="disabled" aria-hidden>
          ›
        </span>
      )}
    </nav>
  );
}

/** The Add lead popup's form: Brixora's client form; a new lead opens in the drawer. */
async function AddLeadBody({ isAdmin, desk }: { isAdmin: boolean; desk: Desk | null }) {
  const [staffList, sources] = await Promise.all([staffOptions(), allSources()]);
  return (
    <ClientForm
      staff={staffList}
      isAdmin={isAdmin}
      defaultType={desk ? DESK_DEFAULT_TYPE[desk] : undefined}
      sources={sourceOptions(sources)}
      extraFields={<CustomFieldInputs desk={desk} values={null} />}
      afterSave="drawer"
    />
  );
}

/** The Import CSV popup: Brixora's import wizard (admins; import-actions re-checks). */
async function ImportBody() {
  const [sources, ...fieldLists] = await Promise.all([activeSources(), ...(["sale", "rent", "buy"] as Desk[]).map((d) => fieldsFor(d))]);
  const fields: LeadCustomField[] = [];
  for (const list of fieldLists) for (const f of list) if (!fields.some((x) => x.field_key === f.field_key)) fields.push(f);
  return (
    <ImportWizard
      sources={sources.map((s) => ({ value: s.key, label: s.label }))}
      types={CLIENT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
      desks={DESKS.map((d) => ({ value: d.value, label: d.label }))}
      customFields={fields.map((f) => ({
        key: `cf:${f.field_key}`,
        label: f.label,
        hint: `Custom field${f.desk ? ` · ${DESKS.find((d) => d.value === f.desk)?.label ?? f.desk}` : ""}${f.field_type === "select" && f.options_json?.length ? ` · ${f.options_json.slice(0, 4).join(", ")}${f.options_json.length > 4 ? "…" : ""}` : ""}`,
      }))}
    />
  );
}
