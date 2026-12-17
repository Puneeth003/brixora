"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { addStage, deleteStage, reorderStages, updateStage } from "@/app/admin/stage-actions";
import { Dropdown } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import { stageBadgeStyle, type LeadStage } from "@/lib/lead-stages-shared";
import type { Desk } from "@/lib/desks";
import type { ActionState } from "@/lib/types";
import { ColorPicker, STAGE_COLORS } from "./ColorPicker";

export type StageCounts = Record<string, { n: number; over: number }>;

const KIND_NOTE = {
  open: null,
  won: "The final success stage. Moving a lead here opens the deal pop-up and records the deal in Deals as closed. Rename it to anything (Deal done, Closed, Booked…): it stays the success stage.",
  lost: "The final lost stage. Moving a lead here closes it and asks for a reason.",
} as const;

/** Words that mean "finished"; a new open stage named like this is probably meant to be the success stage. */
const DONE_WORDS = /\b(done|won|closed?|complete[d]?|booked|sold|rented|success|finali[sz]ed|registered)\b/i;

function Msg({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
      {state.ok ? state.message : state.error}
    </p>
  );
}

const limitText = (h: number) => (h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`);

/** Time limit: a number and hours / days (empty = no limit). Submits sla + sla_unit. */
function SlaInput({ hours, idPrefix }: { hours: number | null; idPrefix: string }) {
  const days = hours !== null && hours % 24 === 0;
  return (
    <div>
      <label htmlFor={`${idPrefix}-sla`} className="label">
        Time limit in stage
      </label>
      <div className="flex gap-2">
        <input
          id={`${idPrefix}-sla`}
          name="sla"
          inputMode="numeric"
          pattern="[0-9]*"
          defaultValue={hours === null ? "" : days ? hours / 24 : hours}
          placeholder="None"
          className="input w-24"
        />
        <Dropdown
          variant="field"
          name="sla_unit"
          label="Unit"
          defaultValue={days ? "days" : "hours"}
          options={[
            { value: "hours", label: "hours" },
            { value: "days", label: "days" },
          ]}
          className="w-28"
        />
      </div>
    </div>
  );
}

export function StagesEditor({ desk, deskName, stages, counts }: { desk: Desk; deskName: string; stages: LeadStage[]; counts: StageCounts }) {
  const router = useRouter();
  const [order, setOrder] = useState(() => stages.filter((s) => s.kind === "open").map((s) => s.id));
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<LeadStage | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [confirm, confirmDialog] = useConfirm();
  const [delState, setDelState] = useState<ActionState>(null);

  const byId = new Map(stages.map((s) => [s.id, s]));
  const open = order.map((id) => byId.get(id)).filter((s): s is LeadStage => Boolean(s));
  const closed = stages.filter((s) => s.kind !== "open");

  function move(id: number, dir: -1 | 1) {
    const i = order.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
    setReorderError(null);
    start(async () => {
      const res = await reorderStages(desk, next);
      if (!res?.ok) {
        setReorderError(res?.error ?? "Couldn't save the order.");
        setOrder(order);
      }
      router.refresh();
    });
  }

  async function askDelete(s: LeadStage) {
    setDelState(null);
    const n = counts[s.key]?.n ?? 0;
    if (n > 0) return setDeleting(s);
    const ok = await confirm({ title: `Delete “${s.label}”?`, message: `No leads are in this stage. It is removed from the ${deskName.toLowerCase()} pipeline.`, confirmLabel: "Delete stage", danger: true });
    if (!ok) return;
    const fd = new FormData();
    fd.set("id", String(s.id));
    fd.set("move_to", "new");
    start(async () => {
      setDelState(await deleteStage(null, fd));
      router.refresh();
    });
  }

  const row = (s: LeadStage, index?: number) => {
    const c = counts[s.key] ?? { n: 0, over: 0 };
    if (editing === s.id) return <EditStage key={s.id} stage={s} onDone={() => setEditing(null)} />;
    return (
      <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
        {index !== undefined ? (
          <span className="flex flex-col">
            <button
              type="button"
              disabled={pending || index === 0}
              onClick={() => move(s.id, -1)}
              aria-label={`Move ${s.label} up`}
              className="grid h-5 w-7 place-items-center rounded-md text-xs text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--s-text)] disabled:opacity-30 disabled:hover:bg-transparent"
            >
              ▲
            </button>
            <button
              type="button"
              disabled={pending || index === open.length - 1}
              onClick={() => move(s.id, 1)}
              aria-label={`Move ${s.label} down`}
              className="grid h-5 w-7 place-items-center rounded-md text-xs text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--s-text)] disabled:opacity-30 disabled:hover:bg-transparent"
            >
              ▼
            </button>
          </span>
        ) : (
          <span className="w-7" aria-hidden />
        )}
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex flex-wrap items-center gap-2">
            <span className="badge gap-1.5 text-sm" style={stageBadgeStyle(s.color)}>
              <span aria-hidden className="size-2 rounded-full bg-current" />
              {s.label}
            </span>
            {s.kind === "won" ? (
              <span className="badge bg-amber-100 text-amber-900">★ Final success stage</span>
            ) : s.kind === "lost" ? (
              <span className="badge bg-[var(--s-seg)] text-[var(--s-muted)]">Final lost stage</span>
            ) : (
              s.isSystem && <span className="badge bg-[var(--s-seg)] text-[var(--s-muted)]">Entry stage</span>
            )}
            {s.slaHours && s.kind === "open" && (
              <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]" title="Leads here longer than this show as over time">
                ⏱ {limitText(s.slaHours)}
              </span>
            )}
          </div>
          {KIND_NOTE[s.kind] && <p className="mt-1 text-xs text-[var(--s-muted)]">{KIND_NOTE[s.kind]}</p>}
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="font-semibold text-[var(--s-text-2)] tabular-nums">
            {c.n} lead{c.n === 1 ? "" : "s"}
          </span>
          {c.over > 0 && <span className="badge bg-red-50 text-red-700 tabular-nums">{c.over} over time</span>}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setEditing(s.id)} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--s-text-2)] hover:bg-[var(--s-hover)]">
            Edit
          </button>
          {!s.isSystem && (
            <button type="button" disabled={pending} onClick={() => askDelete(s)} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--s-late)] hover:bg-red-50">
              Delete
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-5">
      <section className="card p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-extrabold tracking-tight">{deskName} pipeline</h2>
          <p className="text-xs text-[var(--s-muted)]">Leads move through the open stages, then end in the success stage (deal done) or the lost stage.</p>
        </div>
        <p className="mt-4 text-[11px] font-extrabold tracking-[0.08em] text-[var(--s-muted)] uppercase">Open stages</p>
        <ul className={`divide-y divide-[var(--s-border)] ${pending ? "opacity-70" : ""}`}>{open.map((s, i) => row(s, i))}</ul>
        <p className="mt-4 text-[11px] font-extrabold tracking-[0.08em] text-[var(--s-muted)] uppercase">Final stages</p>
        <ul className="divide-y divide-[var(--s-border)]">{closed.map((s) => row(s))}</ul>
        {reorderError && <p className="mt-2 text-xs font-bold text-[var(--s-late)]">{reorderError}</p>}
        {delState && (
          <div className="mt-2">
            <Msg state={delState} />
          </div>
        )}
      </section>

      <AddStage desk={desk} successLabel={stages.find((x) => x.kind === "won")?.label ?? "Won"} />

      {deleting && (
        <DeleteStageDialog
          stage={deleting}
          count={counts[deleting.key]?.n ?? 0}
          targets={stages.filter((s) => s.id !== deleting.id && s.kind !== "won")}
          onClose={(res) => {
            setDeleting(null);
            if (res) setDelState(res);
          }}
        />
      )}
      {confirmDialog}
    </div>
  );
}

function EditStage({ stage, onDone }: { stage: LeadStage; onDone: () => void }) {
  const [color, setColor] = useState(stage.color);
  const idPrefix = useId();
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await updateStage(prev, fd);
    if (res?.ok) onDone();
    return res;
  }, null);
  return (
    <li className="py-3">
      <form action={action} className="space-y-3 rounded-2xl bg-[var(--s-bg)] p-4">
        <input type="hidden" name="id" value={stage.id} />
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <span className="label">Colour</span>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          <label className="block min-w-0 flex-1 basis-48">
            <span className="label">Name</span>
            <input name="label" defaultValue={stage.label} required maxLength={60} className="input" autoFocus />
          </label>
          {stage.kind === "open" && <SlaInput hours={stage.slaHours} idPrefix={idPrefix} />}
        </div>
        {stage.kind === "won" && (
          <p className="text-xs font-semibold text-amber-900">
            This is the final success stage. Whatever you call it, moving a lead here opens the deal pop-up and the deal goes to Deals.
          </p>
        )}
        <p className="text-xs text-[var(--s-muted)]">
          Key <code className="font-mono">{stage.key}</code> stays the same, so leads, reports and integrations keep working after a rename.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary px-4 py-2 text-sm" disabled={pending}>
            {pending ? "Saving…" : "Save stage"}
          </button>
          <button type="button" onClick={onDone} className="text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
            Cancel
          </button>
          <Msg state={state && !state.ok ? state : null} />
        </div>
      </form>
    </li>
  );
}

function AddStage({ desk, successLabel }: { desk: Desk; successLabel: string }) {
  const [color, setColor] = useState(STAGE_COLORS[2]);
  const [name, setName] = useState("");
  const [formKey, setFormKey] = useState(0);
  const idPrefix = useId();
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await addStage(prev, fd);
    if (res?.ok) {
      setFormKey((k) => k + 1);
      setName("");
    }
    return res;
  }, null);
  return (
    <section className="card p-6">
      <h2 className="text-lg font-extrabold tracking-tight">Add a stage</h2>
      <p className="mt-0.5 text-[13px] text-[var(--s-muted)]">New stages go after the last open stage. Use the arrows to move them.</p>
      <form key={formKey} action={action} className="mt-4 flex flex-wrap items-end gap-3">
        <input type="hidden" name="desk" value={desk} />
        <div>
          <span className="label">Colour</span>
          <ColorPicker value={color} onChange={setColor} />
        </div>
        <label className="block min-w-0 flex-1 basis-48">
          <span className="label">Name</span>
          <input name="label" required maxLength={60} className="input" placeholder="e.g. Documents pending" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <SlaInput hours={null} idPrefix={idPrefix} />
        <button className="btn-primary" disabled={pending}>
          {pending ? "Adding…" : "Add stage"}
        </button>
      </form>
      {DONE_WORDS.test(name) && (
        <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
          New stages are open (in-progress) stages. To change what the finished stage is called, edit “{successLabel}”, the final success stage: it opens the deal pop-up.
        </p>
      )}
      <div className="mt-2">
        <Msg state={state} />
      </div>
    </section>
  );
}

/** Delete a stage that has leads: choose where they go. */
function DeleteStageDialog({ stage, count, targets, onClose }: { stage: LeadStage; count: number; targets: LeadStage[]; onClose: (res: ActionState) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [moveTo, setMoveTo] = useState(targets.find((t) => t.key === "new")?.key ?? targets[0]?.key ?? "");
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await deleteStage(prev, fd);
    if (res?.ok) onClose(res);
    return res;
  }, null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      onClose={() => onClose(null)}
      onClick={(e) => e.target === e.currentTarget && !pending && onClose(null)}
      aria-labelledby="delete-stage-title"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] overflow-visible rounded-2xl bg-transparent p-0 backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <form action={action} className="rounded-2xl border border-[var(--s-border)] bg-white p-6 shadow-2xl animate-[dropdown-in_120ms_ease-out]">
        <input type="hidden" name="id" value={stage.id} />
        <h3 id="delete-stage-title" className="text-base font-extrabold tracking-tight">
          Delete “{stage.label}”?
        </h3>
        <p className="mt-1.5 text-sm text-[var(--s-muted)]">
          {count} lead{count === 1 ? " is" : "s are"} in this stage. Choose where {count === 1 ? "it goes" : "they go"}; each move is noted on the lead&apos;s timeline.
        </p>
        <div className="mt-4">
          <span className="label">Move leads to</span>
          <Dropdown
            variant="field"
            name="move_to"
            label="Move leads to"
            value={moveTo}
            onChange={setMoveTo}
            options={targets.map((t) => ({ value: t.key, label: t.label, hint: t.kind === "won" ? "Closes them as won" : t.kind === "lost" ? "Closes them as lost" : undefined }))}
          />
        </div>
        {state && !state.ok && <p className="mt-3 text-xs font-bold text-[var(--s-late)]">{state.error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" autoFocus disabled={pending} onClick={() => onClose(null)} className="btn-secondary px-4 py-2 text-sm">
            Cancel
          </button>
          <button disabled={pending || !moveTo} className="btn-danger px-4 py-2 text-sm">
            {pending ? "Moving leads…" : `Delete and move ${count}`}
          </button>
        </div>
      </form>
    </dialog>
  );
}
