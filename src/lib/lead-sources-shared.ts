// Lead sources, the part client components may import. Server side: lead-sources.ts.
// clients.source holds a lead_sources.source_key. Keys the code writes itself are
// system sources (never deleted): website, whatsapp, broker, other, facebook_ads,
// instagram_ads, import.

export type LeadSource = { key: string; label: string; position: number; isActive: boolean; isSystem: boolean };

export const SYSTEM_SOURCE_KEYS = ["website", "whatsapp", "broker", "other", "facebook_ads", "instagram_ads", "import"] as const;

/** Seed list (migration 014). Fallback when lead_sources can't be read. */
export const DEFAULT_SOURCES: LeadSource[] = [
  ["website", "Website enquiry"],
  ["walk_in", "Walk-in"],
  ["phone", "Phone call"],
  ["whatsapp", "WhatsApp"],
  ["referral", "Referral"],
  ["broker", "Broker"],
  ["social", "Social media"],
  ["other", "Other"],
  ["99acres", "99acres"],
  ["magicbricks", "MagicBricks"],
  ["housing", "Housing.com"],
  ["nobroker", "NoBroker"],
  ["facebook_ads", "Facebook ads"],
  ["instagram_ads", "Instagram ads"],
  ["google_ads", "Google ads"],
  ["website_form", "Website form"],
  ["zapier", "Zapier"],
  ["import", "CSV import"],
].map(([key, label], i) => ({ key, label, position: i, isActive: true, isSystem: (SYSTEM_SOURCE_KEYS as readonly string[]).includes(key) }));

export function sourceLabel(sources: LeadSource[], key: string | null | undefined) {
  if (!key) return "—";
  return sources.find((s) => s.key === key)?.label ?? key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Options for a Dropdown: active sources, plus `current` if it was deactivated since. */
export function sourceOptions(sources: LeadSource[], current?: string | null) {
  return sources.filter((s) => s.isActive || s.key === current).map((s) => ({ value: s.key, label: s.label }));
}

/** A new source key from a label (lowercase ascii slug, unique among `taken`). */
export function sourceKeyFrom(label: string, taken: string[]) {
  const base =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/\.com\b/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 50) || "source";
  let key = base;
  for (let i = 2; taken.includes(key); i++) key = `${base}_${i}`;
  return key;
}
