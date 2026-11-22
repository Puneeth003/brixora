"use client";

import { PROPERTY_SORTS } from "./property-sorts";

/** "Sort by" dropdown inside a GET form; choosing an option reloads the list sorted. */
export function SortSelect({ value, defaultLabel }: { value: string; defaultLabel: string }) {
  return (
    <select
      name="sort"
      defaultValue={value}
      aria-label="Sort by"
      onChange={(e) => e.currentTarget.form?.requestSubmit()}
      className="input w-full sm:w-52"
    >
      <option value="">Sort: {defaultLabel}</option>
      {PROPERTY_SORTS.map((s) => (
        <option key={s.key} value={s.key}>
          Sort: {s.label}
        </option>
      ))}
    </select>
  );
}
