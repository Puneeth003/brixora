"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { addLeadSource, deleteLeadSource, moveLeadSource, renameLeadSource, setLeadSourceActive } from "@/app/admin/integration-actions";
import { useConfirm } from "@/components/ConfirmDialog";
import type { ActionState } from "@/lib/types";
import { Status, Switch } from "./bits";

export type SourceRow = { id: number; key: string; label: string; isActive: boolean; isSystem: boolean; leads: number };

function AddSourceForm() {
  // Controlled, so a refused name stays in the box; cleared after a successful add.
  const [value, setValue] = useState("");
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await addLeadSource(prev, fd);
    if (res?.ok) setValue("");
    return res;
  }, null);
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <label className="label" htmlFor="src-new">
            New source
          </label>
          <input
            id="src-new"
            name="label"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
            minLength={2}
            maxLength={80}
            className="input"
            placeholder="e.g. SquareYards, Newspaper ad, Hoarding at Kadri"
          />
        </div>
        <button disabled={pending} className="btn-primary shrink-0 px-4 py-2 text-sm">
          {pending ? "Adding…" : "Add source"}
        </button>
      </div>
      <Status state={state} />
    </form>
  );
}

function SourceItem({ s, first, last, onResult }: { s: SourceRow; first: boolean; last: boolean; onResult: (r: ActionState) => void }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(s.label);

  const run = (fn: () => Promise<ActionState>) =>
    start(async () => {
      const r = await fn();
      onResult(r);
      if (r?.ok) router.refresh();
    });

  function save() {
    if (label.trim() === s.label) return setEditing(false);
    start(async () => {
      const r = await renameLeadSource(s.id, label);
      onResult(r);
      if (r?.ok) {
        setEditing(false);
        router.refresh();
      }
    });
  }

  async function remove() {
    const ok = await confirm({
      title: `Delete “${s.label}”?`,
      message: "It disappears from the source list. Sources already on leads can't be deleted; turn those off instead.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (ok) run(() => deleteLeadSource(s.id));
  }

  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5 ${pending ? "opacity-60" : ""}`}>
      <div className="flex shrink-0 flex-col">
        <button type="button" aria-label={`Move ${s.label} up`} disabled={first || pending} onClick={() => run(() => moveLeadSource(s.id, "up"))} className="rounded p-0.5 text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--s-text)] disabled:opacity-30">
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m6 15 6-6 6 6" />
          </svg>
        </button>
        <button type="button" aria-label={`Move ${s.label} down`} disabled={last || pending} onClick={() => run(() => moveLeadSource(s.id, "down"))} className="rounded p-0.5 text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--s-text)] disabled:opacity-30">
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </div>

      <div className="min-w-0 flex-1 basis-48">
        {editing ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              autoFocus
              aria-label="Source name"
              value={label}
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") save();
                if (e.key === "Escape") {
                  setLabel(s.label);
                  setEditing(false);
                }
              }}
              className="input max-w-xs py-1.5"
            />
            <button type="button" onClick={save} disabled={pending} className="btn-primary px-3 py-1.5 text-xs">
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setLabel(s.label);
                setEditing(false);
              }}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              Cancel
            </button>
          </div>
        ) : (
          <>
            <p className={`text-sm font-bold ${s.isActive ? "text-[var(--s-text)]" : "text-[var(--s-muted)] line-through decoration-1"}`}>
              {s.label}
              {s.isSystem && <span className="ml-2 rounded-md bg-[var(--s-seg)] px-1.5 py-px align-middle text-[10px] font-bold tracking-wide text-[var(--s-muted)] uppercase no-underline">Built-in</span>}
            </p>
            <p className="text-xs text-[var(--s-muted)]">
              <code className="font-mono">{s.key}</code> · {s.leads ? `${s.leads.toLocaleString("en-IN")} lead${s.leads === 1 ? "" : "s"}` : "no leads yet"}
            </p>
          </>
        )}
      </div>

      {!editing && (
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => setEditing(true)} className="btn-ghost px-2.5 py-1.5 text-xs">
            Rename
          </button>
          {!s.isSystem && (
            <button type="button" onClick={remove} disabled={pending || s.leads > 0} title={s.leads > 0 ? "On leads already: turn it off instead" : undefined} className="btn-ghost px-2.5 py-1.5 text-xs text-[var(--s-late)] disabled:text-[var(--s-muted)]">
              Delete
            </button>
          )}
          <Switch on={s.isActive} label={`${s.label} shown in the source list`} disabled={pending || s.key === "other"} onToggle={() => run(() => setLeadSourceActive(s.id, !s.isActive))} />
        </div>
      )}
      {dialog}
    </li>
  );
}

export function LeadSourcesManager({ sources }: { sources: SourceRow[] }) {
  const [result, setResult] = useState<ActionState>(null);
  return (
    <div className="space-y-5">
      <section className="rounded-3xl bg-white p-5 shadow-[var(--s-shadow)] sm:p-6">
        <AddSourceForm />
      </section>

      <section className="overflow-hidden rounded-3xl bg-white shadow-[var(--s-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--s-border)] px-4 py-3 sm:px-5">
          <p className="text-sm font-bold text-[var(--s-text)]">
            Sources <span className="ml-1 rounded-md bg-[var(--s-seg)] px-1.5 py-px text-xs text-[var(--s-text-2)] tabular-nums">{sources.length}</span>
          </p>
          {result && <Status state={result} />}
        </div>
        {sources.length ? (
          <ul className="divide-y divide-[var(--s-border)]">
            {sources.map((s, i) => (
              <SourceItem key={s.id} s={s} first={i === 0} last={i === sources.length - 1} onResult={setResult} />
            ))}
          </ul>
        ) : (
          <p className="p-8 text-center text-sm font-semibold text-[var(--s-muted)]">No sources yet. Add the first one above.</p>
        )}
      </section>
      <p className="text-xs text-[var(--s-muted)]">
        The order here is the order in the client form. Turning a source off hides it for new leads; leads that already have it keep it. Built-in sources are set by Brixora itself (website
        enquiries, WhatsApp, partners, imports, ads) and can be renamed or hidden but not deleted.
      </p>
    </div>
  );
}
