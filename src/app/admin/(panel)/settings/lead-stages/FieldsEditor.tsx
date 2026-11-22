"use client";

import { useRouter } from "next/navigation";
import { useActionState, useId, useState, useTransition } from "react";
import { deleteField, reorderFields, saveField, setFieldActive } from "@/app/admin/stage-actions";
import { Dropdown } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import { DESKS, deskLabel, type Desk } from "@/lib/desks";
import { FIELD_OPTIONS_MAX, FIELD_TYPES, fieldTypeLabel } from "@/lib/lead-fields-shared";
import type { ActionState, CustomFieldType, LeadCustomField } from "@/lib/types";

export type FieldRowView = Pick<LeadCustomField, "id" | "desk" | "field_key" | "label" | "field_type" | "options_json" | "is_required" | "show_in_list" | "is_active"> & {
  /** Leads with a value. */
  used: number;
};

type Filter = "all" | "every" | Desk;

function Msg({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
      {state.ok ? state.message : state.error}
    </p>
  );
}

/** A tick that submits "1" (custom look, real checkbox underneath). */
function Tick({ name, defaultChecked, children, hint }: { name: string; defaultChecked: boolean; children: React.ReactNode; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm font-semibold text-[var(--s-text-2)]">
      <input type="checkbox" name={name} value="1" defaultChecked={defaultChecked} className="peer sr-only" />
      <span
        aria-hidden
        className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border-2 border-[var(--s-border-strong)] text-[11px] font-extrabold text-transparent transition peer-checked:border-[var(--brand)] peer-checked:bg-[var(--brand)] peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--brand)]"
      >
        ✓
      </span>
      <span>
        {children}
        {hint && <span className="block text-xs font-normal text-[var(--s-muted)]">{hint}</span>}
      </span>
    </label>
  );
}

const DESK_OPTIONS = [{ value: "", label: "Every desk" }, ...DESKS.map((d) => ({ value: d.value, label: d.label, hint: d.description }))];

function FieldForm({ field, defaultDesk, onDone }: { field?: FieldRowView; defaultDesk: Desk | null; onDone?: () => void }) {
  const idPrefix = useId();
  const [type, setType] = useState<CustomFieldType>(field?.field_type ?? "text");
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await saveField(prev, fd);
    if (res?.ok) {
      if (onDone) onDone();
      else {
        setFormKey((k) => k + 1);
        setType("text");
      }
    }
    return res;
  }, null);
  return (
    <form key={formKey} action={action} className="grid gap-4 sm:grid-cols-2">
      {field && <input type="hidden" name="id" value={field.id} />}
      {field && <input type="hidden" name="is_active" value={field.is_active ? "1" : "0"} />}
      <label className="block">
        <span className="label">Name</span>
        <input name="label" required maxLength={120} defaultValue={field?.label ?? ""} className="input" placeholder="e.g. Move-in date" autoFocus={Boolean(field)} />
      </label>
      <div>
        <label htmlFor={`${idPrefix}-desk`} className="label">
          Desk
        </label>
        <Dropdown id={`${idPrefix}-desk`} variant="field" name="desk" label="Desk" defaultValue={field ? (field.desk ?? "") : (defaultDesk ?? "")} options={DESK_OPTIONS} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-type`} className="label">
          Type
        </label>
        {field ? (
          <p className="input flex items-center bg-[var(--s-bg)] text-[var(--s-muted)]" title="The type can't change once leads may have values">
            {fieldTypeLabel(field.field_type)}
          </p>
        ) : (
          <Dropdown
            id={`${idPrefix}-type`}
            variant="field"
            name="field_type"
            label="Type"
            value={type}
            onChange={(v) => setType(v as CustomFieldType)}
            options={FIELD_TYPES.map((t) => ({ value: t.value, label: t.label, hint: t.hint }))}
          />
        )}
      </div>
      <div className="flex flex-col justify-end gap-2.5">
        <Tick name="is_required" defaultChecked={field?.is_required ?? false} hint={type === "checkbox" ? "Must be ticked to save the lead" : "Must be filled in to save the lead"}>
          Required
        </Tick>
        <Tick name="show_in_list" defaultChecked={field?.show_in_list ?? false} hint="Available as a column in the leads list">
          Show in leads list
        </Tick>
      </div>
      {type === "select" && (
        <label className="block sm:col-span-2">
          <span className="label">Options (one per line, up to {FIELD_OPTIONS_MAX})</span>
          <textarea name="options" rows={4} required defaultValue={field?.options_json?.join("\n") ?? ""} className="input" placeholder={"Self-funded\nHome loan\nLoan approved"} />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-primary px-5" disabled={pending}>
          {pending ? "Saving…" : field ? "Save field" : "Add field"}
        </button>
        {onDone && (
          <button type="button" onClick={onDone} className="text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
            Cancel
          </button>
        )}
        <Msg state={state} />
      </div>
    </form>
  );
}

export function FieldsEditor({ fields, initialFilter }: { fields: FieldRowView[]; initialFilter: Filter }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [order, setOrder] = useState(() => fields.map((f) => f.id));
  const [editing, setEditing] = useState<number | null>(null);
  const [msg, setMsg] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const [confirm, confirmDialog] = useConfirm();

  const byId = new Map(fields.map((f) => [f.id, f]));
  const ordered = order.map((id) => byId.get(id)).filter((f): f is FieldRowView => Boolean(f));
  const visible = ordered.filter((f) => (filter === "all" ? true : filter === "every" ? f.desk === null : f.desk === null || f.desk === filter));

  function run(fn: () => Promise<ActionState>) {
    setMsg(null);
    start(async () => {
      setMsg(await fn());
      router.refresh();
    });
  }

  function move(id: number, dir: -1 | 1) {
    // Moves past the neighbour shown in the current filter.
    const vi = visible.findIndex((f) => f.id === id);
    const other = visible[vi + dir];
    if (!other) return;
    const next = [...order];
    const a = next.indexOf(id);
    const b = next.indexOf(other.id);
    [next[a], next[b]] = [next[b], next[a]];
    const before = order;
    setOrder(next);
    run(async () => {
      const res = await reorderFields(next);
      if (!res?.ok) setOrder(before);
      return res?.ok ? null : res;
    });
  }

  async function remove(f: FieldRowView) {
    const ok = await confirm({
      title: `Delete “${f.label}”?`,
      message: f.used
        ? `${f.used} lead${f.used === 1 ? " has" : "s have"} a value in this field. Deleting removes those values for good. To keep them, hide the field instead.`
        : "No lead has a value in this field yet.",
      confirmLabel: "Delete field",
      danger: true,
    });
    if (ok) run(() => deleteField(f.id));
  }

  const filters: { key: Filter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "every", label: "Every desk" },
    ...DESKS.map((d) => ({ key: d.value as Filter, label: d.short })),
  ];

  return (
    <div className="space-y-5">
      <section className="card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight">Lead fields</h2>
            <p className="mt-0.5 text-[13px] text-[var(--s-muted)]">Extra details kept on each lead, shown on the lead page and in the lead form, and included in CSV exports.</p>
          </div>
          <div className="inline-flex gap-0.5 rounded-2xl bg-[var(--s-seg)] p-1" role="group" aria-label="Show fields for">
            {filters.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                aria-pressed={filter === f.key}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold whitespace-nowrap transition-colors ${
                  filter === f.key ? "bg-white text-[var(--s-text)] shadow-[0_1px_3px_rgba(10,16,12,0.1)]" : "text-[var(--s-muted)] hover:text-[var(--s-text)]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 ? (
          <p className="mt-5 rounded-2xl border border-dashed border-[var(--s-border-strong)] p-8 text-center text-sm font-semibold text-[var(--s-muted)]">
            {fields.length === 0 ? "No custom fields yet. Add one below, e.g. move-in date, family size or home loan needed." : "No fields for this desk."}
          </p>
        ) : (
          <ul className={`mt-4 divide-y divide-[var(--s-border)] ${pending ? "opacity-70" : ""}`}>
            {visible.map((f, i) =>
              editing === f.id ? (
                <li key={f.id} className="py-4">
                  <div className="rounded-2xl bg-[var(--s-bg)] p-4">
                    <FieldForm field={f} defaultDesk={null} onDone={() => setEditing(null)} />
                  </div>
                </li>
              ) : (
                <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <span className="flex flex-col">
                    <button
                      type="button"
                      disabled={pending || i === 0}
                      onClick={() => move(f.id, -1)}
                      aria-label={`Move ${f.label} up`}
                      className="grid h-5 w-7 place-items-center rounded-md text-xs text-[var(--s-muted)] hover:bg-[var(--s-hover)] disabled:opacity-30"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      disabled={pending || i === visible.length - 1}
                      onClick={() => move(f.id, 1)}
                      aria-label={`Move ${f.label} down`}
                      className="grid h-5 w-7 place-items-center rounded-md text-xs text-[var(--s-muted)] hover:bg-[var(--s-hover)] disabled:opacity-30"
                    >
                      ▼
                    </button>
                  </span>
                  <div className={`min-w-0 flex-1 basis-56 ${f.is_active ? "" : "opacity-60"}`}>
                    <p className="font-bold text-[var(--s-text)]">
                      {f.label}
                      {f.is_required && <span className="ml-1 text-[var(--s-late)]">*</span>}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--s-muted)]">
                      <span>{fieldTypeLabel(f.field_type)}</span>
                      {f.field_type === "select" && f.options_json && <span>· {f.options_json.length} options</span>}
                      <span>· {f.desk ? deskLabel(f.desk) : "Every desk"}</span>
                      {f.show_in_list && <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">In list</span>}
                      {!f.is_active && <span className="badge bg-amber-50 text-amber-800">Hidden</span>}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-[var(--s-text-2)] tabular-nums">
                    {f.used} lead{f.used === 1 ? "" : "s"}
                  </span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setEditing(f.id)} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--s-text-2)] hover:bg-[var(--s-hover)]">
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => run(() => setFieldActive(f.id, !f.is_active))}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--s-text-2)] hover:bg-[var(--s-hover)]"
                    >
                      {f.is_active ? "Hide" : "Show"}
                    </button>
                    <button type="button" disabled={pending} onClick={() => remove(f)} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--s-late)] hover:bg-red-50">
                      Delete
                    </button>
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
        {msg && (
          <div className="mt-2">
            <Msg state={msg} />
          </div>
        )}
      </section>

      <section className="card p-6">
        <h2 className="text-lg font-extrabold tracking-tight">Add a field</h2>
        <p className="mt-0.5 mb-4 text-[13px] text-[var(--s-muted)]">Pick a desk to keep a field to one pipeline, or Every desk for all leads.</p>
        <FieldForm defaultDesk={filter === "all" || filter === "every" ? null : filter} />
      </section>
      {confirmDialog}
    </div>
  );
}
