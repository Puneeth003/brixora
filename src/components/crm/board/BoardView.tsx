"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { moveBoardCard } from "@/app/admin/board-actions";
import type { Desk } from "@/lib/desks";
import { formatPrice } from "@/lib/format";
import { stageBadgeStyle } from "@/lib/lead-stages-shared";
import type { LeadFlagState, TagChip, TagOption } from "@/lib/lead-tags-shared";
import type { StageKind } from "@/lib/types";
import { LeadQuickMenu, TagChips, TemperatureChip } from "@/components/crm/lead-flags/LeadFlagControls";
import { Popover, PopoverHeading } from "@/components/crm/lead-flags/Popover";
import { WonDealDialog } from "@/components/deals/WonDealDialog";
import { LostReasonDialog } from "./LostReasonDialog";

// The interactive part of the leads board. Cards move by drag and drop (desktop), by the
// ‹ › buttons or the "Move to" menu (keyboard, touch). A move shows at once and is saved
// by moveBoardCard; if someone else moved the lead meanwhile, it goes back and the board
// offers a reload. Moving to a "lost" stage asks for the reason first; an admin moving one
// to Won records its deal first (the Won pop-up), and the board refreshes once it's saved.

export type BoardColumn = {
  key: string;
  label: string;
  color: string;
  kind: StageKind;
  count: number;
  /** Sum of deal values in the column (all its leads, not only the cards shown). */
  total: number;
  /** The full list for this stage; null for the "Other stages" column. */
  href: string | null;
};

export type BoardCard = {
  id: string;
  name: string;
  phone: string;
  desk: Desk;
  deskText: string;
  /** Stage key stored on the lead. */
  status: string;
  /** Column it shows in (its status, or "Other stages"). */
  column: string;
  stageText: string;
  summary: string;
  agent: string | null;
  flags: LeadFlagState;
  tags: TagChip[];
  dealText: string | null;
  followUpText: string | null;
  followUpOverdue: boolean;
  slaOverText: string | null;
};

type Notice = { tone: "error" | "info"; text: string; reload?: boolean };

export function BoardView({
  columns,
  cards: serverCards,
  deskStages,
  library,
  canCreateTag,
  showDesk,
  perColumn,
  emptyText,
  leadHref,
}: {
  columns: BoardColumn[];
  cards: BoardCard[];
  deskStages: Record<Desk, string[]>;
  library: TagOption[];
  canCreateTag: boolean;
  showDesk: boolean;
  perColumn: number;
  emptyText: string;
  /** The Leads list URL (with its filters): a card's name then opens the lead drawer (…&lead=<id>) instead of the lead page. */
  leadHref?: string;
}) {
  const router = useRouter();
  const [cards, setCards] = useState(serverCards);
  const [counts, setCounts] = useState(() => Object.fromEntries(columns.map((c) => [c.key, c.count])));
  const [seen, setSeen] = useState({ serverCards, columns });
  if (seen.serverCards !== serverCards || seen.columns !== columns) {
    // Fresh data from the server (after a save or a refresh): it wins over local moves.
    setSeen({ serverCards, columns });
    setCards(serverCards);
    setCounts(Object.fromEntries(columns.map((c) => [c.key, c.count])));
  }
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const [busy, setBusy] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [announce, setAnnounce] = useState("");
  const [lostAsk, setLostAsk] = useState<{ card: BoardCard; to: BoardColumn } | null>(null);
  const [dealFor, setDealFor] = useState<string | null>(null);
  const focusAfter = useRef<string | null>(null);

  useEffect(() => {
    // Keep keyboard focus on a card that just moved to another column.
    if (!focusAfter.current) return;
    const el = document.querySelector<HTMLElement>(`[data-card-id="${focusAfter.current}"]`);
    focusAfter.current = null;
    el?.focus();
  });

  /** Columns a card may move to: its desk's stages that are on the board, in board order. */
  const targetsFor = (card: BoardCard) => columns.filter((c) => c.key !== "__other" && deskStages[card.desk]?.includes(c.key));
  const dragCard = dragId ? cards.find((c) => c.id === dragId) : undefined;

  async function move(card: BoardCard, to: BoardColumn, lostReason?: string) {
    if (to.key === card.column || busy.has(card.id)) return;
    if (!deskStages[card.desk]?.includes(to.key)) {
      setNotice({ tone: "error", text: `“${to.label}” isn't a stage on ${card.name}'s desk.` });
      return;
    }
    if (to.kind === "lost" && !lostReason) {
      setLostAsk({ card, to });
      return;
    }
    const from = card.column;
    setNotice(null);
    focusAfter.current = card.id;
    setBusy((b) => new Set(b).add(card.id));
    setCards((list) => [{ ...card, status: to.key, column: to.key, stageText: to.label }, ...list.filter((c) => c.id !== card.id)]);
    setCounts((c) => ({ ...c, [from]: Math.max(0, (c[from] ?? 1) - 1), [to.key]: (c[to.key] ?? 0) + 1 }));
    setAnnounce(`Moving ${card.name} to ${to.label}…`);
    let res: Awaited<ReturnType<typeof moveBoardCard>>;
    try {
      res = await moveBoardCard({ clientId: card.id, from: card.status, to: to.key, lostReason: lostReason ?? null });
    } catch {
      res = { ok: false, reason: "invalid", error: "Couldn't save the move. Check your connection and try again." };
    }
    setBusy((b) => {
      const n = new Set(b);
      n.delete(card.id);
      return n;
    });
    if (res.ok) {
      setAnnounce(`${card.name} moved to ${to.label}.`);
      return;
    }
    // Put it back where it was.
    setCards((list) => list.map((c) => (c.id === card.id ? card : c)));
    setCounts((c) => ({ ...c, [from]: (c[from] ?? 0) + 1, [to.key]: Math.max(0, (c[to.key] ?? 1) - 1) }));
    if (res.reason === "needs_deal") {
      setAnnounce(`Record ${card.name}'s deal to move them to ${to.label}.`);
      setDealFor(card.id);
      return;
    }
    setAnnounce(`${card.name} was not moved.`);
    setNotice({
      tone: "error",
      text: res.reason === "stale" ? `${res.error} The board may be out of date.` : res.error,
      reload: res.reason === "stale" || res.reason === "not_found",
    });
  }

  if (!cards.length && !columns.some((c) => c.count > 0)) {
    return (
      <div className="rounded-3xl border border-dashed border-[var(--s-border-strong)] bg-white p-10 text-center text-sm font-semibold text-[var(--s-muted)]">
        {emptyText}
      </div>
    );
  }

  return (
    <div>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {notice && (
        <div
          role="alert"
          className={`mb-4 flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold ${
            notice.tone === "error" ? "bg-red-50 text-red-800" : "bg-[var(--s-brand-soft)] text-[var(--brand)]"
          }`}
        >
          <span className="min-w-0 flex-1">{notice.text}</span>
          {notice.reload && (
            <button
              type="button"
              className="btn-secondary px-3 py-1.5 text-xs"
              onClick={() => {
                setNotice(null);
                router.refresh();
              }}
            >
              Reload board
            </button>
          )}
          <button type="button" aria-label="Dismiss" className="text-lg leading-none opacity-60 hover:opacity-100" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}
      <p className="mb-2 text-xs text-[var(--s-muted)] md:hidden">Swipe sideways to see every stage. Use ‹ › on a card to move it.</p>
      <div
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0 md:snap-none"
        role="list"
        aria-label="Leads by stage"
      >
        {columns.map((col) => {
          const inCol = cards.filter((c) => c.column === col.key);
          const count = counts[col.key] ?? inCol.length;
          const allowed = dragCard ? targetsFor(dragCard).some((t) => t.key === col.key) && dragCard.column !== col.key : false;
          const blocked = Boolean(dragCard) && !allowed && dragCard?.column !== col.key;
          const hidden = Math.max(0, count - inCol.length);
          return (
            <section
              key={col.key}
              role="listitem"
              aria-label={`${col.label}: ${count} lead${count === 1 ? "" : "s"}`}
              onDragOver={(e) => {
                if (!allowed) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overCol !== col.key) setOverCol(col.key);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverCol((k) => (k === col.key ? null : k));
              }}
              onDrop={(e) => {
                e.preventDefault();
                const card = cards.find((c) => c.id === (e.dataTransfer.getData("text/x-brixora-lead") || dragId));
                setOverCol(null);
                setDragId(null);
                if (card && allowed) void move(card, col);
              }}
              className={`flex w-[82vw] max-w-[300px] shrink-0 snap-start flex-col rounded-3xl bg-[var(--s-seg)] p-2 transition sm:w-[280px] ${
                overCol === col.key ? "ring-2 ring-[var(--brand)] ring-offset-2" : ""
              } ${blocked ? "opacity-50" : ""}`}
            >
              <header className="flex items-center gap-2 px-2 pt-1.5 pb-2">
                <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: col.color }} />
                <h3 className="min-w-0 flex-1 truncate text-sm font-extrabold text-[var(--s-text)]">{col.label}</h3>
                <span className="rounded-md bg-white px-1.5 py-px text-[11px] font-bold text-[var(--s-text-2)] tabular-nums">{count}</span>
              </header>
              {col.total > 0 && <p className="-mt-1 px-2 pb-2 text-[11px] font-semibold text-[var(--s-muted)]">{formatPrice(col.total)} in deal value</p>}
              <ol className="flex min-h-24 flex-1 flex-col gap-2 md:max-h-[calc(100vh-17rem)] md:overflow-y-auto md:pr-0.5">
                {inCol.map((card) => (
                  <Card
                    key={card.id}
                    card={card}
                    column={col}
                    targets={targetsFor(card)}
                    busy={busy.has(card.id)}
                    dragging={dragId === card.id}
                    showDesk={showDesk}
                    leadHref={leadHref}
                    library={library}
                    canCreateTag={canCreateTag}
                    onMove={(to) => void move(card, to)}
                    onDragStart={() => setDragId(card.id)}
                    onDragEnd={() => {
                      setDragId(null);
                      setOverCol(null);
                    }}
                  />
                ))}
                {!inCol.length && (
                  <li className="grid flex-1 place-items-center rounded-2xl border border-dashed border-[var(--s-border-strong)] px-3 py-6 text-center text-xs font-semibold text-[var(--s-muted)]">
                    {dragCard && allowed ? "Drop here" : "No leads"}
                  </li>
                )}
              </ol>
              {hidden > 0 && (
                <p className="px-2 pt-2 text-xs text-[var(--s-muted)]">
                  {col.kind === "open" ? `Showing the first ${Math.min(perColumn, inCol.length)}. ` : `Showing the latest ${Math.min(perColumn, inCol.length)}. `}
                  {col.href ? (
                    <Link href={col.href} className="font-bold text-[var(--brand)] hover:underline">
                      See all {count}
                    </Link>
                  ) : (
                    `${hidden} more`
                  )}
                </p>
              )}
            </section>
          );
        })}
      </div>
      <LostReasonDialog
        open={Boolean(lostAsk)}
        name={lostAsk?.card.name ?? ""}
        stage={lostAsk?.to.label ?? ""}
        onCancel={() => setLostAsk(null)}
        onConfirm={(reason) => {
          const ask = lostAsk;
          setLostAsk(null);
          if (ask) void move(ask.card, ask.to, reason);
        }}
      />
      <WonDealDialog
        clientId={dealFor}
        onClose={(message) => {
          setDealFor(null);
          if (!message) return;
          setNotice({ tone: "info", text: message });
          router.refresh();
        }}
      />
    </div>
  );
}

function Card({
  card,
  column,
  targets,
  busy,
  dragging,
  showDesk,
  library,
  canCreateTag,
  onMove,
  onDragStart,
  onDragEnd,
  leadHref,
}: {
  card: BoardCard;
  column: BoardColumn;
  targets: BoardColumn[];
  busy: boolean;
  dragging: boolean;
  showDesk: boolean;
  library: TagOption[];
  canCreateTag: boolean;
  onMove: (to: BoardColumn) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  leadHref?: string;
}) {
  const i = targets.findIndex((t) => t.key === column.key);
  // From "Other stages" (i = -1) the arrows offer the first stage; otherwise the neighbours.
  const prev = i > 0 ? targets[i - 1] : undefined;
  const next = i === -1 ? targets[0] : targets[i + 1];
  const highlighted = card.flags.is_highlighted;
  return (
    <li
      data-card-id={card.id}
      tabIndex={-1}
      draggable={!busy}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-brixora-lead", card.id);
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      aria-busy={busy}
      className={`group relative cursor-grab rounded-2xl bg-white p-3 shadow-[var(--s-shadow)] outline-none transition focus-visible:ring-2 focus-visible:ring-[var(--brand)] active:cursor-grabbing ${
        dragging ? "opacity-40" : ""
      } ${busy ? "opacity-70" : ""} ${highlighted ? "ring-2 ring-amber-300" : ""}`}
      style={highlighted ? { backgroundColor: "color-mix(in srgb, #f59e0b 7%, white)" } : undefined}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Link
            href={leadHref ? `${leadHref}${leadHref.includes("?") ? "&" : "?"}lead=${card.id}` : `/admin/clients/${card.id}`}
            scroll={leadHref ? false : undefined}
            draggable={false}
            className="block truncate text-sm font-extrabold text-[var(--s-text)] hover:text-[var(--brand)]">
            {card.flags.is_hot && (
              <span aria-label="Priority" title="Priority (hot lead)" className="mr-1 text-red-500">
                ★
              </span>
            )}
            {card.name}
          </Link>
        </div>
        {card.flags.temperature && <TemperatureChip value={card.flags.temperature} compact />}
      </div>

      {card.summary && <p className="mt-1.5 line-clamp-2 text-xs text-[var(--s-text-2)]">{card.summary}</p>}

      {(card.tags.length > 0 || card.flags.about_to_convert || column.key === "__other") && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {card.flags.about_to_convert && (
            <span className="badge px-2 py-0.5 text-[11px]" style={stageBadgeStyle("#10b981")}>
              ✓ About to convert
            </span>
          )}
          {column.key === "__other" && (
            <span className="badge bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800" title="This stage no longer exists on the lead's desk">
              {card.stageText}
            </span>
          )}
          <TagChips tags={card.tags} max={3} />
        </div>
      )}

      <div className="mt-2 space-y-0.5 text-[11px] text-[var(--s-muted)]">
        {card.dealText && (
          <p>
            Deal <span className="font-bold text-[var(--s-text)]">{card.dealText}</span>
          </p>
        )}
        {card.followUpText && (
          <p>
            Follow-up{" "}
            <span className={card.followUpOverdue ? "font-bold text-[var(--s-late)]" : "text-[var(--s-text-2)]"}>
              {card.followUpText}
              {card.followUpOverdue && " · overdue"}
            </span>
          </p>
        )}
        <p className="flex flex-wrap gap-x-1.5">
          <span className={card.agent ? "" : "font-semibold text-amber-700"}>{card.agent ?? "Unassigned"}</span>
          {showDesk && <span>· {card.deskText}</span>}
          {card.slaOverText && <span className="font-bold text-red-600">· {card.slaOverText}</span>}
        </p>
      </div>

      <div className="mt-2 flex items-center gap-1 border-t border-[var(--s-border)] pt-2">
        <LeadQuickMenu
          clientId={card.id}
          name={card.name}
          state={card.flags}
          tags={card.tags}
          library={library}
          canCreate={canCreateTag}
          showTags={false}
        />
        <span className="ml-auto flex items-center gap-0.5">
          <MoveButton dir="prev" to={prev} name={card.name} disabled={busy} onMove={onMove} />
          <Popover
            label={`Move ${card.name} to…`}
            width={220}
            align="end"
            disabled={busy || !targets.length}
            trigger={<span aria-hidden>⇄</span>}
            triggerClassName="grid size-7 place-items-center rounded-lg text-sm font-bold text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--s-text)] disabled:opacity-40"
          >
            {(close) => (
              <div>
                <PopoverHeading>Move to</PopoverHeading>
                {targets.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    disabled={t.key === column.key}
                    onClick={() => {
                      close();
                      onMove(t);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm font-semibold hover:bg-[var(--s-hover)] disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
                  >
                    <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: t.color }} />
                    {t.label}
                    {t.key === column.key && <span className="ml-auto text-[11px] font-normal text-[var(--s-muted)]">Now</span>}
                  </button>
                ))}
              </div>
            )}
          </Popover>
          <MoveButton dir="next" to={next} name={card.name} disabled={busy} onMove={onMove} />
        </span>
      </div>
    </li>
  );
}

function MoveButton({ dir, to, name, disabled, onMove }: { dir: "prev" | "next"; to?: BoardColumn; name: string; disabled: boolean; onMove: (to: BoardColumn) => void }) {
  return (
    <button
      type="button"
      disabled={disabled || !to}
      onClick={() => to && onMove(to)}
      aria-label={to ? `Move ${name} to ${to.label}` : dir === "prev" ? "Already at the first stage" : "Already at the last stage"}
      title={to ? `Move to ${to.label}` : undefined}
      className="grid size-7 place-items-center rounded-lg text-base font-bold text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--s-text)] disabled:opacity-30 disabled:hover:bg-transparent"
    >
      <span aria-hidden>{dir === "prev" ? "‹" : "›"}</span>
    </button>
  );
}
