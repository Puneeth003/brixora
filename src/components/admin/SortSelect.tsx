"use client";

import { Dropdown } from "@/components/Dropdown";
import { PROPERTY_SORTS } from "./property-sorts";

/** "Sort by" dropdown inside a GET form; choosing an option reloads the list sorted. */
export function SortSelect({ value, defaultLabel }: { value: string; defaultLabel: string }) {
  return (
    <Dropdown
      name="sort"
      label="Sort by"
      variant="field"
      defaultValue={value}
      submitOnChange
      className="w-full sm:w-56"
      options={[{ value: "", label: defaultLabel }, ...PROPERTY_SORTS.map((s) => ({ value: s.key, label: s.label }))]}
    />
  );
}
