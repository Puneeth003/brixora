"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveTableColumns } from "@/app/admin/ui-actions";

export type ColumnOption = { key: string; label: string; locked?: boolean };

/**
 * "Columns" button for an admin table: a styled popover with a tick per column. The choice
 * is saved in a cookie (server action; read by the server page) and the table re-renders at once.
 */
export function ColumnsMenu({ cookie, columns, visible }: { cookie: string; columns: ColumnOption[]; visible: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(visible);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  function toggle(key: string) {
    const next = shown.includes(key) ? shown.filter((k) => k !== key) : [...shown, key];
    setShown(next);
    start(async () => {
      await saveTableColumns(cookie, next);
      router.refresh();
    });
  }

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" className="btn-secondary gap-2">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
          <path d="M9.5 4.5v15M14.5 4.5v15" />
        </svg>
        Columns
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Show columns"
          className={`absolute right-0 z-50 mt-2 w-60 rounded-2xl bg-white p-2 shadow-[0_0_0_1px_var(--s-border),var(--s-shadow-lg)] animate-[dropdown-in_120ms_ease-out] ${pending ? "opacity-80" : ""}`}
        >
          <p className="px-2 pt-1 pb-2 text-[11px] font-bold tracking-wider text-[var(--s-muted)] uppercase">Show columns</p>
          {columns.map((c) => {
            const on = c.locked || shown.includes(c.key);
            return (
              <button
                key={c.key}
                type="button"
                disabled={c.locked}
                onClick={() => toggle(c.key)}
                aria-pressed={on}
                className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-sm font-semibold hover:bg-[var(--s-hover)] disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span
                  aria-hidden
                  className={`grid size-5 shrink-0 place-items-center rounded-md border-2 text-[11px] font-extrabold ${
                    on ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--s-border-strong)] text-transparent"
                  } ${c.locked ? "opacity-50" : ""}`}
                >
                  ✓
                </span>
                {c.label}
                {c.locked && <span className="ml-auto text-[11px] font-normal text-[var(--s-muted)]">Always</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
