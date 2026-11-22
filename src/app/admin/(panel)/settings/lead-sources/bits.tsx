"use client";

import { useState } from "react";
import type { ActionState } from "@/lib/types";

// Small shared pieces for Settings → Lead sources & integrations.

export function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role="status" className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
      {state.ok ? state.message : state.error}
    </p>
  );
}

/** On/off switch (button role="switch"), same look as the other admin switches. */
export function Switch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={onToggle}
      disabled={disabled}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-[var(--brand)]" : "bg-zinc-300"}`}
    >
      <span className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-4" : ""}`} />
    </button>
  );
}

/** Copies `value`; says "Copied" for a moment. */
export function CopyButton({ value, label = "Copy", className = "" }: { value: string; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("done");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1800);
  }
  return (
    <button type="button" onClick={copy} className={`btn-secondary shrink-0 px-3 py-1.5 text-xs ${className}`} aria-live="polite">
      {state === "done" ? "Copied" : state === "failed" ? "Select and copy" : label}
    </button>
  );
}

/** A read-only value with a copy button; `block` for multi-line code. */
export function CopyField({ value, label, block = false, mono = true }: { value: string; label: string; block?: boolean; mono?: boolean }) {
  if (block) {
    return (
      <div className="relative">
        <pre aria-label={label} className="overflow-x-auto rounded-2xl bg-[#1f2124] p-4 pr-20 text-xs leading-relaxed whitespace-pre text-zinc-100">
          <code>{value}</code>
        </pre>
        <div className="absolute top-2.5 right-2.5">
          <CopyButton value={value} />
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} className={`input min-w-0 flex-1 ${mono ? "font-mono text-xs" : ""}`} />
      <CopyButton value={value} />
    </div>
  );
}
