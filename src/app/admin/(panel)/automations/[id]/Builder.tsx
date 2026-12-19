"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { saveAutomation } from "@/app/admin/automation-actions";
import { uploadBroadcastMedia } from "@/app/admin/broadcast-actions";
import { MediaUpload } from "@/components/admin/MediaUpload";
import { loadChatTemplates, type ChatTemplate } from "@/app/admin/chat-actions";
import {
  CONDITIONS,
  MESSAGE_STEPS,
  SEND_MODES,
  STEPS,
  STEP_GROUPS,
  DEAL_EVENTS,
  LISTING_EVENTS,
  LISTING_TYPES,
  TEMPERATURES,
  TRIGGERS,
  TRIGGER_GROUPS,
  VISIT_OUTCOMES,
  WA_KINDS,
  WEEKDAYS,
  isLeadTrigger,
  UNITS,
  VARIABLES,
  blankStep,
  cloneStep,
  describeSend,
  findStep,
  flatten,
  insertStep,
  isInside,
  list,
  moveStep,
  removeStep,
  sendMode,
  stepMeta,
  stepProblem,
  str,
  triggerMeta,
  triggerProblem,
  updateStep,
  type Slot,
  type Step,
  type StepConfig,
  type StepType,
  type Trigger,
  type TriggerType,
} from "@/lib/automation-types";

type Opt = { value: string; label: string; color?: string };
export type BuilderLookups = { stages: Opt[]; sources: Opt[]; tags: Opt[]; staff: Opt[]; broadcasts: Opt[] };

type Initial = { id: string | null; name: string; description: string; trigger: Trigger; steps: Step[]; oncePerLead: boolean; enabled: boolean };
type Flow = { trigger: Trigger; steps: Step[] };

const DESKS: Opt[] = [
  { value: "sale", label: "Sale (owners selling)" },
  { value: "rent", label: "Rent" },
  { value: "buy", label: "Buy (buyers)" },
];
const STATUSES: Opt[] = [
  { value: "open", label: "Open" },
  { value: "pending", label: "Pending" },
  { value: "resolved", label: "Resolved" },
];

const input = "w-full rounded-xl bg-[var(--s-seg)] px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]";
const labelCls = "mb-1.5 block text-xs font-bold text-[var(--s-text-2)]";

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const labelOf = (opts: Opt[], v: string) => opts.find((o) => o.value === v)?.label ?? v;

function describe(s: Step, L: BuilderLookups): string {
  const c = s.config;
  switch (s.type) {
    case "send_template":
      return str(c.name) ? `Template “${str(c.name)}”` : "Choose a template";
    case "send_text":
      return str(c.text) ? `“${cut(str(c.text), 70)}”` : "Write the message";
    case "chat_status":
      return `Chat becomes ${str(c.status) || "…"}`;
    case "wait":
      return `${str(c.amount) || "?"} ${str(c.unit)}`;
    case "wait_reply":
      return `Up to ${str(c.amount) || "?"} ${str(c.unit)}, or until they reply`;
    case "condition": {
      const def = CONDITIONS.find((d) => d.field === str(c.field));
      if (!def) return "Choose what to check";
      const op = def.ops.find((o) => o.value === str(c.op))?.label ?? "";
      if (!def.needsValue) return `${def.label}? ${op}`;
      const opts = str(c.field) === "stage" ? L.stages : str(c.field) === "source" ? L.sources : str(c.field) === "tag" ? L.tags : str(c.field) === "temperature" ? TEMPERATURES : DESKS;
      return `${def.label} ${op} ${str(c.value) ? labelOf(opts, str(c.value)) : "…"}`;
    }
    case "change_stage":
      return str(c.stage) ? `To ${labelOf(L.stages, str(c.stage))}` : "Choose the stage";
    case "assign":
      return str(c.to) === "auto" ? "Next person on the desk (round-robin)" : str(c.to) ? labelOf(L.staff, str(c.to)) : "Choose who";
    case "add_tag":
    case "remove_tag":
      return str(c.tag) ? labelOf(L.tags, str(c.tag)) : "Choose the tag";
    case "reminder": {
      const who = str(c.who) === "owner" || !str(c.who) ? "the owner" : labelOf(L.staff, str(c.who));
      const h = Number(str(c.inHours)) || 0;
      return `For ${who}${h ? ` in ${h} h` : " now"}: ${cut(str(c.message), 50)}`;
    }
    case "note":
      return str(c.text) ? cut(str(c.text), 70) : "Write the note";
    case "stop":
      return "Nothing after this runs";
    case "wait_hours":
      return "Until business hours (Live chat settings)";
    case "set_temperature":
      return str(c.temperature) ? labelOf(TEMPERATURES, str(c.temperature)) : "Choose";
    case "set_follow_up":
      return `In ${str(c.amount) || "?"} ${str(c.unit)}`;
    case "prepare_matches":
      return "Best listings, waiting in Matches to approve";
    case "send_email":
      return str(c.subject) ? `“${cut(str(c.subject), 60)}”` : "Write the email";
    case "email_staff": {
      const who = str(c.who) === "owner" || !str(c.who) ? "the owner" : labelOf(L.staff, str(c.who));
      return `To ${who}: ${cut(str(c.subject), 50)}`;
    }
    case "offer_listing":
      return "Prepare the listing for every lead it suits";
    case "webhook":
      return str(c.url) ? cut(str(c.url).replace(/^https:\/\//, ""), 50) : "Paste the address";
  }
}

function describeTrigger(t: Trigger, L: BuilderLookups) {
  const c = t.config;
  switch (t.type) {
    case "lead_created":
      return "Any new lead";
    case "stage_changed":
      return str(c.to) ? `${str(c.from) ? `From ${labelOf(L.stages, str(c.from))} ` : ""}to ${labelOf(L.stages, str(c.to))}` : "Choose the stage";
    case "whatsapp_received":
      return !str(c.match) || str(c.match) === "any" ? "Any message" : `Message ${str(c.match) === "exact" ? "is exactly" : "contains"} “${str(c.keyword)}”`;
    case "tag_added":
      return str(c.tag) ? labelOf(L.tags, str(c.tag)) : "Choose the tag";
    case "lead_assigned":
      return str(c.user) ? `To ${labelOf(L.staff, str(c.user))}` : "To anyone";
    case "visit_booked":
      return "Any new site visit";
    case "visit_updated":
      return list(c.statuses).length ? list(c.statuses).map((x) => labelOf(VISIT_OUTCOMES, x)).join(" / ") : "Choose which";
    case "lead_quiet":
      return `No contact for ${str(c.days) || "?"} days${str(c.stage) ? ` in ${labelOf(L.stages, str(c.stage))}` : ""}`;
    case "follow_up_due":
      return "When the lead's next follow-up time arrives";
    case "reminder_overdue":
      return `Not done ${str(c.hours) || "?"} h after it was due`;
    case "enquiry_received":
      return str(c.listingType) ? `On a listing ${labelOf(LISTING_TYPES, str(c.listingType)).toLowerCase()}` : "On any listing";
    case "schedule": {
      const days = list(c.days).map(Number).sort();
      const when = days.length === 7 ? "Every day" : days.length ? days.map((d) => WEEKDAYS[d]).join(", ") : "No days";
      return `${when} at ${str(c.time) || "?"}`;
    }
    case "wa_opted_out":
      return "STOP or opted out by the team";
    case "broadcast_replied":
      return str(c.broadcast) ? labelOf(L.broadcasts, str(c.broadcast)) : "Any broadcast";
    case "wa_failed":
      return "Any undelivered message";
    case "visit_upcoming":
      return `${str(c.hours) || "?"} h before the visit`;
    case "listing_event":
      return list(c.events).length ? list(c.events).map((x) => labelOf(LISTING_EVENTS, x)).join(" / ") : "Choose what happens";
    case "listing_expiring":
      return `${str(c.days) || "?"} days before it expires`;
    case "deal_event":
      return list(c.events).length ? list(c.events).map((x) => labelOf(DEAL_EVENTS, x)).join(" / ") : "Choose which";
  }
}

/** One line for the "Only for leads where…" filters on the trigger card. */
function describeFilters(t: Trigger, L: BuilderLookups) {
  const c = t.config;
  if (!isLeadTrigger(t.type)) return "";
  const parts: string[] = [];
  if (str(c.fDesk)) parts.push(labelOf(DESKS, str(c.fDesk)));
  if (list(c.fSources).length) parts.push(list(c.fSources).map((x) => labelOf(L.sources, x)).join("/"));
  if (list(c.fStages).length) parts.push(list(c.fStages).map((x) => labelOf(L.stages, x)).join("/"));
  if (str(c.fTemp)) parts.push(str(c.fTemp) === "none" ? "no temperature" : labelOf(TEMPERATURES, str(c.fTemp)));
  if (list(c.fTags).length) parts.push(`tag ${list(c.fTags).map((x) => labelOf(L.tags, x)).join("/")}`);
  if (str(c.fOwner)) parts.push(str(c.fOwner) === "none" ? "no owner" : `owner ${labelOf(L.staff, str(c.fOwner))}`);
  if (str(c.fOpen) === "1" && t.type !== "schedule") parts.push("open leads");
  return parts.length ? `Only: ${parts.join(" · ")}` : "";
}

// ---------------------------------------------------------------------------
// The builder
// ---------------------------------------------------------------------------

export function Builder({ initial, lookups }: { initial: Initial; lookups: BuilderLookups }) {
  const router = useRouter();
  const [id, setId] = useState(initial.id);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [oncePerLead, setOncePerLead] = useState(initial.oncePerLead);
  const [flow, setFlow] = useState<Flow>({ trigger: upgradeTrigger(initial.trigger), steps: initial.steps });
  const [history, setHistory] = useState<Flow[]>([]);
  const [dirty, setDirty] = useState(!initial.id);
  const [selected, setSelected] = useState<string | null>(initial.id ? null : "trigger");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pending, start] = useTransition();
  const drag = useRef<string | null>(null);
  const [dragging, setDragging] = useState(false);

  // The latest flow and undo stack, for handlers (state updates stay plain, no side effects).
  const flowRef = useRef(flow);
  const historyRef = useRef(history);
  const change = useCallback((next: (f: Flow) => Flow) => {
    const prev = flowRef.current;
    const updated = next(prev);
    flowRef.current = updated;
    historyRef.current = [...historyRef.current.slice(-49), prev];
    setFlow(updated);
    setHistory(historyRef.current);
    setDirty(true);
    setMsg(null);
  }, []);

  const undo = useCallback(() => {
    const h = historyRef.current;
    if (!h.length) return;
    flowRef.current = h[h.length - 1];
    historyRef.current = h.slice(0, -1);
    setFlow(flowRef.current);
    setHistory(historyRef.current);
    setDirty(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.closest("input, textarea, [contenteditable]") !== null);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  // Leaving with unsaved changes asks the browser's own "leave site?" (the only allowed one).
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = (on = enabled) =>
    start(async () => {
      setMsg(null);
      const r = await saveAutomation({ id, name, description, trigger: flow.trigger, steps: flow.steps, oncePerLead, enabled: on });
      if (!r.ok) {
        setMsg({ ok: false, text: r.error });
        return;
      }
      setEnabled(on);
      setDirty(false);
      setMsg({ ok: true, text: on ? (on !== enabled ? "Saved and switched on. It runs from now on." : "Saved. It's on.") : on !== enabled ? "Saved and switched off." : "Saved (off)." });
      if (!id) {
        setId(r.id);
        router.replace(`/admin/automations/${r.id}`);
      } else router.refresh();
    });

  const add = (slot: Slot, type: StepType) => {
    const step = blankStep(type);
    change((f) => ({ ...f, steps: insertStep(f.steps, slot, step) }));
    setSelected(step.id);
  };
  const drop = (slot: Slot) => {
    const payload = drag.current;
    drag.current = null;
    setDragging(false);
    if (!payload) return;
    if (payload.startsWith("new:")) add(slot, payload.slice(4) as StepType);
    else if (payload.startsWith("move:")) {
      const sid = payload.slice(5);
      change((f) => ({ ...f, steps: moveStep(f.steps, sid, slot) }));
    }
  };
  const canDrop = (slot: Slot) => {
    const p = drag.current;
    if (!p) return false;
    if (p.startsWith("move:") && slot.parent) return !isInside(flow.steps, p.slice(5), slot.parent);
    return true;
  };

  const selectedStep = selected && selected !== "trigger" ? findStep(flow.steps, selected) : null;
  const problems = flatten(flow.steps).filter((s) => stepProblem(s)).length + (triggerProblem(flow.trigger) ? 1 : 0);

  const ctx: CanvasCtx = {
    lookups,
    selected,
    select: setSelected,
    dragging,
    startDrag: (payload) => {
      drag.current = payload;
      setDragging(true);
    },
    endDrag: () => {
      drag.current = null;
      setDragging(false);
    },
    canDrop,
    drop,
    add,
    remove: (sid) => {
      change((f) => ({ ...f, steps: removeStep(f.steps, sid) }));
      if (selected === sid) setSelected(null);
    },
    duplicate: (sid) =>
      change((f) => {
        const s = findStep(f.steps, sid);
        if (!s) return f;
        const copy = cloneStep(s);
        // Right after the original, in the same list.
        const walk = (steps: Step[]): Step[] => steps.flatMap((x) => (x.id === sid ? [x, copy] : [{ ...x, ...(x.type === "condition" ? { yes: walk(x.yes ?? []), no: walk(x.no ?? []) } : {}) }]));
        return { ...f, steps: walk(f.steps) };
      }),
  };

  return (
    <div className="relative flex h-[calc(100dvh-5.5rem)] min-h-[600px] flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-[var(--s-border)]">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--s-border)] bg-white px-4 py-3">
        <Link href="/admin/automations" className="btn-ghost px-2 text-sm" aria-label="Back to automations">
          ←
        </Link>
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
          }}
          placeholder="Name this automation"
          maxLength={120}
          className="min-w-[14rem] flex-1 rounded-xl px-2 py-1.5 text-lg font-extrabold outline-none hover:bg-[var(--s-seg)] focus:bg-[var(--s-seg)]"
        />
        <button type="button" role="switch" aria-checked={oncePerLead} onClick={() => {
            setOncePerLead((v) => !v);
            setDirty(true);
          }} className="flex items-center gap-2 text-xs font-bold text-[var(--s-text-2)]" title="When on, a lead goes through this journey only once, even if the trigger happens again.">
          <Switch on={oncePerLead} small />
          Once per lead
        </button>
        <button type="button" onClick={undo} disabled={!history.length} className="btn-secondary px-3 text-xs disabled:opacity-40" title="Undo (Ctrl/⌘ Z)">
          ↶ Undo
        </button>
        {id && (
          <Link href={`/admin/automations/${id}/runs`} className="btn-secondary px-3 text-xs">
            History
          </Link>
        )}
        <button type="button" onClick={() => save()} disabled={pending} className="btn-secondary px-4 text-sm">
          {pending ? "Saving…" : dirty ? "Save" : "Saved"}
        </button>
        <button
          type="button"
          onClick={() => save(!enabled)}
          disabled={pending}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold ${enabled ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "bg-[var(--s-text)] text-white"}`}
        >
          <Switch on={enabled} small />
          {enabled ? "On" : "Switch on"}
        </button>
      </div>
      {msg && <p className={`px-4 py-2 text-sm font-semibold ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{msg.text}</p>}
      {!msg && problems > 0 && (
        <p className="bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-800">
          {problems} step{problems === 1 ? " needs" : "s need"} setting up (marked in amber). You can save a draft; switching on needs every step filled in.
        </p>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Palette */}
        <aside className="hidden w-60 shrink-0 overflow-y-auto border-r border-[var(--s-border)] bg-white p-3 md:block">
          <p className="mb-3 text-xs text-[var(--s-muted)]">Drag a step onto a ＋ in the journey, or click a ＋ to pick one.</p>
          {STEP_GROUPS.map((g) => (
            <div key={g} className="mb-4">
              <p className="mb-1.5 text-[11px] font-extrabold tracking-wide text-[var(--s-muted)] uppercase">{g}</p>
              <div className="space-y-1.5">
                {STEPS.filter((s) => s.group === g).map((s) => (
                  <div
                    key={s.type}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", `new:${s.type}`);
                      e.dataTransfer.effectAllowed = "copy";
                      ctx.startDrag(`new:${s.type}`);
                    }}
                    onDragEnd={ctx.endDrag}
                    title={s.hint}
                    className="flex cursor-grab items-center gap-2 rounded-xl bg-[var(--s-bg)] px-2.5 py-2 text-sm font-semibold ring-1 ring-[var(--s-border)] select-none hover:ring-[var(--brand)] active:cursor-grabbing"
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg text-sm" style={{ background: `color-mix(in srgb, ${s.color} 16%, white)` }}>
                      {s.icon}
                    </span>
                    <span className="min-w-0 leading-tight">{s.label}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </aside>

        {/* Canvas */}
        <Canvas zoom={zoom} setZoom={setZoom} onBackground={() => setSelected(null)}>
          <TriggerCard trigger={flow.trigger} ctx={ctx} />
          <Branch steps={flow.steps} parent={null} branch={null} ctx={ctx} />
          <div className="mt-1 rounded-full bg-[var(--s-seg)] px-4 py-1.5 text-xs font-bold text-[var(--s-muted)]">End</div>
        </Canvas>

        {/* Settings panel */}
        {selected && (
          <aside className="w-full max-w-[400px] shrink-0 overflow-y-auto border-l border-[var(--s-border)] bg-white p-5 max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:shadow-2xl">
            {selected === "trigger" ? (
              <TriggerPanel
                trigger={flow.trigger}
                lookups={lookups}
                description={description}
                setDescription={(v) => {
                  setDescription(v);
                  setDirty(true);
                }}
                onChange={(t) => change((f) => ({ ...f, trigger: t }))}
                onClose={() => setSelected(null)}
              />
            ) : selectedStep ? (
              <StepPanel
                key={selectedStep.id}
                step={selectedStep}
                lookups={lookups}
                onChange={(config) => change((f) => ({ ...f, steps: updateStep(f.steps, selectedStep.id, { config }) }))}
                onDelete={() => ctx.remove(selectedStep.id)}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </aside>
        )}
      </div>
    </div>
  );
}

/** Early "New lead" journeys kept source / desk on the trigger; they're the shared filters now. */
function upgradeTrigger(t: Trigger): Trigger {
  if (t.type !== "lead_created" || (!list(t.config.sources).length && !str(t.config.desk))) return t;
  const { sources, desk, ...rest } = t.config;
  return { ...t, config: { ...rest, fSources: list(t.config.fSources).length ? t.config.fSources : sources, fDesk: str(t.config.fDesk) || desk } };
}

function Switch({ on, small }: { on: boolean; small?: boolean }) {
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors ${small ? "h-5 w-9" : "h-6 w-11"} ${on ? "bg-emerald-500" : "bg-[var(--s-border-strong)]"}`}>
      <span className={`rounded-full bg-white shadow transition-transform ${small ? "size-4" : "size-5"} ${on ? (small ? "translate-x-4" : "translate-x-5") : ""}`} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Canvas: dotted board, zoom, drag the background to pan
// ---------------------------------------------------------------------------

function Canvas({ zoom, setZoom, onBackground, children }: { zoom: number; setZoom: (z: number) => void; onBackground: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  return (
    <div className="relative min-w-0 flex-1">
      <div
        ref={box}
        className="absolute inset-0 cursor-grab overflow-auto active:cursor-grabbing"
        style={{ backgroundColor: "var(--s-bg)", backgroundImage: "radial-gradient(var(--s-border-strong) 1px, transparent 1px)", backgroundSize: `${20 * zoom}px ${20 * zoom}px` }}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.board) return;
          pan.current = { x: e.clientX, y: e.clientY, left: box.current!.scrollLeft, top: box.current!.scrollTop };
        }}
        onMouseMove={(e) => {
          if (!pan.current || !box.current) return;
          box.current.scrollLeft = pan.current.left - (e.clientX - pan.current.x);
          box.current.scrollTop = pan.current.top - (e.clientY - pan.current.y);
        }}
        onMouseUp={(e) => {
          const p = pan.current;
          pan.current = null;
          if (p && Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) < 4) onBackground();
        }}
        onMouseLeave={() => {
          pan.current = null;
        }}
      >
        <div data-board="1" className="flex min-h-full min-w-max justify-center px-16 pt-10 pb-40" style={{ zoom }}>
          <div data-board="1" className="flex flex-col items-center">
            {children}
          </div>
        </div>
      </div>
      <div className="absolute right-4 bottom-4 flex items-center gap-1 rounded-2xl bg-white p-1 text-sm font-bold shadow-lg ring-1 ring-[var(--s-border)]">
        <button type="button" onClick={() => setZoom(Math.max(0.5, Math.round((zoom - 0.1) * 10) / 10))} className="grid size-8 place-items-center rounded-xl hover:bg-[var(--s-seg)]" aria-label="Zoom out">
          −
        </button>
        <button type="button" onClick={() => setZoom(1)} className="w-12 rounded-xl py-1.5 text-xs tabular-nums hover:bg-[var(--s-seg)]" aria-label="Reset zoom">
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" onClick={() => setZoom(Math.min(1.3, Math.round((zoom + 0.1) * 10) / 10))} className="grid size-8 place-items-center rounded-xl hover:bg-[var(--s-seg)]" aria-label="Zoom in">
          +
        </button>
      </div>
    </div>
  );
}

type CanvasCtx = {
  lookups: BuilderLookups;
  selected: string | null;
  select: (id: string) => void;
  dragging: boolean;
  startDrag: (payload: string) => void;
  endDrag: () => void;
  canDrop: (slot: Slot) => boolean;
  drop: (slot: Slot) => void;
  add: (slot: Slot, type: StepType) => void;
  remove: (id: string) => void;
  duplicate: (id: string) => void;
};

function TriggerCard({ trigger, ctx }: { trigger: Trigger; ctx: CanvasCtx }) {
  const t = triggerMeta(trigger.type);
  const problem = triggerProblem(trigger);
  const on = ctx.selected === "trigger";
  return (
    <button
      type="button"
      onClick={() => ctx.select("trigger")}
      className={`w-[320px] rounded-2xl bg-white p-4 text-left shadow-sm ring-2 transition ${on ? "ring-[var(--brand)]" : problem ? "ring-amber-300" : "ring-transparent hover:ring-[var(--s-border-strong)]"}`}
    >
      <p className="mb-2 text-[11px] font-extrabold tracking-wide text-[var(--brand)] uppercase">⚡ When this happens</p>
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--s-brand-soft)] text-lg">{t.icon}</span>
        <span className="min-w-0">
          <span className="block font-extrabold">{t.label}</span>
          <span className="block text-sm text-[var(--s-muted)]">{describeTrigger(trigger, ctx.lookups)}</span>
          {describeFilters(trigger, ctx.lookups) && <span className="mt-1 block text-xs font-semibold text-[var(--brand)]">{describeFilters(trigger, ctx.lookups)}</span>}
        </span>
      </div>
      {problem && <p className="mt-2 text-xs font-semibold text-amber-700">{problem}</p>}
    </button>
  );
}

function Branch({ steps, parent, branch, ctx }: { steps: Step[]; parent: string | null; branch: "yes" | "no" | null; ctx: CanvasCtx }) {
  return (
    <div className="flex flex-col items-center">
      <AddSlot slot={{ parent, branch, index: 0 }} ctx={ctx} />
      {steps.map((s, i) => (
        <div key={s.id} className="flex flex-col items-center">
          <StepCard step={s} ctx={ctx} />
          {s.type === "condition" && <Split step={s} ctx={ctx} />}
          {s.type !== "stop" && <AddSlot slot={{ parent, branch, index: i + 1 }} ctx={ctx} />}
        </div>
      ))}
    </div>
  );
}

function Split({ step, ctx }: { step: Step; ctx: CanvasCtx }) {
  return (
    <div className="flex flex-col items-center">
      <div className="h-4 w-0.5 bg-[var(--s-border-strong)]" />
      <div className="flex items-start">
        {(["yes", "no"] as const).map((b, i) => (
          <div key={b} className="relative flex flex-col items-center px-5">
            <span className={`absolute top-0 h-0.5 bg-[var(--s-border-strong)] ${i === 0 ? "right-0 left-1/2" : "right-1/2 left-0"}`} />
            <span className="h-4 w-0.5 bg-[var(--s-border-strong)]" />
            <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${b === "yes" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>{b === "yes" ? "Yes" : "No"}</span>
            <Branch steps={(b === "yes" ? step.yes : step.no) ?? []} parent={step.id} branch={b} ctx={ctx} />
            <span className="w-0.5 flex-1 bg-[var(--s-border-strong)]" />
            <span className={`absolute bottom-0 h-0.5 bg-[var(--s-border-strong)] ${i === 0 ? "right-0 left-1/2" : "right-1/2 left-0"}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

function StepCard({ step, ctx }: { step: Step; ctx: CanvasCtx }) {
  const m = stepMeta(step.type);
  const problem = stepProblem(step);
  const on = ctx.selected === step.id;
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.stopPropagation();
        e.dataTransfer.setData("text/plain", `move:${step.id}`);
        e.dataTransfer.effectAllowed = "move";
        ctx.startDrag(`move:${step.id}`);
      }}
      onDragEnd={ctx.endDrag}
      onClick={() => ctx.select(step.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") ctx.select(step.id);
        if ((e.key === "Delete" || e.key === "Backspace") && on) ctx.remove(step.id);
      }}
      role="button"
      tabIndex={0}
      className={`group relative w-[320px] cursor-pointer rounded-2xl bg-white p-3.5 shadow-sm ring-2 transition select-none ${on ? "ring-[var(--brand)]" : problem ? "ring-amber-300" : "ring-transparent hover:ring-[var(--s-border-strong)]"}`}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl text-lg" style={{ background: `color-mix(in srgb, ${m.color} 16%, white)` }}>
          {m.icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-bold tracking-wide uppercase" style={{ color: `color-mix(in srgb, ${m.color} 75%, black)` }}>
            {m.group}
          </span>
          <span className="block font-extrabold">{m.label}</span>
          <span className="block text-sm break-words text-[var(--s-muted)]">{describe(step, ctx.lookups)}</span>
          {MESSAGE_STEPS.includes(step.type) && sendMode(step.config) !== "now" && (
            <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${sendMode(step.config) === "review" ? "bg-amber-50 text-amber-800" : "bg-sky-50 text-sky-800"}`}>
              {sendMode(step.config) === "review" ? "⏸ Review first" : `🕘 Sends ${describeSend(step.config)}`}
            </span>
          )}
        </span>
      </div>
      {problem && <p className="mt-2 text-xs font-semibold text-amber-700">{problem}</p>}
      <div className="absolute top-2 right-2 hidden gap-1 group-hover:flex group-focus-within:flex">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            ctx.duplicate(step.id);
          }}
          className="grid size-7 place-items-center rounded-lg bg-[var(--s-seg)] text-xs hover:bg-[var(--s-border)]"
          aria-label="Duplicate step"
          title="Duplicate"
        >
          ⧉
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            ctx.remove(step.id);
          }}
          className="grid size-7 place-items-center rounded-lg bg-red-50 text-xs text-red-600 hover:bg-red-100"
          aria-label="Delete step"
          title={step.type === "condition" ? "Delete (with both branches)" : "Delete"}
        >
          ✕
        </button>
      </div>
    </div>
  );
}

/** The ＋ between steps: click for a menu, or drop a dragged step here. */
function AddSlot({ slot, ctx }: { slot: Slot; ctx: CanvasCtx }) {
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const droppable = ctx.dragging;
  return (
    <div ref={ref} className="relative flex flex-col items-center">
      <span className="h-3 w-0.5 bg-[var(--s-border-strong)]" />
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        onDragOver={(e) => {
          if (!ctx.canDrop(slot)) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          ctx.drop(slot);
        }}
        aria-label="Add a step here"
        className={`grid place-items-center rounded-full font-bold transition-all ${
          over ? "h-12 w-[320px] rounded-2xl border-2 border-dashed border-[var(--brand)] bg-[var(--s-brand-soft)] text-[var(--brand)]" : droppable ? "h-8 w-40 rounded-2xl border-2 border-dashed border-[var(--s-border-strong)] bg-white text-[var(--s-muted)]" : "size-7 bg-white text-[var(--s-muted)] shadow ring-1 ring-[var(--s-border)] hover:bg-[var(--brand)] hover:text-white"
        }`}
      >
        {over ? "Drop here" : droppable ? "＋ drop" : "+"}
      </button>
      <span className="h-3 w-0.5 bg-[var(--s-border-strong)]" />
      {open && (
        <div className="absolute top-12 z-40 w-[300px] rounded-2xl bg-white p-2 shadow-2xl ring-1 ring-[var(--s-border)]">
          {STEP_GROUPS.map((g) => (
            <div key={g} className="mb-1">
              <p className="px-2 pt-1.5 pb-1 text-[11px] font-extrabold tracking-wide text-[var(--s-muted)] uppercase">{g}</p>
              {STEPS.filter((s) => s.group === g).map((s) => (
                <button
                  key={s.type}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    ctx.add(slot, s.type);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-[var(--s-seg)]"
                >
                  <span className="grid size-7 shrink-0 place-items-center rounded-lg text-sm" style={{ background: `color-mix(in srgb, ${s.color} 16%, white)` }}>
                    {s.icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold">{s.label}</span>
                    <span className="block text-xs text-[var(--s-muted)]">{s.hint}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings panels
// ---------------------------------------------------------------------------

function PanelHead({ icon, color, title, hint, onClose }: { icon: string; color: string; title: string; hint: string; onClose: () => void }) {
  return (
    <div className="mb-5 flex items-start gap-3">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl text-xl" style={{ background: `color-mix(in srgb, ${color} 16%, white)` }}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-lg leading-tight font-extrabold">{title}</p>
        <p className="text-sm text-[var(--s-muted)]">{hint}</p>
      </div>
      <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-xl hover:bg-[var(--s-seg)]" aria-label="Close settings">
        ✕
      </button>
    </div>
  );
}

function TriggerPanel({ trigger, lookups, description, setDescription, onChange, onClose }: { trigger: Trigger; lookups: BuilderLookups; description: string; setDescription: (v: string) => void; onChange: (t: Trigger) => void; onClose: () => void }) {
  const c = trigger.config;
  const set = (patch: StepConfig) => onChange({ ...trigger, config: { ...c, ...patch } });
  const t = triggerMeta(trigger.type);
  return (
    <div className="space-y-4">
      <PanelHead icon={t.icon} color="#10b981" title="Trigger" hint="What starts this journey." onClose={onClose} />
      <TriggerPicker current={trigger.type} onPick={(type) => onChange({ type, config: type === "schedule" ? { days: ["1", "2", "3", "4", "5", "6"], time: "10:00", fOpen: "1" } : {} })} />
      <p className="text-[11px] font-extrabold tracking-wide text-[var(--s-muted)] uppercase">Options</p>

      {trigger.type === "lead_created" && <p className="text-xs text-[var(--s-muted)]">Pick sources, desk and more under “Only for leads where…” below.</p>}
      {trigger.type === "stage_changed" && (
        <>
          <Dropdown label="Moved to" variant="field" value={str(c.to)} onChange={(v) => set({ to: v })} options={lookups.stages} placeholder="Choose a stage" searchable />
          <Dropdown label="Moved from (optional)" variant="field" value={str(c.from)} onChange={(v) => set({ from: v })} options={[{ value: "", label: "Any stage" }, ...lookups.stages]} searchable />
        </>
      )}
      {trigger.type === "whatsapp_received" && (
        <>
          <Dropdown
            label="Which messages"
            variant="field"
            value={str(c.match) || "any"}
            onChange={(v) => set({ match: v })}
            options={[
              { value: "any", label: "Any message" },
              { value: "contains", label: "Contains a word" },
              { value: "exact", label: "Is exactly" },
            ]}
          />
          {str(c.match) && str(c.match) !== "any" && (
            <label className="block">
              <span className={labelCls}>Word or phrase (not case sensitive)</span>
              <input value={str(c.keyword)} onChange={(e) => set({ keyword: e.target.value })} maxLength={60} className={input} placeholder="e.g. price, brochure, visit" />
            </label>
          )}
          <Dropdown label="Kind of message" variant="field" value={str(c.kind) || "any"} onChange={(v) => set({ kind: v })} options={WA_KINDS} />
          <button type="button" role="switch" aria-checked={str(c.first) === "1"} onClick={() => set({ first: str(c.first) === "1" ? "" : "1" })} className="flex items-center gap-2 text-sm font-bold">
            <Switch on={str(c.first) === "1"} small />
            Only their first message ever
          </button>
          <p className="text-xs text-[var(--s-muted)]">STOP / START replies never trigger it. Turn on “Once per lead” above unless every message should start it again.</p>
        </>
      )}
      {trigger.type === "tag_added" && <Dropdown label="Tag" variant="field" value={str(c.tag)} onChange={(v) => set({ tag: v })} options={lookups.tags} placeholder="Choose a tag" searchable />}
      {trigger.type === "lead_assigned" && (
        <Dropdown label="Assigned to" variant="field" value={str(c.user)} onChange={(v) => set({ user: v })} options={[{ value: "", label: "Anyone" }, ...lookups.staff]} searchable />
      )}
      {trigger.type === "visit_booked" && <p className="text-xs text-[var(--s-muted)]">Starts when a site visit is requested on the website or scheduled by the team.</p>}
      {trigger.type === "visit_updated" && (
        <div>
          <span className={labelCls}>When a visit is marked</span>
          <Chips options={VISIT_OUTCOMES} value={list(c.statuses)} onChange={(v) => set({ statuses: v })} />
        </div>
      )}
      {trigger.type === "lead_quiet" && (
        <>
          <div>
            <span className={labelCls}>Days without contact (calls, WhatsApp, emails, visits logged)</span>
            <input type="number" min={1} max={90} value={str(c.days)} onChange={(e) => set({ days: e.target.value })} className={input} placeholder="7" />
          </div>
          <Dropdown label="Only in stage (optional)" variant="field" value={str(c.stage)} onChange={(v) => set({ stage: v })} options={[{ value: "", label: "Any open stage" }, ...lookups.stages]} searchable />
          <p className="text-xs text-[var(--s-muted)]">Checked every minute. Leads already quiet when you switch it on aren&apos;t included, only ones that go quiet after.</p>
        </>
      )}
      {trigger.type === "follow_up_due" && <p className="text-xs text-[var(--s-muted)]">Uses the lead&apos;s next follow-up date (set on the lead, or by the “Set follow-up date” step).</p>}
      {trigger.type === "reminder_overdue" && (
        <NumberField label="Hours overdue" value={str(c.hours)} onChange={(v) => set({ hours: v })} min={1} max={720} placeholder="2" hint="E.g. 2 = still not ticked off 2 hours after it was due. Good for escalating to a manager." />
      )}
      {trigger.type === "enquiry_received" && (
        <Dropdown label="Listing" variant="field" value={str(c.listingType)} onChange={(v) => set({ listingType: v })} options={[{ value: "", label: "Any listing" }, ...LISTING_TYPES]} />
      )}
      {trigger.type === "schedule" && (
        <>
          <div>
            <span className={labelCls}>Days</span>
            <Chips options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))} value={list(c.days)} onChange={(v) => set({ days: v })} />
          </div>
          <Dropdown label="Time (India)" variant="field" value={str(c.time)} onChange={(v) => set({ time: v })} options={TIMES} searchable />
          <p className="text-xs text-[var(--s-muted)]">Runs once on each ticked day for every lead the filters below allow (up to 500 a day). Use filters, or it runs for every open lead.</p>
        </>
      )}
      {trigger.type === "broadcast_replied" && (
        <Dropdown label="Broadcast" variant="field" value={str(c.broadcast)} onChange={(v) => set({ broadcast: v })} options={[{ value: "", label: "Any broadcast" }, ...lookups.broadcasts]} searchable />
      )}
      {trigger.type === "wa_opted_out" && <p className="text-xs text-[var(--s-muted)]">WhatsApp can&apos;t be sent to them any more; use this to tag the lead, tell the owner or mark it cold.</p>}
      {trigger.type === "wa_failed" && <p className="text-xs text-[var(--s-muted)]">E.g. not on WhatsApp, or outside the 24-hour window. Good for calling instead.</p>}
      {trigger.type === "visit_upcoming" && (
        <NumberField label="Hours before the visit" value={str(c.hours)} onChange={(v) => set({ hours: v })} min={1} max={168} placeholder="24" hint="E.g. 24 for a day-before reminder, 2 for directions on the day. Requested and confirmed visits." />
      )}
      {(trigger.type === "listing_event" || trigger.type === "listing_expiring") && (
        <>
          {trigger.type === "listing_event" && (
            <div>
              <span className={labelCls}>When a listing is</span>
              <Chips options={LISTING_EVENTS} value={list(c.events)} onChange={(v) => set({ events: v })} />
            </div>
          )}
          {trigger.type === "listing_expiring" && <NumberField label="Days before it expires" value={str(c.days)} onChange={(v) => set({ days: v })} min={1} max={60} placeholder="7" />}
          <Dropdown label="Listing type" variant="field" value={str(c.listingType)} onChange={(v) => set({ listingType: v })} options={[{ value: "", label: "Sale and rent" }, ...LISTING_TYPES]} />
          <label className="block">
            <span className={labelCls}>Area contains (optional)</span>
            <input value={str(c.locality)} onChange={(e) => set({ locality: e.target.value })} maxLength={60} className={input} placeholder="e.g. Kadri" />
          </label>
          <p className="text-xs text-[var(--s-muted)]">The journey runs for the listing&apos;s owner: WhatsApp and email go to them, and {"{property}"}, {"{property_ref}"}, {"{property_link}"} and {"{price}"} fill in. Lead steps work if the owner is also a lead.</p>
        </>
      )}
      {trigger.type === "deal_event" && (
        <>
          <div>
            <span className={labelCls}>When a deal is</span>
            <Chips options={DEAL_EVENTS} value={list(c.events)} onChange={(v) => set({ events: v })} />
          </div>
          <Dropdown label="Deal type" variant="field" value={str(c.dealType)} onChange={(v) => set({ dealType: v })} options={[{ value: "", label: "Sale and rent" }, ...LISTING_TYPES]} />
        </>
      )}

      {isLeadTrigger(trigger.type) && <LeadFilters c={c} set={set} lookups={lookups} schedule={trigger.type === "schedule"} />}

      <label className="block border-t border-[var(--s-border)] pt-4">
        <span className={labelCls}>Notes for the team (optional)</span>
        <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} className={input} placeholder="What this automation is for" />
      </label>
    </div>
  );
}

const TIMES = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2);
  const m = i % 2 ? "30" : "00";
  return { value: `${String(h).padStart(2, "0")}:${m}`, label: `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}` };
});

function NumberField({ label, value, onChange, min, max, placeholder, hint }: { label: string; value: string; onChange: (v: string) => void; min: number; max: number; placeholder?: string; hint?: string }) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <input type="number" min={min} max={max} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} className={input} placeholder={placeholder} />
      {hint && <span className="mt-1 block text-xs text-[var(--s-muted)]">{hint}</span>}
    </label>
  );
}

/** The trigger list, grouped (Leads, WhatsApp, Site visits, Listings & owners, Deals, Schedule). Folds to the chosen one. */
function TriggerPicker({ current, onPick }: { current: TriggerType; onPick: (t: TriggerType) => void }) {
  const [open, setOpen] = useState(false);
  const cur = triggerMeta(current);
  if (!open)
    return (
      <div className="flex items-start gap-3 rounded-2xl bg-[var(--s-brand-soft)] p-3 ring-2 ring-[var(--brand)]">
        <span className="text-lg">{cur.icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-bold text-[var(--brand)]">{cur.group}</span>
          <span className="block text-sm font-extrabold">{cur.label}</span>
          <span className="block text-xs text-[var(--s-muted)]">{cur.hint}</span>
        </span>
        <button type="button" onClick={() => setOpen(true)} className="btn-secondary shrink-0 px-3 text-xs">
          Change
        </button>
      </div>
    );
  return (
    <div className="space-y-3">
      {TRIGGER_GROUPS.map((g) => (
        <div key={g}>
          <p className="mb-1.5 text-[11px] font-extrabold tracking-wide text-[var(--s-muted)] uppercase">{g}</p>
          <div className="grid gap-1.5">
            {TRIGGERS.filter((x) => x.group === g).map((x) => (
              <button
                key={x.type}
                type="button"
                onClick={() => {
                  if (x.type !== current) onPick(x.type);
                  setOpen(false);
                }}
                className={`flex items-start gap-3 rounded-2xl p-2.5 text-left ring-2 ${x.type === current ? "bg-[var(--s-brand-soft)] ring-[var(--brand)]" : "ring-[var(--s-border)] hover:ring-[var(--s-border-strong)]"}`}
              >
                <span className="text-lg">{x.icon}</span>
                <span>
                  <span className="block text-sm font-extrabold">{x.label}</span>
                  <span className="block text-xs text-[var(--s-muted)]">{x.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** "Only for leads where…": desk, source, stage, temperature, tags, owner, open only. */
function LeadFilters({ c, set, lookups, schedule }: { c: StepConfig; set: (p: StepConfig) => void; lookups: BuilderLookups; schedule: boolean }) {
  const openOnly = schedule ? str(c.fOpen) !== "0" : str(c.fOpen) === "1";
  return (
    <div className="space-y-3 rounded-2xl bg-[var(--s-bg)] p-4 ring-1 ring-[var(--s-border)]">
      <div>
        <p className="text-sm font-extrabold">Only for leads where…</p>
        <p className="text-xs text-[var(--s-muted)]">Leave empty for every lead. All the filters you set must match.</p>
      </div>
      <Dropdown label="Desk" variant="field" value={str(c.fDesk)} onChange={(v) => set({ fDesk: v })} options={[{ value: "", label: "Any desk" }, ...DESKS]} />
      <div>
        <span className={labelCls}>Source is any of</span>
        <Chips options={lookups.sources} value={list(c.fSources)} onChange={(v) => set({ fSources: v })} />
      </div>
      <div>
        <span className={labelCls}>Stage is any of</span>
        <Chips options={lookups.stages} value={list(c.fStages)} onChange={(v) => set({ fStages: v })} />
      </div>
      <Dropdown label="Temperature" variant="field" value={str(c.fTemp)} onChange={(v) => set({ fTemp: v })} options={[{ value: "", label: "Any" }, ...TEMPERATURES, { value: "none", label: "Not set" }]} />
      {lookups.tags.length > 0 && (
        <div>
          <span className={labelCls}>Has any of these tags</span>
          <Chips options={lookups.tags} value={list(c.fTags)} onChange={(v) => set({ fTags: v })} />
        </div>
      )}
      <Dropdown label="Owner" variant="field" value={str(c.fOwner)} onChange={(v) => set({ fOwner: v })} options={[{ value: "", label: "Anyone (or nobody)" }, { value: "none", label: "No owner yet" }, ...lookups.staff]} searchable />
      <button type="button" role="switch" aria-checked={openOnly} onClick={() => set({ fOpen: openOnly ? "0" : "1" })} className="flex items-center gap-2 text-sm font-bold">
        <Switch on={openOnly} small />
        Open leads only (not won or lost)
      </button>
    </div>
  );
}

function Chips({ options, value, onChange }: { options: Opt[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
            className={`rounded-xl px-2.5 py-1.5 text-xs font-bold ${on ? "bg-[var(--s-text)] text-white" : "bg-[var(--s-seg)] text-[var(--s-text-2)]"}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** A text box with "insert a variable" chips under it. */
function VarText({ label, value, onChange, rows = 3, max = 1000, placeholder }: { label: string; value: string; onChange: (v: string) => void; rows?: number; max?: number; placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const insert = (token: string) => {
    const el = ref.current;
    const at = el?.selectionStart ?? value.length;
    const next = `${value.slice(0, at)}${token}${value.slice(el?.selectionEnd ?? at)}`.slice(0, max);
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <textarea ref={ref} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} maxLength={max} className={input} placeholder={placeholder} />
      <span className="mt-1.5 flex flex-wrap gap-1">
        {VARIABLES.map((v) => (
          <button key={v.token} type="button" onClick={() => insert(v.token)} className="rounded-lg bg-[var(--s-brand-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--brand)] hover:brightness-95" title={`Insert ${v.label}`}>
            {v.label}
          </button>
        ))}
      </span>
    </label>
  );
}

function Duration({ c, set, label }: { c: StepConfig; set: (p: StepConfig) => void; label: string }) {
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="grid grid-cols-[1fr_1.4fr] gap-2">
        <input type="number" min={1} max={999} inputMode="numeric" value={str(c.amount)} onChange={(e) => set({ amount: e.target.value })} className={input} aria-label="How many" />
        <Dropdown label="Unit" variant="field" value={str(c.unit) || "days"} onChange={(v) => set({ unit: v })} options={UNITS} />
      </div>
    </div>
  );
}

function StepPanel({ step, lookups, onChange, onDelete, onClose }: { step: Step; lookups: BuilderLookups; onChange: (c: StepConfig) => void; onDelete: () => void; onClose: () => void }) {
  const m = stepMeta(step.type);
  const c = step.config;
  const set = (patch: StepConfig) => onChange({ ...c, ...patch });
  const problem = stepProblem(step);

  let body: React.ReactNode = null;
  switch (step.type) {
    case "send_template":
      body = <TemplateFields c={c} set={set} onReplace={(n) => onChange({ ...n, send: c.send, sendAt: c.sendAt })} />;
      break;
    case "send_text":
      body = (
        <>
          <VarText label="Message" value={str(c.text)} onChange={(v) => set({ text: v })} rows={5} max={1000} placeholder="Hi {first_name}, …" />
          <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">WhatsApp allows free text only within 24 hours of the customer&apos;s last message. Outside that it isn&apos;t sent (the history shows why): use a template, or put this after “Wait for reply” / an “If 24-hour window is open” check.</p>
        </>
      );
      break;
    case "chat_status":
      body = <Dropdown label="Set the Live chat status to" variant="field" value={str(c.status)} onChange={(v) => set({ status: v })} options={STATUSES} />;
      break;
    case "wait":
      body = <Duration c={c} set={set} label="Wait for" />;
      break;
    case "wait_reply":
      body = (
        <>
          <Duration c={c} set={set} label="Wait at most" />
          <p className="text-xs text-[var(--s-muted)]">The journey carries on as soon as they reply on WhatsApp, or when the time is up. Follow it with an If / else on “Customer replied” to do different things.</p>
        </>
      );
      break;
    case "condition": {
      const def = CONDITIONS.find((d) => d.field === str(c.field)) ?? CONDITIONS[0];
      const values = def.field === "stage" ? lookups.stages : def.field === "source" ? lookups.sources : def.field === "tag" ? lookups.tags : def.field === "temperature" ? TEMPERATURES : DESKS;
      body = (
        <>
          <Dropdown label="Check" variant="field" value={def.field} onChange={(v) => onChange({ field: v, op: CONDITIONS.find((d) => d.field === v)?.ops[0].value ?? "", value: "" })} options={CONDITIONS.map((d) => ({ value: d.field, label: d.label }))} />
          <Dropdown label="Is" variant="field" value={str(c.op)} onChange={(v) => set({ op: v })} options={def.ops} />
          {def.needsValue && <Dropdown label="Value" variant="field" value={str(c.value)} onChange={(v) => set({ value: v })} options={values} placeholder="Choose" searchable />}
          <p className="text-xs text-[var(--s-muted)]">Matching leads follow the green Yes branch, the rest the red No branch. Both then carry on with the steps below the split.</p>
        </>
      );
      break;
    }
    case "change_stage":
      body = (
        <>
          <Dropdown label="Move the lead to" variant="field" value={str(c.stage)} onChange={(v) => set({ stage: v })} options={lookups.stages} placeholder="Choose a stage" searchable />
          <p className="text-xs text-[var(--s-muted)]">Skipped (with a note in the history) if the lead&apos;s desk doesn&apos;t have this stage.</p>
        </>
      );
      break;
    case "assign":
      body = <Dropdown label="Give the lead to" variant="field" value={str(c.to)} onChange={(v) => set({ to: v })} options={[{ value: "auto", label: "Next person on the desk (round-robin, only if it has no owner)" }, ...lookups.staff]} searchable />;
      break;
    case "add_tag":
    case "remove_tag":
      body = <Dropdown label="Tag" variant="field" value={str(c.tag)} onChange={(v) => set({ tag: v })} options={lookups.tags} placeholder="Choose a tag" searchable />;
      break;
    case "reminder":
      body = (
        <>
          <Dropdown label="Remind" variant="field" value={str(c.who) || "owner"} onChange={(v) => set({ who: v })} options={[{ value: "owner", label: "The lead's owner" }, ...lookups.staff]} searchable />
          <div>
            <span className={labelCls}>Due in (hours, 0 = now)</span>
            <input type="number" min={0} max={2160} value={str(c.inHours)} onChange={(e) => set({ inHours: e.target.value })} className={input} />
          </div>
          <VarText label="Reminder" value={str(c.message)} onChange={(v) => set({ message: v })} rows={2} max={400} />
        </>
      );
      break;
    case "note":
      body = <VarText label="Note on the lead's timeline" value={str(c.text)} onChange={(v) => set({ text: v })} rows={3} max={1000} />;
      break;
    case "stop":
      body = <p className="text-sm text-[var(--s-muted)]">The journey ends here for the lead. Useful inside an If / else branch.</p>;
      break;
    case "wait_hours":
      body = <p className="text-sm text-[var(--s-muted)]">If you&apos;re closed right now, the journey pauses until the next opening time set in WhatsApp auto-replies (business hours). If you&apos;re open, it goes straight on.</p>;
      break;
    case "set_temperature":
      body = <Dropdown label="Mark the lead" variant="field" value={str(c.temperature)} onChange={(v) => set({ temperature: v })} options={TEMPERATURES} />;
      break;
    case "set_follow_up":
      body = <Duration c={c} set={set} label="Next follow-up in" />;
      break;
    case "prepare_matches":
      body = (
        <p className="text-sm text-[var(--s-muted)]">
          Picks the best-fitting live listings for the lead&apos;s requirement and puts them in Matches to approve. Nothing is sent until someone approves (or automatic sending is on in New-lead messages). Skipped for owners and closed leads.
        </p>
      );
      break;
    case "send_email":
      body = (
        <>
          <VarText label="Subject" value={str(c.subject)} onChange={(v) => set({ subject: v })} rows={1} max={200} />
          <VarText label="Email" value={str(c.text)} onChange={(v) => set({ text: v })} rows={6} max={2000} placeholder="Hi {first_name}, …" />
          <p className="text-xs text-[var(--s-muted)]">Leads without an email address are skipped.</p>
        </>
      );
      break;
    case "email_staff":
      body = (
        <>
          <Dropdown label="Send to" variant="field" value={str(c.who) || "owner"} onChange={(v) => set({ who: v })} options={[{ value: "owner", label: "The lead's owner" }, ...lookups.staff]} searchable />
          <VarText label="Subject" value={str(c.subject)} onChange={(v) => set({ subject: v })} rows={1} max={200} />
          <VarText label="Message" value={str(c.text)} onChange={(v) => set({ text: v })} rows={4} max={2000} />
          <p className="text-xs text-[var(--s-muted)]">A link to the lead is added at the end.</p>
        </>
      );
      break;
    case "offer_listing":
      body = <p className="text-sm text-[var(--s-muted)]">For listing journeys (e.g. “Approved (live)”): finds every open lead the listing suits and puts it in Matches to approve for them. Skipped in journeys that aren&apos;t about a listing.</p>;
      break;
    case "webhook":
      body = (
        <>
          <label className="block">
            <span className={labelCls}>Send to (https address)</span>
            <input value={str(c.url)} onChange={(e) => set({ url: e.target.value.trim() })} className={input} placeholder="https://hooks.zapier.com/…" />
          </label>
          <p className="text-xs text-[var(--s-muted)]">
            Sends the lead&apos;s name, phone, email, stage, source, desk, temperature, owner, areas, budget and enquired property as JSON (POST). Use a Zapier or Make “Catch hook”, a Google Apps Script, or your own server.
          </p>
        </>
      );
      break;
  }

  return (
    <div className="space-y-4">
      <PanelHead icon={m.icon} color={m.color} title={m.label} hint={m.hint} onClose={onClose} />
      {body}
      {MESSAGE_STEPS.includes(step.type) && <WhenToSend c={c} set={set} />}
      {problem && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">{problem}</p>}
      <div className="border-t border-[var(--s-border)] pt-4">
        <button type="button" onClick={onDelete} className="btn-ghost px-3 text-sm text-red-600">
          Delete this step{step.type === "condition" ? " (and both branches)" : ""}
        </button>
      </div>
    </div>
  );
}

/** 6:00 am to 10:00 pm, every half hour (India time). */
const SEND_TIMES = Array.from({ length: 33 }, (_, i) => {
  const h = 6 + Math.floor(i / 2);
  const half = i % 2 === 1;
  return { value: `${String(h).padStart(2, "0")}:${half ? "30" : "00"}`, label: `At ${h % 12 || 12}:${half ? "30" : "00"} ${h < 12 ? "am" : "pm"}` };
});

/** Message steps: send now, wait for review (Messages to approve), or at a time. */
function WhenToSend({ c, set }: { c: StepConfig; set: (p: StepConfig) => void }) {
  const mode = sendMode(c);
  return (
    <div className="space-y-3 rounded-2xl bg-[var(--s-seg)] p-3">
      <p className={labelCls}>When to send</p>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-white p-1">
        {SEND_MODES.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={mode === o.value}
            onClick={() => set(o.value === "schedule" ? { send: o.value, sendAt: str(c.sendAt) || "10:00" } : { send: o.value })}
            className={`rounded-lg px-2 py-1.5 text-xs font-bold transition ${mode === o.value ? "bg-[var(--brand)] text-white" : "text-[var(--s-muted)] hover:bg-[var(--s-seg)]"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-[var(--s-muted)]">{SEND_MODES.find((o) => o.value === mode)?.hint}</p>
      {mode === "schedule" && (
        <Dropdown
          label="Send"
          variant="field"
          value={str(c.sendAt) || "10:00"}
          onChange={(v) => set({ sendAt: v })}
          options={[{ value: "business", label: "When you're open (business hours)" }, ...SEND_TIMES]}
          searchable
        />
      )}
      {mode === "review" && (
        <p className="text-xs text-[var(--s-muted)]">
          Shows up in{" "}
          <Link href="/admin/automations/approvals" className="font-semibold text-[var(--brand)]">
            Automations → Messages to approve
          </Link>
          . Skipping it lets the journey go on without sending.
        </p>
      )}
    </div>
  );
}

let templateCache: Promise<{ ok: true; templates: ChatTemplate[] } | { ok: false; error: string }> | null = null;

function TemplateFields({ c, set, onReplace }: { c: StepConfig; set: (p: StepConfig) => void; onReplace: (c: StepConfig) => void }) {
  const [templates, setTemplates] = useState<ChatTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    templateCache ??= loadChatTemplates();
    let live = true;
    templateCache.then((r) => {
      if (!live) return;
      if (r.ok) setTemplates(r.templates);
      else {
        setError(r.error);
        templateCache = null;
      }
    });
    return () => {
      live = false;
    };
  }, []);

  const key = str(c.name) ? `${str(c.name)}|${str(c.lang)}` : "";
  const t = templates?.find((x) => `${x.name}|${x.lang}` === key) ?? null;
  const vars = (text: string | null) => Math.max(0, ...[...(text ?? "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])));
  const bodyCount = t ? vars(t.body) : list(c.body).length;
  const headerCount = t && t.headerFormat === "TEXT" ? vars(t.header) : 0;
  const media = t && ["IMAGE", "VIDEO", "DOCUMENT"].includes(t.headerFormat ?? "") ? (t.headerFormat ?? "").toLowerCase() : "";

  const choose = (k: string) => {
    const next = templates?.find((x) => `${x.name}|${x.lang}` === k);
    if (!next) return;
    const n = vars(next.body);
    const h = next.headerFormat === "TEXT" ? vars(next.header) : 0;
    onReplace({
      name: next.name,
      lang: next.lang,
      bodyText: next.body,
      body: Array.from({ length: n }, (_, i) => (i === 0 ? "{first_name}" : "")),
      header: Array.from({ length: h }, () => ""),
      mediaType: ["IMAGE", "VIDEO", "DOCUMENT"].includes(next.headerFormat ?? "") ? (next.headerFormat ?? "").toLowerCase() : "",
      mediaLink: "",
    });
  };
  const setAt = (field: "body" | "header", i: number, v: string) => {
    const arr = [...list(c[field])];
    arr[i] = v;
    set({ [field]: arr });
  };
  const preview = (t?.body ?? str(c.bodyText)).replace(/\{\{(\d+)\}\}/g, (m, n: string) => list(c.body)[Number(n) - 1] || m);

  return (
    <>
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}
      {!templates && !error && <p className="text-sm text-[var(--s-muted)]">Loading approved templates from Meta…</p>}
      {templates && (
        <Dropdown
          label="Approved template"
          variant="field"
          value={key}
          onChange={choose}
          options={templates.map((x) => ({ value: `${x.name}|${x.lang}`, label: x.name, hint: `${x.category.toLowerCase()} · ${x.lang}` }))}
          placeholder="Choose a template"
          searchable
        />
      )}
      {templates && key && !t && <p className="text-xs font-semibold text-amber-700">“{str(c.name)}” isn&apos;t approved any more (or was deleted in Meta). Choose another.</p>}
      {Array.from({ length: headerCount }, (_, i) => (
        <VarText key={`h${i}`} label={`Header {{${i + 1}}}`} value={list(c.header)[i] ?? ""} onChange={(v) => setAt("header", i, v)} rows={1} max={60} />
      ))}
      {media && (
        <div className="space-y-2">
          <MediaUpload kind={media.toUpperCase() as "IMAGE" | "VIDEO" | "DOCUMENT"} upload={uploadBroadcastMedia} onUploaded={(url) => set({ mediaLink: url, mediaType: media })} />
          <label className="block">
            <span className={labelCls}>Or paste a {media} link (https)</span>
            <input value={str(c.mediaLink)} onChange={(e) => set({ mediaLink: e.target.value, mediaType: media })} className={input} placeholder="https://…" />
          </label>
        </div>
      )}
      {Array.from({ length: bodyCount }, (_, i) => (
        <VarText key={`b${i}`} label={`Variable {{${i + 1}}}`} value={list(c.body)[i] ?? ""} onChange={(v) => setAt("body", i, v)} rows={1} max={300} />
      ))}
      {(t || str(c.bodyText)) && (
        <div>
          <span className={labelCls}>Preview</span>
          <div className="rounded-2xl rounded-tl-sm bg-[#dcf8c6] p-3 text-sm whitespace-pre-wrap text-[#111]">{preview}</div>
        </div>
      )}
      <p className="text-xs text-[var(--s-muted)]">Templates can be sent any time, even after 24 hours. Opted-out numbers are skipped.</p>
    </>
  );
}
