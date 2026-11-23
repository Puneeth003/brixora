"use client";

import { useState } from "react";
import { customAmenityError, CUSTOM_AMENITY_MAX } from "@/lib/amenities";

/**
 * A "+ Add amenity" chip. Tapping it opens a small text box; Enter or "Add" passes the
 * cleaned name to onAdd. Errors show inline under the box.
 */
export function AddAmenity({ existing, onAdd, className = "" }: { existing: string[]; onAdd: (name: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const name = value.trim().replace(/\s+/g, " ");
    const err = customAmenityError(name, existing);
    if (err) return setError(err);
    onAdd(name.charAt(0).toUpperCase() + name.slice(1));
    setValue("");
    setError(null);
    setOpen(false);
  };

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-1 rounded-full border border-dashed border-brand-400 px-3 py-1 text-sm font-medium text-brand-700 hover:bg-brand-50 ${className}`}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden className="size-4">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Add amenity
      </button>
    );

  return (
    <div className="w-full sm:w-auto">
      <div className="flex items-center gap-1.5">
        <input
          autoFocus
          value={value}
          maxLength={CUSTOM_AMENITY_MAX}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            } else if (e.key === "Escape") {
              setOpen(false);
              setValue("");
              setError(null);
            }
          }}
          placeholder="e.g. Solar water heater"
          aria-label="New amenity"
          aria-invalid={Boolean(error)}
          className={`input h-9 py-1 text-sm sm:w-56 ${error ? "border-red-400 ring-1 ring-red-300" : ""}`}
        />
        <button type="button" onClick={add} className="btn-primary h-9 px-3 py-1 text-sm">
          Add
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setValue("");
            setError(null);
          }}
          aria-label="Cancel"
          className="grid size-9 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden className="size-4">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
