"use client";

import { useEffect, useRef, useState } from "react";

// Stage colour: a swatch button opening a styled popover of preset colours plus a hex
// field (no browser colour picker). Submits name="color" as #rrggbb.

export const STAGE_COLORS = [
  "#3b82f6", "#6366f1", "#8b5cf6", "#d946ef", "#ec4899", "#ef4444", "#f97316",
  "#f59e0b", "#eab308", "#84cc16", "#10b981", "#14b8a6", "#06b6d4", "#64748b", "#a1a1aa",
];

const HEX = /^#[0-9a-f]{6}$/i;

export function ColorPicker({ name = "color", value, onChange, label = "Colour" }: { name?: string; value: string; onChange: (v: string) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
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

  return (
    <div ref={ref} className="relative">
      <input type="hidden" name={name} value={value} />
      <button
        type="button"
        onClick={() => {
          setDraft(value);
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`${label}: ${value}`}
        className="flex h-11 items-center gap-2 rounded-xl border border-[var(--s-border-strong)] bg-white px-3 text-sm font-semibold transition hover:bg-[var(--s-hover)]"
      >
        <span className="size-5 rounded-full ring-1 ring-black/10" style={{ background: value }} />
        <span aria-hidden className="text-[var(--s-muted)]">▾</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={label}
          className="absolute left-0 z-50 mt-2 w-60 rounded-2xl bg-white p-3 shadow-[0_0_0_1px_var(--s-border),var(--s-shadow-lg)] animate-[dropdown-in_120ms_ease-out]"
        >
          <div className="grid grid-cols-5 gap-2">
            {STAGE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                }}
                aria-label={c}
                aria-pressed={c.toLowerCase() === value.toLowerCase()}
                className={`size-8 rounded-full ring-offset-2 transition hover:scale-110 focus-visible:ring-2 focus-visible:ring-[var(--brand)] ${
                  c.toLowerCase() === value.toLowerCase() ? "ring-2 ring-[var(--s-text)]" : ""
                }`}
                style={{ background: c }}
              />
            ))}
          </div>
          <label className="mt-3 block">
            <span className="label">Custom (hex)</span>
            <span className="flex items-center gap-2">
              <span className="size-6 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: HEX.test(draft) ? draft : value }} />
              <input
                value={draft}
                maxLength={7}
                onChange={(e) => {
                  const v = e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`;
                  setDraft(v);
                  if (HEX.test(v)) onChange(v.toLowerCase());
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setOpen(false);
                  }
                }}
                className="input font-mono text-sm"
                placeholder="#3b82f6"
              />
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
