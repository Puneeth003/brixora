import "server-only";
import { db } from "./db";
import { deskForClientType, deskForListingType, type Desk } from "./desks";
import { CATEGORY_OF_TYPE, type PropertyCategory, type RuleCondition } from "./routing-types";
import type { ClientType, ListingType } from "./types";

// Lead routing helpers (assign-rules.ts uses them):
//   * leadContext(): everything a rule condition can look at, for one lead;
//   * conditionsHold(): all of a rule's conditions against that context;
//   * availability: who is on duty, on leave, switched off or at their lead cap.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** India-time parts of a moment: ISO weekday (1 = Monday) and minutes since midnight. */
export function istParts(at = new Date()) {
  const d = new Date(at.getTime() + IST_OFFSET_MS);
  const weekday = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  return { weekday, minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/** Start of today in India time, as a UTC Date. */
export function istMidnight(at = new Date()) {
  const d = new Date(at.getTime() + IST_OFFSET_MS);
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - IST_OFFSET_MS);
}

const toMinutes = (hhmm: string | null | undefined) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** True when `minutes` is inside [start, end); an overnight window (22:00–06:00) wraps. */
export function inWindow(minutes: number, start: number, end: number) {
  if (start === end) return true;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

// ---------------------------------------------------------------------------
// Lead context
// ---------------------------------------------------------------------------

export type SourceMeta = { form_id?: string; form_name?: string; campaign?: string; adset?: string; ad?: string; platform?: string };

export type LeadContext = {
  desk: Desk;
  clientType: ClientType;
  listingType: ListingType | null;
  category: PropertyCategory | null;
  propertyTypes: string[];
  bedrooms: number | null;
  budget: number | null;
  localities: string;
  source: string;
  integrationId: number | null;
  meta: SourceMeta;
  tags: string[];
  custom: Record<string, unknown>;
  now: Date;
};

type ContextRow = {
  id: string;
  type: ClientType;
  desk: Desk | null;
  source: string;
  integration_id: number | null;
  listing_type: ListingType | null;
  property_types: string[] | string | null;
  property_category: PropertyCategory | null;
  localities: string | null;
  bedrooms: number | null;
  budget_min: number | null;
  budget_max: number | null;
  custom_json: Record<string, unknown> | string | null;
  source_meta: SourceMeta | string | null;
  p_listing_type: ListingType | null;
  p_type: string | null;
  p_locality: string | null;
  p_price: number | null;
};

const parse = <T>(v: T | string | null): T | null => {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
};

/** The category from the lead's own field, its wanted property types, or the listing it asked about. */
export function categoryOf(own: PropertyCategory | null, types: string[], listingPropertyType: string | null): PropertyCategory | null {
  if (own) return own;
  const cats = new Set(types.map((t) => CATEGORY_OF_TYPE[t]).filter(Boolean));
  if (cats.size === 1) return [...cats][0];
  if (cats.has("commercial")) return "commercial";
  if (cats.has("residential")) return "residential";
  return listingPropertyType ? (CATEGORY_OF_TYPE[listingPropertyType] ?? null) : null;
}

export async function leadContext(clientId: string, desk: Desk, now = new Date()): Promise<LeadContext | null> {
  const c = await db.one<ContextRow>(
    `SELECT c.id, c.type, c.desk, c.source, c.integration_id, c.listing_type, c.property_types, c.property_category, c.localities,
            c.bedrooms, c.budget_min, c.budget_max, c.custom_json, c.source_meta,
            p.listing_type AS p_listing_type, p.property_type AS p_type, p.locality AS p_locality, p.price AS p_price
       FROM clients c LEFT JOIN properties p ON p.id = c.property_id WHERE c.id = ?`,
    [clientId],
  );
  if (!c) return null;
  const tags = await db.all<{ tag_id: number }>("SELECT tag_id FROM client_tags WHERE client_id = ?", [clientId]).catch(() => []);
  const types = (parse<string[]>(c.property_types) ?? []).filter((t) => typeof t === "string");
  const allTypes = c.p_type && !types.includes(c.p_type) ? [...types, c.p_type] : types;
  const listingType: ListingType | null = c.listing_type ?? c.p_listing_type ?? (desk === "rent" ? "rent" : desk ? "sale" : null);
  return {
    desk,
    clientType: c.type,
    listingType,
    category: categoryOf(c.property_category, types, c.p_type),
    propertyTypes: allTypes,
    bedrooms: c.bedrooms !== null ? Number(c.bedrooms) : null,
    budget: c.budget_max ? Number(c.budget_max) : c.budget_min ? Number(c.budget_min) : c.p_price ? Number(c.p_price) : null,
    localities: [c.localities, c.p_locality].filter(Boolean).join(", ").toLowerCase(),
    source: (c.source ?? "").toLowerCase(),
    integrationId: c.integration_id !== null ? Number(c.integration_id) : null,
    meta: parse<SourceMeta>(c.source_meta) ?? {},
    tags: tags.map((t) => String(t.tag_id)),
    custom: parse<Record<string, unknown>>(c.custom_json) ?? {},
    now,
  };
}

/** A sample context for the "who gets the next lead" preview. */
export function sampleContext(p: { desk: Desk; clientType?: ClientType | null; source?: string; integrationId?: number | null; category?: PropertyCategory | null; formId?: string | null }): LeadContext {
  const clientType = p.clientType ?? (p.desk === "rent" ? "tenant" : p.desk === "sale" ? "seller" : "buyer");
  return {
    desk: p.desk,
    clientType,
    listingType: p.desk === "rent" ? "rent" : "sale",
    category: p.category ?? null,
    propertyTypes: [],
    bedrooms: null,
    budget: null,
    localities: "",
    source: (p.source ?? "").toLowerCase(),
    integrationId: p.integrationId ?? null,
    meta: p.formId ? { form_id: p.formId } : {},
    tags: [],
    custom: {},
    now: new Date(),
  };
}

const words = (values: string[]) => values.map((v) => v.toLowerCase().trim()).filter(Boolean);
const containsAny = (hay: string, values: string[]) => words(values).some((w) => hay.includes(w));

/** Why a condition fails, or null when it holds. */
export function conditionFails(c: RuleCondition, ctx: LeadContext): string | null {
  const set = new Set(c.values);
  const pick = (have: string | null | undefined, label: string) => {
    const hit = have != null && set.has(have);
    if (c.op === "not_in") return hit ? `${label} is excluded` : null;
    return hit ? null : `${label} doesn't match`;
  };
  const pickMany = (have: string[], label: string) => {
    const hit = have.some((h) => set.has(h));
    if (c.op === "not_in") return hit ? `${label} is excluded` : null;
    return hit ? null : `${label} doesn't match`;
  };
  const text = (have: string, label: string) => {
    const hit = containsAny(have.toLowerCase(), c.values);
    if (c.op === "not_contains") return hit ? `${label} has an excluded word` : null;
    return hit ? null : `${label} doesn't match`;
  };
  switch (c.field) {
    case "desk":
      return pick(ctx.desk, "desk");
    case "client_type":
      return pick(ctx.clientType, "client type");
    case "listing_type":
      return pick(ctx.listingType, "buy / rent");
    case "category":
      return pick(ctx.category, "property category");
    case "property_type":
      return pickMany(ctx.propertyTypes, "property type");
    case "bedrooms":
      return pick(ctx.bedrooms === null ? null : String(Math.min(5, ctx.bedrooms)), "BHK");
    case "budget": {
      if (ctx.budget === null) return "the lead has no budget";
      if (c.min != null && ctx.budget < c.min) return "budget is below the range";
      if (c.max != null && ctx.budget > c.max) return "budget is above the range";
      return null;
    }
    case "locality":
      return text(ctx.localities, "area");
    case "source":
      return pick(ctx.source, "source");
    case "integration":
      return pick(ctx.integrationId === null ? null : String(ctx.integrationId), "integration");
    case "fb_form":
      return pick(ctx.meta.form_id ?? null, "form");
    case "platform":
      return pick(ctx.meta.platform ?? null, "platform");
    case "campaign":
      return text(ctx.meta.campaign ?? "", "campaign");
    case "ad":
      return text(`${ctx.meta.ad ?? ""} ${ctx.meta.adset ?? ""}`, "ad");
    case "tag":
      return pickMany(ctx.tags, "tag");
    case "custom": {
      const raw = ctx.custom[c.key ?? ""];
      const have = raw === null || raw === undefined ? "" : String(raw).toLowerCase();
      if (c.op === "contains") return have && containsAny(have, c.values) ? null : "custom field doesn't match";
      const hit = have !== "" && words(c.values).includes(have);
      if (c.op === "not_in") return hit ? "custom field is excluded" : null;
      return hit ? null : "custom field doesn't match";
    }
    case "weekday":
      return pick(String(istParts(ctx.now).weekday), "day");
    case "time": {
      const start = toMinutes(c.values[0]);
      const end = toMinutes(c.values[1]);
      if (start === null || end === null) return null;
      return inWindow(istParts(ctx.now).minutes, start, end) ? null : "outside the time window";
    }
  }
  return null;
}

/** The first failing condition's reason, or null when all hold. */
export function conditionsHold(list: RuleCondition[], ctx: LeadContext): string | null {
  for (const c of list) {
    const why = conditionFails(c, ctx);
    if (why) return why;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Availability
// ---------------------------------------------------------------------------

export type AvailabilityRow = {
  user_id: string;
  accepts_leads: number | boolean;
  work_days: string;
  work_start: string | null;
  work_end: string | null;
  away_from: string | null;
  away_until: string | null;
  away_note: string | null;
  daily_cap: number | null;
  open_cap: number | null;
};

export type Availability = {
  /** Switched off for new leads, or on leave right now. */
  blocked: string | null;
  /** Outside their working days / hours. */
  offDuty: boolean;
  /** At their daily or open-lead cap. */
  capped: string | null;
};

/** Each person's state now. People without a row are always available (no caps). */
export async function availabilityFor(userIds: string[], now = new Date()): Promise<Map<string, Availability>> {
  const out = new Map<string, Availability>();
  const ids = [...new Set(userIds)];
  if (!ids.length) return out;
  const [rows, today, open] = await Promise.all([
    db.all<AvailabilityRow>("SELECT * FROM staff_availability WHERE user_id IN (?)", [ids]).catch(() => [] as AvailabilityRow[]),
    db
      .all<{ user_id: string; n: number }>(
        "SELECT user_id, COUNT(*) AS n FROM lead_routing_log WHERE user_id IN (?) AND created_at >= ? AND how <> 'shared' GROUP BY user_id",
        [ids, istMidnight(now)],
      )
      .catch(() => []),
    db
      .all<{ user_id: string; n: number }>(
        "SELECT assigned_to AS user_id, COUNT(*) AS n FROM clients WHERE assigned_to IN (?) AND status NOT IN ('won', 'lost') AND deleted_at IS NULL GROUP BY assigned_to",
        [ids],
      )
      .catch(() => []),
  ]);
  const { weekday, minutes } = istParts(now);
  const t = now.getTime();
  for (const id of ids) {
    const r = rows.find((x) => x.user_id === id);
    if (!r) {
      out.set(id, { blocked: null, offDuty: false, capped: null });
      continue;
    }
    let blocked: string | null = null;
    if (!Number(r.accepts_leads)) blocked = "not taking new leads";
    const from = r.away_from ? new Date(r.away_from).getTime() : null;
    const until = r.away_until ? new Date(r.away_until).getTime() : null;
    if (!blocked && (from !== null || until !== null) && (from === null || from <= t) && (until === null || t < until)) blocked = r.away_note ? `on leave (${r.away_note})` : "on leave";
    const days = new Set(String(r.work_days ?? "").split(",").map((d) => d.trim()).filter(Boolean));
    const start = toMinutes(r.work_start);
    const end = toMinutes(r.work_end);
    const offDuty = (days.size > 0 && !days.has(String(weekday))) || (start !== null && end !== null && !inWindow(minutes, start, end));
    let capped: string | null = null;
    const nToday = Number(today.find((x) => x.user_id === id)?.n ?? 0);
    const nOpen = Number(open.find((x) => x.user_id === id)?.n ?? 0);
    if (r.daily_cap != null && nToday >= Number(r.daily_cap)) capped = `had ${nToday} leads today (cap ${r.daily_cap})`;
    else if (r.open_cap != null && nOpen >= Number(r.open_cap)) capped = `holds ${nOpen} open leads (cap ${r.open_cap})`;
    out.set(id, { blocked, offDuty, capped });
  }
  return out;
}

/** Keeps the people who can take a lead now under the rule's checks. */
export function availableNow<T extends { id: string }>(people: T[], avail: Map<string, Availability>, opts: { onDuty: boolean; caps: boolean }) {
  return people.filter((p) => {
    const a = avail.get(p.id);
    if (!a) return true;
    if (a.blocked) return false;
    if (opts.onDuty && a.offDuty) return false;
    if (opts.caps && a.capped) return false;
    return true;
  });
}

/** The desk a lead belongs to when it has none yet (mirrors assign.ts). */
export function deskOf(type: ClientType, listingType: ListingType | null, propertyListingType: ListingType | null): Desk {
  if (propertyListingType && type !== "seller" && type !== "landlord") return deskForListingType(propertyListingType, "seeker");
  return deskForClientType(type, listingType);
}
