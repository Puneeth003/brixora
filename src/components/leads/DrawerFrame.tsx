"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLeads, type DrawerTab } from "./LeadsShell";
import { IconX } from "./icons";
import { useFocusTrap } from "./useFocusTrap";

// The Luca right-side drawer around one lead: header, dark hero band, icon tabs, tag strip
// and the panes (all rendered by the server, LeadDrawer.tsx). Esc, the backdrop and × close
// it (back to the list URL without ?lead). Tabs switch here, without a server round trip.
// Focus moves into the drawer, stays there (Tab cycles) and returns to the row on close.
// A tab's pane is mounted the first time it is opened, then kept (so a half-typed note
// survives switching tabs).

export type DrawerTabDef = { key: DrawerTab; label: string; icon: React.ReactNode; badge?: number };

export function DrawerFrame({
  leadId,
  name,
  initialTab,
  tabs,
  header,
  hero,
  strip,
  panes,
}: {
  leadId: string;
  name: string;
  initialTab: DrawerTab;
  tabs: DrawerTabDef[];
  /** Avatar, title and header buttons (the close button is added here). */
  header: React.ReactNode;
  hero: React.ReactNode;
  strip: React.ReactNode;
  panes: Partial<Record<DrawerTab, React.ReactNode>>;
}) {
  const ctx = useLeads();
  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const [visited, setVisited] = useState<DrawerTab[]>([initialTab]);
  const [seen, setSeen] = useState({ leadId, initialTab });
  if (seen.leadId !== leadId || seen.initialTab !== initialTab) {
    // Another lead (or a row action asking for a tab): start on the tab it asked for.
    setSeen({ leadId, initialTab });
    setTab(initialTab);
    setVisited(seen.leadId !== leadId ? [initialTab] : (v) => (v.includes(initialTab) ? v : [...v, initialTab]));
  }
  const show = (t: DrawerTab) => {
    setTab(t);
    setVisited((v) => (v.includes(t) ? v : [...v, t]));
  };
  const panelRef = useRef<HTMLDivElement>(null);
  const settle = ctx?.settle;
  const close = ctx?.close;
  useFocusTrap(panelRef, { returnTo: ctx?.returnFocus });

  useEffect(() => {
    settle?.(leadId);
  }, [leadId, settle]);

  useEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, [leadId]);

  // Esc closes, unless something inside handled it first (a dropdown, a popover, a dialog).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      // A popover (tags, flags) is open over the drawer: Esc closes that first.
      if ([...document.querySelectorAll("[role='dialog']")].some((d) => d !== panelRef.current)) return;
      // A menu or dropdown inside the drawer is open: its own Esc closes it first.
      if (panelRef.current?.querySelector("[aria-haspopup][aria-expanded='true']")) return;
      const active = document.activeElement as HTMLElement | null;
      if (active?.closest("[aria-expanded='true']")) return;
      close?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  // The page behind doesn't scroll while the drawer is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div
      className="crm-drawer-ov"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close?.();
      }}
    >
      <div ref={panelRef} className="crm-drawer" tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Lead: ${name}`}>
        <div className="dw-hd">
          {header}
          {ctx ? (
            <button type="button" className="dw-close" onClick={ctx.close} aria-label="Close" title="Close (Esc)">
              <IconX />
            </button>
          ) : (
            <Link href="/admin/clients" className="dw-close" aria-label="Close">
              <IconX />
            </Link>
          )}
        </div>
        {hero}
        <div className="dw-tabs" role="tablist" aria-label="Lead sections">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`dw-tab-${t.key}`}
              aria-selected={tab === t.key}
              aria-controls={`dw-pane-${t.key}`}
              className={`dw-tab${tab === t.key ? " active" : ""}`}
              onClick={() => show(t.key)}
            >
              <span className="dw-tab-ico">
                {t.icon}
                {t.badge ? <span className="dw-tab-badge">{t.badge > 99 ? "99+" : t.badge}</span> : null}
              </span>
              <span className="dw-tab-lbl">{t.label}</span>
            </button>
          ))}
        </div>
        {strip}
        <div className="dw-body">
          {tabs.map((t) => (
            <div key={t.key} id={`dw-pane-${t.key}`} role="tabpanel" aria-labelledby={`dw-tab-${t.key}`} className="dw-pane" hidden={tab !== t.key}>
              {visited.includes(t.key) ? panes[t.key] : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
