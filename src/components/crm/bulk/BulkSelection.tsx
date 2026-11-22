"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import { bulkAssign, bulkStage, bulkTag, bulkTagOptions, bulkTemperature, bulkTrash } from "@/app/admin/bulk-actions";
import type { ActionState } from "@/lib/types";

// Bulk actions on the Clients list (feature: bulk actions / CSV / trash).
//   * <BulkSelection> wraps the list: holds the ticked ids and, while any are ticked,
//     shows the bulk bar (stage, temperature, tags; admins also assign and Trash).
//   * <RowSelect id> is the tick box in each row; <SelectAll ids> in the header.
// The server actions re-check scope and role for every lead; this is only the UI.

export type BulkStageOption = { value: string; label: string; color: string };
export type BulkAgentOption = { value: string; label: string };

type Ctx = {
  selected: Set<string>;
  toggle: (id: string) => void;
  setMany: (ids: string[], on: boolean) => void;
};

const SelectionContext = createContext<Ctx | null>(null);

export function BulkSelection({
  children,
  stages,
  agents,
  isAdmin,
}: {
  children: React.ReactNode;
  stages: BulkStageOption[];
  agents: BulkAgentOption[];
  isAdmin: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const toggle = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const setMany = useCallback((ids: string[], on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);
  const value = useMemo(() => ({ selected, toggle, setMany }), [selected, toggle, setMany]);

  return (
    <SelectionContext.Provider value={value}>
      {/* Luca's dark bulk bar sits above the list while any lead is ticked. */}
      <BulkBar stages={stages} agents={agents} isAdmin={isAdmin} clear={() => setSelected(new Set())} />
      {children}
    </SelectionContext.Provider>
  );
}

function useSelection() {
  return useContext(SelectionContext);
}

/** Whether the lead is ticked (for row highlighting); false outside a BulkSelection. */
export function useSelectionState(id: string) {
  return useContext(SelectionContext)?.selected.has(id) ?? false;
}

/** A styled tick box (never a bare browser checkbox), Luca's table checkbox look. */
function TickBox({ state, label, onClick }: { state: boolean | "mixed"; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "mixed" ? "mixed" : state}
      aria-label={label}
      onClick={onClick}
      className="crm-chk focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {state === "mixed" ? <line x1="6" y1="12" x2="18" y2="12" /> : <polyline points="20 6 9 17 4 12" />}
      </svg>
    </button>
  );
}

export function RowSelect({ id, label }: { id: string; label: string }) {
  const ctx = useSelection();
  if (!ctx) return null;
  return <TickBox state={ctx.selected.has(id)} label={`Select ${label}`} onClick={() => ctx.toggle(id)} />;
}

export function SelectAll({ ids }: { ids: string[] }) {
  const ctx = useSelection();
  if (!ctx || !ids.length) return null;
  const count = ids.filter((id) => ctx.selected.has(id)).length;
  const state = count === 0 ? false : count === ids.length ? true : "mixed";
  return <TickBox state={state} label={state === true ? "Clear selection" : "Select every lead shown"} onClick={() => ctx.setMany(ids, state !== true)} />;
}

// ---------------------------------------------------------------------------
// The bar
// ---------------------------------------------------------------------------

type Panel = "stage" | "temperature" | "tag" | "assign" | null;

const TEMPERATURE_OPTIONS = [
  { value: "hot", label: "Hot" },
  { value: "warm", label: "Warm" },
  { value: "cold", label: "Cold" },
  { value: "", label: "No temperature" },
];

function BulkBar({ stages, agents, isAdmin, clear }: { stages: BulkStageOption[]; agents: BulkAgentOption[]; isAdmin: boolean; clear: () => void }) {
  const ctx = useSelection();
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [panel, setPanel] = useState<Panel>(null);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionState>(null);
  const [stage, setStage] = useState("");
  const [lostReason, setLostReason] = useState("");
  const [temperature, setTemperature] = useState("hot");
  const [agent, setAgent] = useState("");
  const [tags, setTags] = useState<{ value: string; label: string; color: string }[] | null>(null);
  const [tag, setTag] = useState("");
  const [tagMode, setTagMode] = useState<"add" | "remove">("add");
  const ref = useRef<HTMLDivElement>(null);
  const count = ctx?.selected.size ?? 0;

  // Close the open panel on Escape or a click outside the bar.
  useEffect(() => {
    if (!panel) return;
    const close = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      // Dropdown menus render inside the bar; dialogs are separate.
      if (!ref.current?.contains(t) && !t.closest("[role=listbox]")) setPanel(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPanel(null);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [panel]);

  // Results fade after a while.
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), result.ok ? 6000 : 10000);
    return () => clearTimeout(t);
  }, [result]);

  function openTags() {
    setPanel(panel === "tag" ? null : "tag");
    if (tags === null) {
      start(async () => {
        const list = await bulkTagOptions();
        setTags(list);
        setTag((t) => t || list[0]?.value || "");
      });
    }
  }

  function run(action: () => Promise<ActionState>) {
    start(async () => {
      const res = await action();
      setResult(res);
      if (res?.ok) {
        setPanel(null);
        clear();
        router.refresh();
      }
    });
  }

  const ids = () => [...(ctx?.selected ?? [])];

  async function onTrash() {
    const ok = await confirm({
      title: `Move ${count === 1 ? "this lead" : `${count} leads`} to Trash?`,
      message: "They leave every list and stop getting follow-ups. You can restore them from Trash within 30 days, after that they are deleted for good.",
      confirmLabel: "Move to Trash",
      danger: true,
    });
    if (ok) run(() => bulkTrash({ ids: ids() }));
  }

  if (!ctx || (count === 0 && !result)) return <>{dialog}</>;

  const tab = (key: Exclude<Panel, null>, label: string, icon: React.ReactNode, onClick?: () => void) => (
    <button
      type="button"
      onClick={onClick ?? (() => setPanel(panel === key ? null : key))}
      aria-expanded={panel === key}
      disabled={!count}
      className="crm-bulk-btn"
    >
      {icon}
      {label}
    </button>
  );

  const chosenStage = stages.find((s) => s.value === stage);

  return (
    <>
      <div ref={ref} role="region" aria-label="Bulk actions" className="crm-bulk">
        {count > 0 && (
          <>
            <span className="crm-bulk-count">
              <b className="tabular-nums">{count}</b> selected
            </span>
            <div className="crm-bulk-actions">
              {tab("stage", "Stage", <BulkIcon d="M3 12h4l3-8 4 16 3-8h4" />)}
              {tab("temperature", "Temperature", <BulkIcon d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" />)}
              {tab("tag", "Tags", <BulkIcon d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />, openTags)}
              {isAdmin && agents.length > 0 && tab("assign", "Assign", <BulkIcon d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" />)}
              {isAdmin && (
                <button type="button" onClick={onTrash} disabled={pending} className="crm-bulk-btn danger">
                  <BulkIcon d="M3 6h18M19 6l-1 14H6L5 6" />
                  Move to Trash
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPanel(null);
                  clear();
                }}
                className="crm-bulk-clear"
              >
                Clear
              </button>
            </div>
          </>
        )}
        {panel && count > 0 && (
          <div className="crm-bulk-panel">
            {panel === "stage" && (
              <div className="flex flex-wrap items-end gap-2.5">
                <div className="min-w-48 flex-1">
                  <Dropdown
                    label="Move to stage"
                    variant="floating"
                    value={stage}
                    onChange={setStage}
                    placeholder="Choose a stage"
                    options={stages.map((s) => ({ value: s.value, label: s.label }))}
                  />
                </div>
                {stage === "lost" && (
                  <input
                    value={lostReason}
                    onChange={(e) => setLostReason(e.target.value)}
                    maxLength={200}
                    placeholder="Why were they lost?"
                    aria-label="Reason for losing these leads"
                    className="input min-w-48 flex-1"
                  />
                )}
                <button
                  type="button"
                  disabled={pending || !stage || (stage === "lost" && !lostReason.trim())}
                  onClick={() => run(() => bulkStage({ ids: ids(), stage, lostReason }))}
                  className="btn-primary px-4"
                >
                  {chosenStage ? `Move to ${chosenStage.label}` : "Move"}
                </button>
                <p className="w-full text-xs text-[var(--s-muted)]">Stages belong to a desk. Leads whose desk has no such stage are skipped.</p>
              </div>
            )}
            {panel === "temperature" && (
              <div className="flex flex-wrap items-end gap-2.5">
                <div className="min-w-48 flex-1">
                  <Dropdown label="Temperature" value={temperature} onChange={setTemperature} options={TEMPERATURE_OPTIONS} />
                </div>
                <button type="button" disabled={pending} onClick={() => run(() => bulkTemperature({ ids: ids(), temperature }))} className="btn-primary px-4">
                  Apply
                </button>
              </div>
            )}
            {panel === "tag" &&
              (tags === null ? (
                <p className="text-sm text-[var(--s-muted)]">Loading tags…</p>
              ) : tags.length === 0 ? (
                <p className="text-sm text-[var(--s-text-2)]">
                  No tags yet.{" "}
                  {isAdmin ? (
                    <Link href="/admin/settings/lead-tags" className="font-bold text-[var(--brand)] hover:underline">
                      Add tags in Settings
                    </Link>
                  ) : (
                    "Ask an admin to add some in Settings."
                  )}
                </p>
              ) : (
                <div className="flex flex-wrap items-end gap-2.5">
                  <div className="inline-flex rounded-xl bg-[var(--s-seg)] p-1" role="group" aria-label="Add or remove">
                    {(["add", "remove"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={tagMode === m}
                        onClick={() => setTagMode(m)}
                        className={`rounded-lg px-3 py-1.5 text-sm font-bold ${tagMode === m ? "bg-white text-[var(--s-text)] shadow-sm" : "text-[var(--s-muted)]"}`}
                      >
                        {m === "add" ? "Add tag" : "Remove tag"}
                      </button>
                    ))}
                  </div>
                  <div className="min-w-48 flex-1">
                    <Dropdown label="Tag" value={tag} onChange={setTag} searchable searchPlaceholder="Search tags…" options={tags.map((t) => ({ value: t.value, label: t.label }))} />
                  </div>
                  <button type="button" disabled={pending || !tag} onClick={() => run(() => bulkTag({ ids: ids(), tagId: tag, mode: tagMode }))} className="btn-primary px-4">
                    {tagMode === "add" ? "Add" : "Remove"}
                  </button>
                </div>
              ))}
            {panel === "assign" && (
              <div className="flex flex-wrap items-end gap-2.5">
                <div className="min-w-56 flex-1">
                  <Dropdown
                    label="Assign to"
                    value={agent}
                    onChange={setAgent}
                    placeholder="Choose an agent"
                    searchable
                    searchPlaceholder="Search agents…"
                    options={agents}
                  />
                </div>
                <button type="button" disabled={pending || !agent} onClick={() => run(() => bulkAssign({ ids: ids(), agentId: agent }))} className="btn-primary px-4">
                  Assign
                </button>
              </div>
            )}
          </div>
        )}

        {result && (
          <p role="status" className={`crm-bulk-result ${result.ok ? "ok" : "err"}`}>
            {pending ? "Working…" : result.ok ? result.message : result.error}
            {count === 0 && (
              <button type="button" onClick={() => setResult(null)} className="crm-bulk-clear ml-3">
                Dismiss
              </button>
            )}
          </p>
        )}
        {pending && !result && <p className="crm-bulk-result">Working…</p>}
      </div>
      {dialog}
    </>
  );
}

function BulkIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
