"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

// Shared selection of listings on the client page (feature: shortlist). The page wraps
// its content in <ShortlistSelectionProvider>; Best suggestions (feature: match) puts a
// <ShortlistCheckbox propertyId=…/> on each card; <ShortlistComposer> reads the selection
// with useShortlistSelection() and turns it into a shortlist link.

export type ShortlistSelection = {
  /** Selected property ids, in the order they were ticked. */
  selected: string[];
  has: (propertyId: string) => boolean;
  toggle: (propertyId: string) => void;
  clear: () => void;
};

const Ctx = createContext<ShortlistSelection | null>(null);

export function ShortlistSelectionProvider({ children }: { children: React.ReactNode }) {
  const [selected, setSelected] = useState<string[]>([]);
  const toggle = useCallback((id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])), []);
  const clear = useCallback(() => setSelected([]), []);
  const value = useMemo<ShortlistSelection>(() => ({ selected, has: (id) => selected.includes(id), toggle, clear }), [selected, toggle, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The selection; outside a provider it is empty and does nothing. */
export function useShortlistSelection(): ShortlistSelection {
  return useContext(Ctx) ?? { selected: [], has: () => false, toggle: () => {}, clear: () => {} };
}

/** "Add to shortlist" tick box for one listing card. */
export function ShortlistCheckbox({ propertyId, label = "Add to shortlist" }: { propertyId: string; label?: string }) {
  const { has, toggle } = useShortlistSelection();
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-[var(--s-text-2)]">
      <input type="checkbox" checked={has(propertyId)} onChange={() => toggle(propertyId)} className="size-4 accent-[var(--brand)]" />
      {label}
    </label>
  );
}
