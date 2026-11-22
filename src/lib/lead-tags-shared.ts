import type { CSSProperties } from "react";
import type { LeadTemperature } from "./types";

// Lead tags, temperature and flags: the part client components may import (no database).
// The server side, which reads lead_tags / client_tags, is src/lib/lead-tags.ts.

/** A tag as shown on a lead (chip). */
export type TagChip = { id: number; label: string; color: string };

/** A tag in the library (Settings → Lead tags, tag pickers). */
export type TagOption = TagChip & { isActive: boolean };

/** Colours offered for tags (#rrggbb). Any valid hex is accepted too. */
export const TAG_COLORS: { value: string; label: string }[] = [
  { value: "#10b981", label: "Green" },
  { value: "#0ea5e9", label: "Sky" },
  { value: "#3b82f6", label: "Blue" },
  { value: "#6366f1", label: "Indigo" },
  { value: "#8b5cf6", label: "Violet" },
  { value: "#ec4899", label: "Pink" },
  { value: "#ef4444", label: "Red" },
  { value: "#f97316", label: "Orange" },
  { value: "#f59e0b", label: "Amber" },
  { value: "#84cc16", label: "Lime" },
  { value: "#14b8a6", label: "Teal" },
  { value: "#64748b", label: "Slate" },
];

export const DEFAULT_TAG_COLOR = "#10b981";
export const TAG_LABEL_MAX = 40;

export const isHexColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

export function tagColor(color: string | null | undefined) {
  return isHexColor(color) ? color.toLowerCase() : DEFAULT_TAG_COLOR;
}

/** Inline style for a tag chip: tinted background, the colour as text. */
export function tagStyle(color: string): CSSProperties {
  const c = tagColor(color);
  return {
    backgroundColor: `color-mix(in srgb, ${c} 14%, white)`,
    color: `color-mix(in srgb, ${c} 72%, black)`,
    boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${c} 28%, transparent)`,
  };
}

// ---------------------------------------------------------------------------
// Temperature and flags
// ---------------------------------------------------------------------------

export const TEMPERATURES: { value: LeadTemperature; label: string; hint: string; color: string; icon: string }[] = [
  { value: "hot", label: "Hot", hint: "Ready to move soon", color: "#ef4444", icon: "🔥" },
  { value: "warm", label: "Warm", hint: "Interested, still deciding", color: "#f59e0b", icon: "☀" },
  { value: "cold", label: "Cold", hint: "Just looking for now", color: "#0ea5e9", icon: "❄" },
];

export const isTemperature = (v: unknown): v is LeadTemperature => v === "hot" || v === "warm" || v === "cold";

export function temperatureInfo(t: LeadTemperature | null | undefined) {
  return TEMPERATURES.find((x) => x.value === t);
}

/** clients columns that are on / off flags. */
export type LeadFlagKey = "is_hot" | "is_highlighted" | "about_to_convert";

export const LEAD_FLAGS: { key: LeadFlagKey; param: string; label: string; short: string; on: string; off: string; color: string; icon: string }[] = [
  { key: "is_hot", param: "hot", label: "Priority (hot lead)", short: "Priority", on: "Marked as a priority (hot) lead", off: "No longer a priority lead", color: "#ef4444", icon: "★" },
  { key: "about_to_convert", param: "converting", label: "About to convert", short: "Converting", on: "Marked as about to convert", off: "No longer about to convert", color: "#10b981", icon: "✓" },
  { key: "is_highlighted", param: "highlighted", label: "Highlighted", short: "Highlighted", on: "Highlighted", off: "Highlight removed", color: "#f59e0b", icon: "◆" },
];

export const isFlagKey = (v: unknown): v is LeadFlagKey => LEAD_FLAGS.some((f) => f.key === v);

/** The lead fields the flag editors need. */
export type LeadFlagState = {
  temperature: LeadTemperature | null;
  is_hot: boolean;
  is_highlighted: boolean;
  about_to_convert: boolean;
};

/** Largest deal value accepted (₹1,000 Cr). */
export const DEAL_VALUE_MAX = 10_000_000_000;

/** "1.2 cr", "45 lakh", "45L", "25,000", "₹ 80 L" → rupees; null when empty or invalid. */
export function parseRupees(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/[₹,\s]/g, "").replace(/^rs\.?/, "");
  if (!s) return null;
  const m = /^(\d+(?:\.\d+)?)(cr|crore|crores|l|lac|lacs|lakh|lakhs|k|thousand)?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  const mult = unit.startsWith("c") ? 1_00_00_000 : unit.startsWith("l") ? 1_00_000 : unit.startsWith("k") || unit === "thousand" ? 1000 : 1;
  const value = Math.round(n * mult);
  return Number.isFinite(value) && value > 0 && value <= DEAL_VALUE_MAX ? value : null;
}
