"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setLeadDealValue } from "@/app/admin/lead-flag-actions";
import { formatPrice } from "@/lib/format";
import { parseRupees } from "@/lib/lead-tags-shared";
import type { ListingType } from "@/lib/types";

/**
 * The lead's expected deal value (sale price, or monthly rent for rentals), edited in
 * place: "85 L", "1.2 Cr", "25,000". Saved at once and logged on the timeline.
 */
export function DealValueEditor({ clientId, value, listingType }: { clientId: string; value: number | null; listingType: ListingType | null }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const lt = listingType ?? undefined;
  const rent = listingType === "rent";

  function save(clear = false) {
    const amount = clear ? null : parseRupees(text);
    if (!clear && text.trim() && amount === null) {
      setError("Enter an amount like 85 L, 1.2 Cr or 25,000.");
      return;
    }
    setError(null);
    start(async () => {
      try {
        const res = await setLeadDealValue(clientId, amount);
        if (!res.ok) return setError(res.error);
        setEditing(false);
        router.refresh();
      } catch {
        setError("Couldn't save. Check your connection and try again.");
      }
    });
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setText(value ? String(value) : "");
          setEditing(true);
        }}
        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--s-seg)] px-3 py-1 text-[13px] font-bold text-[var(--s-text-2)] hover:text-[var(--brand)]"
        title={rent ? "Expected monthly rent" : "Expected deal value"}
      >
        <span aria-hidden>₹</span>
        {value ? (
          <>
            <span className="sr-only">Deal value</span>
            {formatPrice(Number(value), lt)}
          </>
        ) : (
          "Add deal value"
        )}
      </button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-wrap items-center gap-1.5"
    >
      <label className="sr-only" htmlFor={`deal-${clientId}`}>
        {rent ? "Expected monthly rent" : "Expected deal value"}
      </label>
      <input
        id={`deal-${clientId}`}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
        inputMode="decimal"
        placeholder={rent ? "e.g. 25,000" : "e.g. 85 L or 1.2 Cr"}
        className="input w-40 py-1.5 text-sm"
      />
      {text && parseRupees(text) !== null && <span className="text-xs font-semibold text-[var(--s-muted)]">{formatPrice(parseRupees(text)!, lt)}</span>}
      <button className="btn-primary px-3 py-1.5 text-xs" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
      {value ? (
        <button type="button" onClick={() => save(true)} disabled={pending} className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-late)]">
          Clear
        </button>
      ) : null}
      <button type="button" onClick={() => setEditing(false)} className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
        Cancel
      </button>
      {error && (
        <p role="alert" className="w-full text-xs font-semibold text-[var(--s-late)]">
          {error}
        </p>
      )}
    </form>
  );
}
