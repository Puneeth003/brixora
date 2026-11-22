"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { deleteClientsForever, emptyTrash, restoreClients } from "@/app/admin/trash-actions";
import { formatDateTime } from "@/lib/format";
import type { ActionState } from "@/lib/types";

export type TrashRow = {
  id: string;
  name: string;
  phone: string;
  desk: string;
  stage: string;
  agent: string | null;
  deletedBy: string | null;
  deletedAt: string | null;
};

/** Trash list with ticks: restore or delete for good, one or many; empty the whole Trash. */
export function TrashTable({ rows, total }: { rows: TrashRow[]; total: number }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionState>(null);

  const allOn = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const someOn = rows.some((r) => selected.has(r.id));
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function run(action: () => Promise<ActionState>) {
    start(async () => {
      const res = await action();
      setResult(res);
      if (res?.ok) {
        setSelected(new Set());
        router.refresh();
      }
    });
  }

  async function restore(ids: string[]) {
    run(() => restoreClients(ids));
  }

  async function forever(ids: string[], label: string) {
    const ok = await confirm({
      title: `Delete ${label} for good?`,
      message: "This can't be undone. The lead, its tags, reminders and files are removed. Timeline counts (calls, wins) stay in reports without the details.",
      confirmLabel: "Delete for good",
      danger: true,
    });
    if (ok) run(() => deleteClientsForever(ids));
  }

  async function empty() {
    const ok = await confirm({
      title: `Empty Trash (${total} lead${total === 1 ? "" : "s"})?`,
      message: "Every lead in Trash is deleted for good. This can't be undone.",
      confirmLabel: "Empty Trash",
      danger: true,
    });
    if (ok) run(() => emptyTrash());
  }

  const ids = [...selected];

  return (
    <>
      <div className="mb-3 flex min-h-10 flex-wrap items-center gap-2">
        {someOn ? (
          <>
            <span className="text-sm font-extrabold">{ids.length} selected</span>
            <button type="button" disabled={pending} onClick={() => restore(ids)} className="btn-primary px-4 py-1.5 text-sm">
              Restore
            </button>
            <button type="button" disabled={pending} onClick={() => forever(ids, ids.length === 1 ? "this lead" : `${ids.length} leads`)} className="btn-danger px-4 py-1.5 text-sm">
              Delete for good
            </button>
            <button type="button" onClick={() => setSelected(new Set())} className="text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
              Clear
            </button>
          </>
        ) : (
          <span className="text-sm text-[var(--s-muted)]">
            {total} lead{total === 1 ? "" : "s"} in Trash
          </span>
        )}
        <button type="button" disabled={pending} onClick={empty} className="ml-auto text-sm font-bold text-[var(--s-late)] hover:underline disabled:opacity-50">
          Empty Trash
        </button>
      </div>
      {result && (
        <p role="status" className={`mb-3 rounded-2xl px-4 py-2.5 text-sm font-semibold ${result.ok ? "bg-[var(--s-brand-soft)] text-[var(--brand)]" : "bg-red-50 text-red-700"}`}>
          {result.ok ? result.message : result.error}
        </p>
      )}
      <div className={`overflow-x-auto rounded-3xl bg-white shadow-[var(--s-shadow)] ${pending ? "opacity-70" : ""}`}>
        <table className="w-full text-left text-sm [&_td]:px-5 [&_td]:py-3.5 [&_th]:px-5 [&_th]:py-3.5 [&_th]:text-[13px] [&_th]:font-bold [&_th]:whitespace-nowrap [&_th]:text-[var(--s-muted)]">
          <thead className="border-b border-[var(--s-border)]">
            <tr>
              <th>
                <span className="flex items-center gap-3">
                  <Tick on={allOn ? true : someOn ? "mixed" : false} label={allOn ? "Clear selection" : "Select all shown"} onClick={() => setSelected(allOn ? new Set() : new Set(rows.map((r) => r.id)))} />
                  Lead
                </span>
              </th>
              <th>Was</th>
              <th>Moved to Trash</th>
              <th className="text-right">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="[&_tr]:border-b [&_tr]:border-[var(--s-border)] [&_tr:last-child]:border-0">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-[var(--s-hover)]">
                <td>
                  <div className="flex items-center gap-3">
                    <Tick on={selected.has(r.id)} label={`Select ${r.name}`} onClick={() => toggle(r.id)} />
                    <div className="min-w-0">
                      <span className="block font-bold text-[var(--s-text)]">{r.name}</span>
                      <span className="block text-xs text-[var(--s-muted)]">{r.phone}</span>
                    </div>
                  </div>
                </td>
                <td className="text-[var(--s-text-2)]">
                  {r.stage} · {r.desk}
                  <span className="block text-xs text-[var(--s-muted)]">{r.agent ?? "Unassigned"}</span>
                </td>
                <td className="whitespace-nowrap text-[var(--s-text-2)]">
                  {formatDateTime(r.deletedAt)}
                  {r.deletedBy && <span className="block text-xs text-[var(--s-muted)]">by {r.deletedBy}</span>}
                </td>
                <td className="text-right whitespace-nowrap">
                  <button type="button" disabled={pending} onClick={() => restore([r.id])} className="text-sm font-bold text-[var(--brand)] hover:underline disabled:opacity-50">
                    Restore
                  </button>
                  <button type="button" disabled={pending} onClick={() => forever([r.id], r.name)} className="ml-4 text-sm font-bold text-[var(--s-late)] hover:underline disabled:opacity-50">
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialog}
    </>
  );
}

function Tick({ on, label, onClick }: { on: boolean | "mixed"; label: string; onClick: () => void }) {
  const lit = on !== false;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={`grid size-5 shrink-0 place-items-center rounded-md border-2 text-[11px] leading-none font-extrabold transition-colors ${
        lit ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--s-border-strong)] bg-white text-transparent hover:border-[var(--brand)]"
      }`}
    >
      {on === "mixed" ? "–" : "✓"}
    </button>
  );
}
