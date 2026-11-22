"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createLeadTag, deleteLeadTag, moveLeadTag, setLeadTagActive, updateLeadTag } from "@/app/admin/lead-flag-actions";
import { useConfirm } from "@/components/ConfirmDialog";
import { DEFAULT_TAG_COLOR, isHexColor, TAG_COLORS, TAG_LABEL_MAX, tagStyle, type TagOption } from "@/lib/lead-tags-shared";

type Row = TagOption & { used: number };
type Flash = { tone: "ok" | "error"; text: string } | null;

/** The tag library editor (Settings → Lead tags). */
export function TagLibrary({ tags }: { tags: Row[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [flash, setFlash] = useState<Flash>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [confirm, dialog] = useConfirm();

  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, after?: () => void) =>
    start(async () => {
      try {
        const res = await fn();
        setFlash(res.ok ? (res.message ? { tone: "ok", text: res.message } : null) : { tone: "error", text: res.error ?? "Couldn't save." });
        if (res.ok) after?.();
      } catch {
        setFlash({ tone: "error", text: "Couldn't save. Check your connection and try again." });
      }
      router.refresh();
    });

  const active = tags.filter((t) => t.isActive);
  const off = tags.filter((t) => !t.isActive);

  return (
    <div className="space-y-5">
      {dialog}
      <NewTag onCreate={(label, color, done) => run(() => createLeadTag({ label, color }), done)} pending={pending} />

      {flash && (
        <p role={flash.tone === "error" ? "alert" : "status"} className={`rounded-2xl px-4 py-2.5 text-sm font-semibold ${flash.tone === "error" ? "bg-red-50 text-red-800" : "bg-[var(--s-brand-soft)] text-[var(--brand)]"}`}>
          {flash.text}
        </p>
      )}

      <section className="card p-2 sm:p-3">
        <h2 className="px-3 pt-2 pb-1 text-sm font-extrabold">
          In use <span className="font-semibold text-[var(--s-muted)]">· {active.length}</span>
        </h2>
        {active.length ? (
          <ul className={`divide-y divide-[var(--s-border)] ${pending ? "opacity-80" : ""}`}>
            {active.map((t, i) => (
              <TagRow
                key={t.id}
                tag={t}
                first={i === 0}
                last={i === active.length - 1}
                editing={editing === t.id}
                onEdit={() => setEditing(t.id)}
                onCancel={() => setEditing(null)}
                onSave={(label, color) => run(() => updateLeadTag(t.id, { label, color }), () => setEditing(null))}
                onMove={(dir) => run(() => moveLeadTag(t.id, dir))}
                onToggle={async () => {
                  if (
                    t.used > 0 &&
                    !(await confirm({
                      title: `Turn off “${t.label}”?`,
                      message: `${t.used} lead${t.used === 1 ? " keeps" : "s keep"} this tag, but nobody can add it any more. You can turn it back on later.`,
                      confirmLabel: "Turn off",
                    }))
                  )
                    return;
                  run(() => setLeadTagActive(t.id, false));
                }}
                onDelete={null}
              />
            ))}
          </ul>
        ) : (
          <p className="px-3 py-6 text-center text-sm text-[var(--s-muted)]">No tags yet. Add the first one above, for example “NRI”, “Loan needed” or “Investor”.</p>
        )}
      </section>

      {off.length > 0 && (
        <section className="card p-2 sm:p-3">
          <h2 className="px-3 pt-2 pb-1 text-sm font-extrabold">
            Turned off <span className="font-semibold text-[var(--s-muted)]">· {off.length}</span>
          </h2>
          <p className="px-3 pb-2 text-xs text-[var(--s-muted)]">Leads keep these tags, but they can&apos;t be added any more.</p>
          <ul className={`divide-y divide-[var(--s-border)] ${pending ? "opacity-80" : ""}`}>
            {off.map((t) => (
              <TagRow
                key={t.id}
                tag={t}
                first
                last
                editing={editing === t.id}
                onEdit={() => setEditing(t.id)}
                onCancel={() => setEditing(null)}
                onSave={(label, color) => run(() => updateLeadTag(t.id, { label, color }), () => setEditing(null))}
                onMove={null}
                onToggle={() => run(() => setLeadTagActive(t.id, true))}
                onDelete={
                  t.used
                    ? null
                    : async () => {
                        if (!(await confirm({ title: `Delete “${t.label}”?`, message: "No lead uses this tag. It will be removed for good.", confirmLabel: "Delete", danger: true }))) return;
                        run(() => deleteLeadTag(t.id));
                      }
                }
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function NewTag({ onCreate, pending }: { onCreate: (label: string, color: string, done: () => void) => void; pending: boolean }) {
  const [label, setLabel] = useState("");
  const [color, setColor] = useState(DEFAULT_TAG_COLOR);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (label.trim()) onCreate(label.trim(), color, () => setLabel(""));
      }}
      className="card space-y-3 p-4 sm:p-5"
    >
      <h2 className="text-sm font-extrabold">Add a tag</h2>
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="min-w-0 flex-1 sm:max-w-xs">
          <span className="sr-only">Tag name</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={TAG_LABEL_MAX} placeholder="Tag name, e.g. Loan needed" className="input" />
        </label>
        <ColorPicker value={color} onChange={setColor} />
        {label.trim() && (
          <span className="badge px-2.5 py-1 text-xs" style={tagStyle(color)}>
            {label.trim()}
          </span>
        )}
        <button className="btn-primary ml-auto px-5" disabled={pending || !label.trim()}>
          Add tag
        </button>
      </div>
    </form>
  );
}

function TagRow({
  tag,
  first,
  last,
  editing,
  onEdit,
  onCancel,
  onSave,
  onMove,
  onToggle,
  onDelete,
}: {
  tag: Row;
  first: boolean;
  last: boolean;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (label: string, color: string) => void;
  onMove: ((dir: "up" | "down") => void) | null;
  onToggle: () => void;
  onDelete: (() => void) | null;
}) {
  const [label, setLabel] = useState(tag.label);
  const [color, setColor] = useState(tag.color);
  const icon = "grid size-8 place-items-center rounded-lg text-sm font-bold text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--s-text)] disabled:opacity-30 disabled:hover:bg-transparent";

  if (editing) {
    return (
      <li className="px-3 py-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (label.trim()) onSave(label.trim(), color);
          }}
          className="flex flex-wrap items-center gap-2.5"
        >
          <label className="min-w-0 flex-1 sm:max-w-xs">
            <span className="sr-only">Tag name</span>
            <input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onCancel()} maxLength={TAG_LABEL_MAX} className="input" />
          </label>
          <ColorPicker value={color} onChange={setColor} />
          <span className="badge px-2.5 py-1 text-xs" style={tagStyle(color)}>
            {label.trim() || "Tag"}
          </span>
          <span className="ml-auto flex gap-2">
            <button type="button" onClick={onCancel} className="btn-secondary px-3 py-1.5 text-sm">
              Cancel
            </button>
            <button className="btn-primary px-4 py-1.5 text-sm" disabled={!label.trim()}>
              Save
            </button>
          </span>
        </form>
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
      <span className="badge max-w-[14rem] truncate px-2.5 py-1 text-xs" style={tagStyle(tag.color)}>
        {tag.label}
      </span>
      <span className="text-xs text-[var(--s-muted)]">
        {tag.used ? (
          <Link href={`/admin/clients?tab=all&tag=${tag.id}`} className="hover:text-[var(--brand)] hover:underline">
            {tag.used} lead{tag.used === 1 ? "" : "s"}
          </Link>
        ) : (
          "Not used yet"
        )}
      </span>
      <span className="ml-auto flex items-center gap-0.5">
        {onMove && (
          <>
            <button type="button" className={icon} disabled={first} onClick={() => onMove("up")} aria-label={`Move ${tag.label} up`} title="Move up">
              ↑
            </button>
            <button type="button" className={icon} disabled={last} onClick={() => onMove("down")} aria-label={`Move ${tag.label} down`} title="Move down">
              ↓
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => {
            setLabel(tag.label);
            setColor(tag.color);
            onEdit();
          }}
          className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--s-text-2)] hover:bg-[var(--s-hover)]"
        >
          Edit
        </button>
        <button type="button" onClick={onToggle} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--s-text-2)] hover:bg-[var(--s-hover)]">
          {tag.isActive ? "Turn off" : "Turn on"}
        </button>
        {onDelete && (
          <button type="button" onClick={onDelete} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50">
            Delete
          </button>
        )}
      </span>
    </li>
  );
}

/** Colour swatches (radio group) plus a custom hex field. */
function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const [custom, setCustom] = useState(TAG_COLORS.some((c) => c.value === value) ? "" : value);
  return (
    <div role="radiogroup" aria-label="Colour" className="flex flex-wrap items-center gap-1">
      {TAG_COLORS.map((c) => {
        const on = c.value === value.toLowerCase();
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={c.label}
            title={c.label}
            onClick={() => onChange(c.value)}
            className={`grid size-6 place-items-center rounded-full transition ${on ? "ring-2 ring-offset-2" : "hover:scale-110"}`}
            style={{ backgroundColor: c.value, ...(on ? { ["--tw-ring-color" as string]: c.value } : {}) }}
          >
            {on && (
              <span aria-hidden className="text-[11px] font-extrabold text-white">
                ✓
              </span>
            )}
          </button>
        );
      })}
      <label className="ml-1 flex items-center gap-1">
        <span className="sr-only">Custom colour (hex)</span>
        <input
          value={custom}
          onChange={(e) => {
            const v = e.target.value.trim();
            setCustom(v);
            const hex = v.startsWith("#") ? v : `#${v}`;
            if (isHexColor(hex)) onChange(hex.toLowerCase());
          }}
          placeholder="#hex"
          maxLength={7}
          className="input w-20 px-2 py-1 font-mono text-xs"
        />
      </label>
    </div>
  );
}
