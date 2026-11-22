import type { Staff } from "@/lib/auth";
import { clientListSearch, type ClientListQuery } from "@/lib/client-filters";
import { db } from "@/lib/db";
import { clientDesk, deskLabel, DESKS, type Desk } from "@/lib/desks";
import { displayPhone, formatDateTime, formatPrice } from "@/lib/format";
import { findStage, slaOverHours, stageMap } from "@/lib/lead-stages";
import { allTags, tagsForClients } from "@/lib/lead-tags";
import { requirementSummary } from "@/components/crm/ClientBadges";
import type { Client } from "@/lib/types";
import { BoardView, type BoardCard, type BoardColumn } from "./BoardView";

// Leads board (Kanban) for /admin/clients?view=board. Columns are the desk's stages
// (query.stages; every desk's merged by key when an admin views all desks), cards are the
// leads matching the Clients filters (query.boardWhere: scope, desk and filters, without
// the stage tab). Each column shows its first CARDS_PER_COLUMN leads (priority, then the
// soonest follow-up; won / lost: most recently closed) and links to the full list.
// Moves go through moveBoardCard (board-actions.ts) → changeClientStage (race-safe, logged).

const CARDS_PER_COLUMN = 50;
const OTHER = "__other";

type Row = Pick<
  Client,
  | "id"
  | "name"
  | "phone"
  | "type"
  | "desk"
  | "listing_type"
  | "status"
  | "bedrooms"
  | "budget_min"
  | "budget_max"
  | "localities"
  | "temperature"
  | "deal_value"
  | "next_follow_up"
  | "stage_changed_at"
  | "assigned_to"
> & {
  is_hot: unknown;
  is_highlighted: unknown;
  about_to_convert: unknown;
  agent_name: string | null;
  agent_email: string | null;
};

const truthy = (v: unknown) => v === true || v === 1 || v === "1";

export async function LeadsBoard({ staff, desk, query, now, openInDrawer = false }: { staff: Staff; desk: Desk | null; query: ClientListQuery; now: number; openInDrawer?: boolean }) {
  const where = query.boardWhere.join(" AND ");
  const [rows, counts, map, library] = await Promise.all([
    db.all<Row>(
      `SELECT x.* FROM (
         SELECT c.id, c.name, c.phone, c.type, c.desk, c.listing_type, c.status, c.bedrooms, c.budget_min, c.budget_max,
                c.localities, c.temperature, c.is_hot, c.is_highlighted, c.about_to_convert, c.deal_value, c.next_follow_up,
                c.stage_changed_at, c.assigned_to, u.name AS agent_name, u.email AS agent_email,
                ROW_NUMBER() OVER (
                  PARTITION BY c.status
                  ORDER BY CASE WHEN c.status IN ('won', 'lost') THEN c.stage_changed_at END DESC,
                           c.is_hot DESC, c.about_to_convert DESC, c.is_highlighted DESC,
                           (c.next_follow_up IS NULL), c.next_follow_up ASC, c.updated_at DESC
                ) AS rn
           FROM clients c LEFT JOIN users u ON u.id = c.assigned_to
          WHERE ${where}
       ) x
       WHERE x.rn <= ?
       ORDER BY x.status, x.rn`,
      [...query.boardValues, CARDS_PER_COLUMN],
    ),
    db.all<{ status: string; n: number; total: number | null }>(
      `SELECT c.status, COUNT(*) AS n, SUM(c.deal_value) AS total FROM clients c WHERE ${where} GROUP BY c.status`,
      query.boardValues,
    ),
    stageMap(),
    allTags(),
  ]);
  const tags = await tagsForClients(rows.map((r) => r.id));

  // Columns: the stages shown, plus "Other" for leads whose stage no longer exists on their desk.
  const known = new Set(query.stages.map((s) => s.key));
  const countOf = new Map(counts.map((c) => [c.status, { n: Number(c.n), total: Number(c.total ?? 0) }]));
  const columns: BoardColumn[] = query.stages.map((s) => ({
    key: s.key,
    label: s.label,
    color: s.color,
    kind: s.kind,
    count: countOf.get(s.key)?.n ?? 0,
    total: countOf.get(s.key)?.total ?? 0,
    href: `/admin/clients?${clientListSearch({ ...query.params, view: "list" }, { tab: s.key })}`,
  }));
  const strays = counts.filter((c) => !known.has(c.status));
  if (strays.length) {
    columns.push({
      key: OTHER,
      label: "Other stages",
      color: "#71717a",
      kind: "open",
      count: strays.reduce((n, c) => n + Number(c.n), 0),
      total: strays.reduce((n, c) => n + Number(c.total ?? 0), 0),
      href: null,
    });
  }

  const cards: BoardCard[] = rows.map((r) => {
    const cDesk = clientDesk(r);
    const stage = findStage(map[cDesk], r.status);
    const lt = r.listing_type ?? undefined;
    const due = r.next_follow_up ? new Date(r.next_follow_up).getTime() : null;
    const over = slaOverHours(stage, r.stage_changed_at, now);
    return {
      id: r.id,
      name: r.name,
      phone: r.phone,
      phoneText: displayPhone(r.phone),
      desk: cDesk,
      deskText: DESKS.find((d) => d.value === cDesk)?.short ?? "",
      status: r.status,
      column: known.has(r.status) ? r.status : OTHER,
      stageText: stage?.label ?? r.status,
      summary: requirementSummary(r),
      agent: r.assigned_to ? (r.agent_name ?? r.agent_email ?? "Agent") : null,
      flags: {
        temperature: r.temperature ?? null,
        is_hot: truthy(r.is_hot),
        is_highlighted: truthy(r.is_highlighted),
        about_to_convert: truthy(r.about_to_convert),
      },
      tags: tags.get(r.id) ?? [],
      dealText: r.deal_value ? formatPrice(Number(r.deal_value), lt) : null,
      followUpText: r.next_follow_up ? formatDateTime(r.next_follow_up) : null,
      followUpOverdue: due !== null && due < now,
      slaOverText: over > 0 ? (over >= 48 ? `${Math.floor(over / 24)} days over` : `${Math.max(1, Math.floor(over))} h over`) : null,
    };
  });

  // Which stage keys each desk has, so a card is only offered (and dropped on) its own desk's stages.
  const deskStages = Object.fromEntries((["sale", "rent", "buy"] as Desk[]).map((d) => [d, map[d].map((s) => s.key)])) as Record<Desk, string[]>;

  return (
    <>
      {!desk && staff.role === "admin" && (
        <p className="mb-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
          You&apos;re looking at every desk together, so stages with the same name share a column. Pick Sale or Rent in the sidebar to work one
          desk&apos;s own pipeline. A lead can only move to stages of its own desk.
        </p>
      )}
      <BoardView
        columns={columns}
        cards={cards}
        deskStages={deskStages}
        library={library}
        canCreateTag={staff.role === "admin"}
        showDesk={!desk}
        perColumn={CARDS_PER_COLUMN}
        leadHref={openInDrawer ? `/admin/clients?${clientListSearch(query.params)}` : undefined}
        emptyText={query.filtered ? "No leads match these filters." : desk ? `No ${deskLabel(desk).toLowerCase()} leads yet.` : "No leads yet."}
      />
    </>
  );
}
