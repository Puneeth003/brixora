// Lead routing: shared definitions for the rule editor (client) and the engine (server).
// Plain module: no server imports.

export type PropertyCategory = "residential" | "commercial" | "plot";
export type Distribution = "single" | "claim" | "shared";
export type ClaimFallback = "in_turn" | "user" | "unassigned";
export type ReassignTo = "next" | "manager" | "user";

export const PROPERTY_CATEGORIES: { value: PropertyCategory; label: string }[] = [
  { value: "residential", label: "Residential" },
  { value: "commercial", label: "Commercial" },
  { value: "plot", label: "Plot / land" },
];

/** Property types per category (PropertyType values in types.ts). */
export const CATEGORY_OF_TYPE: Record<string, PropertyCategory> = {
  apartment: "residential",
  villa: "residential",
  independent_house: "residential",
  plot: "plot",
  commercial: "commercial",
  office: "commercial",
  shop: "commercial",
  warehouse: "commercial",
};

export const DISTRIBUTIONS: { value: Distribution; label: string; hint: string }[] = [
  { value: "single", label: "One person", hint: "The lead goes to one person, picked by the order below" },
  { value: "claim", label: "Offer to all: first to take it", hint: "Everyone in the rule is alerted at once; the first to tap “Take it” owns the lead" },
  { value: "shared", label: "Shared by everyone in the rule", hint: "One main owner, and every other person in the rule works it too" },
];

export const CLAIM_FALLBACKS: { value: ClaimFallback; label: string }[] = [
  { value: "in_turn", label: "Give it to the next person in turn" },
  { value: "user", label: "Give it to one person" },
  { value: "unassigned", label: "Leave it in Unassigned leads" },
];

export const REASSIGN_TO: { value: ReassignTo; label: string }[] = [
  { value: "next", label: "The next person in this rule" },
  { value: "manager", label: "The owner's team manager" },
  { value: "user", label: "One person" },
];

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

export type ConditionField =
  | "desk"
  | "client_type"
  | "listing_type"
  | "category"
  | "property_type"
  | "bedrooms"
  | "budget"
  | "locality"
  | "source"
  | "integration"
  | "fb_form"
  | "platform"
  | "campaign"
  | "ad"
  | "tag"
  | "custom"
  | "weekday"
  | "time";

export type ConditionOp = "in" | "not_in" | "contains" | "not_contains" | "between";

export type RuleCondition = {
  field: ConditionField;
  op: ConditionOp;
  /** Chosen values (in / not_in), words (contains), or [from, to] for time ("HH:MM"). */
  values: string[];
  /** budget (rupees). */
  min?: number | null;
  max?: number | null;
  /** custom: the lead custom field key. */
  key?: string | null;
};

export type FieldKind = "choice" | "text" | "range" | "time" | "custom";

export const CONDITION_FIELDS: { value: ConditionField; label: string; kind: FieldKind; group: string; hint?: string }[] = [
  { value: "listing_type", label: "Buy / sell or rent", kind: "choice", group: "Lead" },
  { value: "category", label: "Property category", kind: "choice", group: "Lead", hint: "Residential, commercial or plot" },
  { value: "client_type", label: "Client type", kind: "choice", group: "Lead" },
  { value: "desk", label: "Desk", kind: "choice", group: "Lead" },
  { value: "property_type", label: "Property type", kind: "choice", group: "Lead" },
  { value: "bedrooms", label: "BHK", kind: "choice", group: "Lead" },
  { value: "budget", label: "Budget / price", kind: "range", group: "Lead" },
  { value: "locality", label: "Area / locality", kind: "text", group: "Lead", hint: "Any of these words in the lead's areas" },
  { value: "tag", label: "Tag", kind: "choice", group: "Lead" },
  { value: "custom", label: "Custom field", kind: "custom", group: "Lead" },
  { value: "source", label: "Lead source", kind: "choice", group: "Where it came from" },
  { value: "integration", label: "Integration / Facebook page", kind: "choice", group: "Where it came from" },
  { value: "fb_form", label: "Facebook / Instagram form", kind: "choice", group: "Where it came from" },
  { value: "platform", label: "Facebook or Instagram", kind: "choice", group: "Where it came from" },
  { value: "campaign", label: "Ad campaign name", kind: "text", group: "Where it came from", hint: "Any of these words in the campaign name" },
  { value: "ad", label: "Ad or ad set name", kind: "text", group: "Where it came from" },
  { value: "weekday", label: "Day of the week", kind: "choice", group: "When it arrives" },
  { value: "time", label: "Time of day", kind: "time", group: "When it arrives", hint: "India time" },
];

export const FIELD_KIND = Object.fromEntries(CONDITION_FIELDS.map((f) => [f.value, f.kind])) as Record<ConditionField, FieldKind>;

export const WEEKDAYS: { value: string; label: string }[] = [
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
  { value: "7", label: "Sunday" },
];

export const BHK_VALUES: { value: string; label: string }[] = [
  { value: "1", label: "1 BHK" },
  { value: "2", label: "2 BHK" },
  { value: "3", label: "3 BHK" },
  { value: "4", label: "4 BHK" },
  { value: "5", label: "5+ BHK" },
];

export const PLATFORMS: { value: string; label: string }[] = [
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
];

const FIELDS = new Set(CONDITION_FIELDS.map((f) => f.value));
const OPS = new Set<ConditionOp>(["in", "not_in", "contains", "not_contains", "between"]);
export const MAX_CONDITIONS = 20;

/** Cleans a condition list from a form or the database; drops anything malformed. */
export function cleanConditions(raw: unknown): RuleCondition[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: RuleCondition[] = [];
  for (const c of list.slice(0, MAX_CONDITIONS)) {
    if (!c || typeof c !== "object") continue;
    const field = (c as { field?: unknown }).field as ConditionField;
    if (!FIELDS.has(field)) continue;
    const kind = FIELD_KIND[field];
    let op = (c as { op?: unknown }).op as ConditionOp;
    if (!OPS.has(op)) op = kind === "text" ? "contains" : kind === "range" || kind === "time" ? "between" : "in";
    const values = Array.isArray((c as { values?: unknown }).values)
      ? ((c as { values: unknown[] }).values.map((v) => String(v ?? "").trim().slice(0, 120)).filter(Boolean).slice(0, 100) as string[])
      : [];
    const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));
    const cond: RuleCondition = { field, op, values };
    if (kind === "range") {
      cond.op = "between";
      cond.min = num((c as { min?: unknown }).min);
      cond.max = num((c as { max?: unknown }).max);
      if (cond.min === null && cond.max === null) continue;
    } else if (kind === "time") {
      cond.op = "between";
      const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (values.length !== 2 || !hhmm.test(values[0]) || !hhmm.test(values[1])) continue;
    } else if (kind === "text") {
      if (op !== "contains" && op !== "not_contains") cond.op = "contains";
      if (!values.length) continue;
    } else if (kind === "custom") {
      const key = String((c as { key?: unknown }).key ?? "").trim();
      if (!/^[a-z0-9_]{1,60}$/.test(key) || !values.length) continue;
      cond.key = key;
      if (op !== "in" && op !== "not_in" && op !== "contains") cond.op = "in";
    } else {
      if (op !== "in" && op !== "not_in") cond.op = "in";
      if (!values.length) continue;
    }
    out.push(cond);
  }
  return out;
}
