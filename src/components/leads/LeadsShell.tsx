"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { IconX } from "./icons";
import { useFocusTrap } from "./useFocusTrap";

// The Leads page's client frame (the Luca CRM layout): opens a lead in the right drawer
// by putting ?lead=<id> in the URL (shareable, survives a refresh), shows the drawer shell
// at once while the server renders the lead, and owns the page's toast.
// `search` is the list's query string without lead / ltab, so closing keeps the filters.

export type DrawerTab = "overview" | "activity" | "notes" | "reminders" | "files" | "suggestions" | "visits";

type Ctx = {
  open: (id: string, opts?: { name?: string; tab?: DrawerTab; trigger?: HTMLElement | null }) => void;
  close: () => void;
  hrefFor: (id: string, tab?: DrawerTab) => string;
  closeHref: string;
  /** The drawer for `id` has arrived from the server. */
  settle: (id: string) => void;
  toast: (message: string, danger?: boolean) => void;
  /** The lead open in the drawer now (?lead), or null. */
  openId: string | null;
  /** The control that opened the drawer: focus goes back to it when the drawer closes. */
  returnFocus: () => HTMLElement | null;
};

const LeadsContext = createContext<Ctx | null>(null);

export function useLeads() {
  return useContext(LeadsContext);
}

export function LeadsShell({ search, openId, children }: { search: string; openId: string | null; children: React.ReactNode }) {
  const router = useRouter();
  const [pending, setPending] = useState<{ id: string; name?: string } | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; danger: boolean; key: number } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeq = useRef(0);
  // What opened the drawer (kept while moving between leads inside it).
  const trigger = useRef<HTMLElement | null>(null);
  const returnFocus = useCallback(() => trigger.current, []);

  const closeHref = `/admin/clients${search ? `?${search}` : ""}`;
  const hrefFor = useCallback(
    (id: string, tab?: DrawerTab) => {
      const p = new URLSearchParams(search);
      p.set("lead", id);
      if (tab && tab !== "overview") p.set("ltab", tab);
      return `/admin/clients?${p.toString()}`;
    },
    [search],
  );
  const open = useCallback(
    (id: string, opts?: { name?: string; tab?: DrawerTab; trigger?: HTMLElement | null }) => {
      if (!openId) {
        const active = document.activeElement;
        trigger.current = opts?.trigger ?? (active instanceof HTMLElement && active !== document.body ? active : null);
      }
      if (id !== openId) setPending({ id, name: opts?.name });
      router.push(hrefFor(id, opts?.tab), { scroll: false });
    },
    [hrefFor, openId, router],
  );
  const close = useCallback(() => {
    setPending(null);
    router.push(closeHref, { scroll: false });
  }, [closeHref, router]);
  const settle = useCallback((id: string) => setPending((p) => (p?.id === id ? null : p)), []);
  const toast = useCallback((text: string, danger = false) => {
    toastSeq.current += 1;
    setToastMsg({ text, danger, key: toastSeq.current });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2600);
  }, []);
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  // A pending shell for a lead that is already open (or the drawer went away) is stale.
  const showPending = pending && pending.id !== openId;

  const value = useMemo(
    () => ({ open, close, hrefFor, closeHref, settle, toast, openId, returnFocus }),
    [open, close, hrefFor, closeHref, settle, toast, openId, returnFocus],
  );

  return (
    <LeadsContext.Provider value={value}>
      {children}
      {showPending && <PendingDrawer name={pending.name} onClose={() => setPending(null)} returnFocus={returnFocus} />}
      {toastMsg && (
        <div key={toastMsg.key} role="status" className={`crm-toast${toastMsg.danger ? " danger" : ""}`}>
          {toastMsg.text}
        </div>
      )}
    </LeadsContext.Provider>
  );
}

/** The drawer's shape while the lead loads. */
function PendingDrawer({ name, onClose, returnFocus }: { name?: string; onClose: () => void; returnFocus?: () => HTMLElement | null }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, { returnTo: returnFocus });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const initials =
    (name ?? "")
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "·";
  return (
    <div className="crm-drawer-ov" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panelRef} className="crm-drawer" role="dialog" aria-modal="true" aria-busy="true" aria-label={name ? `Loading ${name}` : "Loading lead"}>
        <div className="dw-hd">
          <div className="dw-avt">{initials}</div>
          <div className="dw-title">
            <h3>{name ?? "Loading…"}</h3>
            <p>Loading lead…</p>
          </div>
          <button type="button" className="dw-close" onClick={onClose} aria-label="Close">
            <IconX />
          </button>
        </div>
        <div className="dw-top">
          <div className="dw-skel h-11" />
          <div className="dw-skel mt-3 h-28" />
        </div>
        <div className="dw-body space-y-3">
          <div className="dw-skel h-24" />
          <div className="dw-skel h-40" />
          <div className="dw-skel h-32" />
        </div>
      </div>
    </div>
  );
}

/** Server-side Suspense fallback while ?lead=<id> renders (a direct link or refresh). */
export function DrawerLoading({ id }: { id: string }) {
  const ctx = useLeads();
  const settle = ctx?.settle;
  useEffect(() => {
    settle?.(id);
  }, [id, settle]);
  return <PendingDrawer onClose={() => ctx?.close()} returnFocus={ctx?.returnFocus} />;
}
