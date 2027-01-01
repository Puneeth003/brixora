import type { Desk } from "./desks";
import type { ClientType, CustomFieldValue, LeadCustomField, ListingType, PropertyType } from "./types";

// Facebook / Instagram Lead Ads: turns a lead's form answers (Graph API field_data) into a
// CRM lead. Pure functions, no server imports, so the mapping can be checked on its own.
//
// Meta's standard questions arrive with fixed keys (full_name, first_name, last_name,
// phone_number, email, city…); custom questions arrive keyed by their question text,
// lower-cased with underscores ("what_is_your_budget?"). Recognised real-estate answers
// (budget, BHK, property type, locality, buy / rent) fill the lead's requirement; answers
// whose key or label matches a custom lead field fill that field; everything goes on the
// timeline so nothing the person typed is lost.

export type FbFieldData = { name?: string; values?: unknown[] }[];

export type FbMappedLead = {
  name: string;
  phone: string;
  email: string | null;
  type: ClientType;
  listingType: ListingType;
  propertyTypes: PropertyType[];
  localities: string | null;
  bedrooms: number | null;
  budgetMin: number | null;
  budgetMax: number | null;
  customFields: Record<string, CustomFieldValue>;
  /** Every non-contact answer, as [question, answer]. */
  answers: [string, string][];
};

/** Lower-case, underscores, no punctuation at the ends: "What's your budget?" → "whats_your_budget". */
export function answerKey(s: string) {
  return s
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** "what_is_your_budget?" → "What is your budget". */
export function questionLabel(key: string) {
  const s = key.replace(/[_\s]+/g, " ").replace(/[?:.\s]+$/, "").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "Answer";
}

function firstValue(v: unknown[] | undefined) {
  if (!Array.isArray(v)) return "";
  return v
    .map((x) => (x == null ? "" : String(x).trim()))
    .filter(Boolean)
    .join(", ")
    .slice(0, 1000);
}

const CONTACT_KEYS = new Set(["full_name", "name", "first_name", "last_name", "phone_number", "phone", "mobile", "mobile_number", "whatsapp_number", "email", "email_address", "work_email"]);

const UNIT: Record<string, number> = { cr: 1e7, crore: 1e7, crores: 1e7, l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, k: 1e3, thousand: 1e3 };

/** Rupee amounts in an answer: "50L - 75L", "1.2 crore", "Under 25k", "₹40,00,000". */
export function parseBudget(raw: string): { min: number | null; max: number | null } {
  const s = raw.toLowerCase().replace(/,/g, "").replace(/₹|rs\.?|inr/g, " ");
  const re = /(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lac|l|thousand|k)?\b/g;
  const found: { n: number; unit: number | null }[] = [];
  for (const m of s.matchAll(re)) found.push({ n: Number(m[1]), unit: m[2] ? UNIT[m[2]] : null });
  if (!found.length) return { min: null, max: null };
  // "50 - 75 lakh": the unit of the second number applies to the first.
  const lastUnit = [...found].reverse().find((f) => f.unit)?.unit ?? null;
  const amounts = found
    .slice(0, 2)
    .map((f) => Math.round(f.n * (f.unit ?? lastUnit ?? 1)))
    .filter((n) => n >= 1000 && n <= 1e11);
  if (!amounts.length) return { min: null, max: null };
  if (amounts.length === 2) return { min: Math.min(...amounts), max: Math.max(...amounts) };
  if (/\b(above|over|more than|min|minimum|from|at least|\+)/.test(s) || /\d\s*\+/.test(s)) return { min: amounts[0], max: null };
  return { min: null, max: amounts[0] };
}

const TYPE_WORDS: [RegExp, PropertyType][] = [
  [/\b(apartment|flat|condo)s?\b/, "apartment"],
  [/\bvillas?\b/, "villa"],
  [/\b(independent|individual)\s*house|\bhouses?\b|\bbungalow/, "independent_house"],
  [/\b(plot|land|site)s?\b/, "plot"],
  [/\boffices?\b/, "office"],
  [/\b(shop|showroom|retail)s?\b/, "shop"],
  [/\b(warehouse|godown)s?\b/, "warehouse"],
  [/\bcommercial\b/, "commercial"],
];

export function parsePropertyTypes(raw: string): PropertyType[] {
  const s = raw.toLowerCase();
  const out: PropertyType[] = [];
  for (const [re, t] of TYPE_WORDS) if (re.test(s) && !out.includes(t)) out.push(t);
  return out.slice(0, 4);
}

export function parseBedrooms(raw: string, keyHintsBedrooms: boolean): number | null {
  const s = raw.toLowerCase();
  const m = s.match(/(\d)\s*(?:bhk|bed|bedroom|bedrooms|br)\b/) ?? (keyHintsBedrooms ? s.match(/^\s*(\d)\b/) : null);
  if (m) {
    const n = Number(m[1]);
    return n >= 1 && n <= 10 ? n : null;
  }
  if (/\b1\s*rk\b|\bstudio\b/.test(s)) return 1;
  return null;
}

/** What the person wants, from an answer like "Buy" / "Rent" / "Sell my property". */
export function parseIntent(raw: string): ClientType | null {
  const s = raw.toLowerCase();
  if (/\b(let out|lease out|rent out|landlord|give (it )?on rent)\b/.test(s)) return "landlord";
  if (/\b(sell|selling|sale of my)\b/.test(s)) return "seller";
  if (/\binvest/.test(s)) return "investor";
  if (/\b(rent|renting|rental|lease|tenant|pg)\b/.test(s)) return "tenant";
  if (/\b(buy|buying|purchase|own)\b/.test(s)) return "buyer";
  return null;
}

function defaultTypeForDesk(desk: Desk | null): ClientType {
  return desk === "sale" ? "seller" : desk === "rent" ? "tenant" : "buyer";
}

/** Whether an inferred type fits a fixed desk (a rent campaign can bring landlords too). */
function typeFitsDesk(type: ClientType, desk: Desk | null) {
  if (!desk) return true;
  if (desk === "sale") return type === "seller";
  if (desk === "rent") return type === "tenant" || type === "landlord";
  return type === "buyer" || type === "investor";
}

function coerceField(field: LeadCustomField, raw: string): CustomFieldValue | undefined {
  switch (field.field_type) {
    case "number": {
      const n = Number(raw.replace(/[,₹\s]/g, ""));
      return Number.isFinite(n) ? n : undefined;
    }
    case "checkbox":
      return /^(yes|y|true|1|agree|i agree|ok)$/i.test(raw.trim()) ? true : /^(no|n|false|0)$/i.test(raw.trim()) ? false : undefined;
    case "select": {
      const hit = (field.options_json ?? []).find((o) => o.toLowerCase() === raw.trim().toLowerCase());
      return hit ?? undefined;
    }
    case "date": {
      const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/) ?? null;
      if (m) return `${m[1]}-${m[2]}-${m[3]}`;
      const d = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
      return d ? `${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}` : undefined;
    }
    default:
      return raw.slice(0, field.field_type === "textarea" ? 2000 : 255);
  }
}

/**
 * Maps a lead's field_data. `phone` is returned as typed (the CRM normalises it and rejects
 * numbers that aren't Indian mobiles). `type` / `desk` are the integration's fixed values.
 */
/**
 * opts.type is the integration's default client type; opts.formType / formListing come from
 * the form's profile (Automations → Lead routing → Facebook forms). What the person answered
 * wins, then the form's setting, then the integration's, then the desk's default.
 */
export function mapFbLead(
  fieldData: FbFieldData,
  opts: { type: ClientType | null; desk: Desk | null; fields: LeadCustomField[]; formType?: ClientType | null; formListing?: ListingType | null },
): FbMappedLead {
  const raw = new Map<string, string>();
  for (const f of fieldData ?? []) {
    const key = answerKey(String(f?.name ?? ""));
    const value = firstValue(f?.values);
    if (key && value && !raw.has(key)) raw.set(key, value);
  }
  const get = (...keys: string[]) => keys.map((k) => raw.get(k)).find(Boolean) ?? "";

  const name =
    get("full_name", "name") ||
    [get("first_name"), get("last_name")]
      .filter(Boolean)
      .join(" ")
      .trim();
  const phone = get("phone_number", "phone", "mobile", "mobile_number", "whatsapp_number");
  const email = get("email", "email_address", "work_email") || null;

  let propertyTypes: PropertyType[] = [];
  let bedrooms: number | null = null;
  let budgetMin: number | null = null;
  let budgetMax: number | null = null;
  const localities: string[] = [];
  let intent: ClientType | null = null;
  const customFields: Record<string, CustomFieldValue> = {};
  const answers: [string, string][] = [];

  const fieldByKey = new Map<string, LeadCustomField>();
  for (const f of opts.fields) {
    fieldByKey.set(answerKey(f.field_key), f);
    fieldByKey.set(answerKey(f.label), f);
  }

  for (const [key, value] of raw) {
    if (CONTACT_KEYS.has(key)) continue;
    answers.push([questionLabel(key), value]);

    const field = fieldByKey.get(key);
    if (field && customFields[field.field_key] === undefined) {
      const v = coerceField(field, value);
      if (v !== undefined && v !== "") customFields[field.field_key] = v;
    }

    if (/budget|price|afford|range/.test(key) && budgetMin == null && budgetMax == null) {
      const b = parseBudget(value);
      budgetMin = b.min;
      budgetMax = b.max;
    }
    bedrooms ??= parseBedrooms(value, /bhk|bedroom|configuration/.test(key));
    if (/property|type|looking|interest|configuration/.test(key) && !propertyTypes.length) propertyTypes = parsePropertyTypes(value);
    if (/locality|location|area|neighbourhood|neighborhood|preferred_place|where/.test(key) && localities.length < 5) {
      for (const l of value.split(/[,/;]|\band\b/)) {
        const t = l.trim().replace(/\s+/g, " ");
        if (t.length >= 2 && localities.length < 5 && !localities.includes(t)) localities.push(t);
      }
    }
    if (/buy|rent|sell|purpose|intent|looking|interest|want/.test(key)) intent ??= parseIntent(value);
  }

  let type: ClientType;
  if (intent && typeFitsDesk(intent, opts.desk)) type = intent;
  else if (opts.formType && typeFitsDesk(opts.formType, opts.desk)) type = opts.formType;
  else if (opts.formListing === "rent" && typeFitsDesk("tenant", opts.desk)) type = "tenant";
  else if (opts.type) type = opts.type;
  else type = defaultTypeForDesk(opts.desk);

  const listingType: ListingType = opts.desk === "rent" || type === "tenant" || type === "landlord" ? "rent" : "sale";

  return {
    name: name.slice(0, 120),
    phone,
    email,
    type,
    listingType,
    propertyTypes,
    localities: localities.length ? localities.join(", ").slice(0, 255) : null,
    bedrooms,
    budgetMin,
    budgetMax,
    customFields,
    answers,
  };
}

/** The timeline / notes text for a lead: where it came from, then every answer. */
export function leadMessage(head: string, answers: [string, string][]) {
  const lines = [head, ...answers.map(([q, a]) => `${q}: ${a}`)];
  return lines.join("\n").slice(0, 4000);
}
