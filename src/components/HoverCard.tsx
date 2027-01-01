"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * A styled card that opens while the pointer rests on (or keyboard focus is inside) its
 * trigger, instead of the browser's plain `title` tooltip. It is drawn at the end of <body>
 * with fixed positioning, so scrolling grids and cards don't clip it, and flips above the
 * trigger near the bottom of the screen. Moving the pointer onto the card keeps it open.
 * `card` can hold server-rendered content.
 */
export function HoverCard({
  children,
  card,
  width = 320,
  className = "",
  delay = 180,
}: {
  /** The trigger (usually a link); wrapped in an inline-block span. */
  children: React.ReactNode;
  card: React.ReactNode;
  width?: number;
  className?: string;
  delay?: number;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const show = (wait = delay) => {
    clear();
    timer.current = setTimeout(() => setOpen(true), wait);
  };
  // A short grace period, so the pointer can travel from the trigger onto the card.
  const hide = () => {
    clear();
    timer.current = setTimeout(() => setOpen(false), 120);
  };

  const place = useCallback(() => {
    const a = anchorRef.current?.getBoundingClientRect();
    if (!a) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(width, vw - 16);
    const h = panelRef.current?.offsetHeight ?? 240;
    const left = Math.max(8, Math.min(a.left, vw - w - 8));
    const below = vh - a.bottom - 8;
    const top = below >= h || a.top < h ? Math.min(a.bottom + 6, vh - h - 8) : a.top - h - 6;
    setPos({ top: Math.max(8, top), left });
  }, [width]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScroll = () => setOpen(false);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  useEffect(() => clear, []);

  return (
    <>
      <span
        ref={anchorRef}
        className={className}
        aria-describedby={open ? id : undefined}
        onMouseEnter={() => show()}
        onMouseLeave={hide}
        onFocus={() => show(0)}
        onBlur={hide}
      >
        {children}
      </span>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={id}
            role="tooltip"
            onMouseEnter={clear}
            onMouseLeave={hide}
            style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: Math.min(width, window.innerWidth - 16) }}
            className="z-[70] rounded-2xl bg-white p-4 text-[13px] text-[var(--s-text)] shadow-[0_0_0_1px_var(--s-border),var(--s-shadow-lg)] animate-[dropdown-in_120ms_ease-out]"
          >
            {card}
          </div>,
          document.body,
        )}
    </>
  );
}
