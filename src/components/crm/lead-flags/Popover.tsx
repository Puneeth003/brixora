"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * A styled popover anchored to its trigger button, rendered at the end of <body> with fixed
 * positioning so it isn't clipped by scrolling board columns or tables. Closes on Escape
 * (focus goes back to the trigger), a click outside, or the page scrolling away.
 */
export function Popover({
  trigger,
  label,
  children,
  width = 288,
  align = "start",
  triggerClassName = "",
  disabled = false,
}: {
  /** The trigger button's content. */
  trigger: React.ReactNode;
  /** Accessible name of the trigger and the popover. */
  label: string;
  children: (close: () => void) => React.ReactNode;
  width?: number;
  align?: "start" | "end";
  triggerClassName?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const triggerId = useId();
  // Looked up by id (not the ref) because `close` is handed to the children while rendering.
  const close = useCallback(
    (focusTrigger = true) => {
      setOpen(false);
      if (focusTrigger) document.getElementById(triggerId)?.focus();
    },
    [triggerId],
  );

  const place = useCallback(() => {
    const b = buttonRef.current?.getBoundingClientRect();
    if (!b) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(width, vw - 16);
    let left = align === "end" ? b.right - w : b.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    const below = vh - b.bottom - 12;
    const above = b.top - 12;
    const h = panelRef.current?.scrollHeight ?? 320;
    const showAbove = below < Math.min(h, 320) && above > below;
    const maxHeight = Math.max(160, showAbove ? above : below);
    const top = showAbove ? Math.max(8, b.top - 6 - Math.min(h, maxHeight)) : b.bottom + 6;
    setPos({ top, left, maxHeight });
  }, [width, align]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    const onScroll = (e: Event) => {
      // Scrolling inside the popover is fine; the page or a column scrolling moves the trigger.
      if (panelRef.current?.contains(e.target as Node)) return;
      place();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    // Focus the first control inside.
    const first = panelRef.current?.querySelector<HTMLElement>("input, button:not([disabled]), [tabindex]:not([tabindex='-1'])");
    first?.focus();
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, close, place]);

  return (
    <>
      <button
        ref={buttonRef}
        id={triggerId}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={label}
            style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: Math.min(width, typeof window === "undefined" ? width : window.innerWidth - 16), maxHeight: pos?.maxHeight }}
            className="z-[60] overflow-y-auto rounded-2xl bg-white p-2 text-[var(--s-text)] shadow-[0_0_0_1px_var(--s-border),var(--s-shadow-lg)] animate-[dropdown-in_120ms_ease-out]"
            onClick={(e) => e.stopPropagation()}
          >
            {children(() => close())}
          </div>,
          document.body,
        )}
    </>
  );
}

/** A small uppercase heading inside a popover. */
export function PopoverHeading({ children }: { children: React.ReactNode }) {
  return <p className="px-2 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-[var(--s-muted)] uppercase">{children}</p>;
}

/** A tick box drawn like the Columns menu's. */
export function Tick({ on, color }: { on: boolean; color?: string }) {
  return (
    <span
      aria-hidden
      style={on && color ? { backgroundColor: color, borderColor: color } : undefined}
      className={`grid size-5 shrink-0 place-items-center rounded-md border-2 text-[11px] font-extrabold ${
        on ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--s-border-strong)] text-transparent"
      }`}
    >
      ✓
    </span>
  );
}
