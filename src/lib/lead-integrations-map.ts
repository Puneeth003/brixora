import { normalizeIndianPhone } from "./format";
import type { ClientType, ListingType, PropertyType } from "./types";

// Turns whatever a property portal, website form or Zapier sends into a lead (the inbound
// webhook, /api/leads/inbound/[token]). No database here, so it can be tested on its own.
//
// Field names are matched loosely: "Full Name", "full_name", "fullName" and "FULLNAME" are
// the same key. Nested objects ({ lead: {…} }) and Facebook-style answer lists
// ([{ name, values }] / [{ key, value }]) are flattened first. Anything not recognised is
// kept as "other details" on the lead's timeline, minus anything that looks like a secret.

export type InboundPayload = Record<string, unknown>;

export type MappedLead = {
  name: string | null;
  /** 91XXXXXXXXXX, or null when no valid Indian mobile number was sent. */
  phone: string | null;
  /** What was sent in the phone field, for the error message and log (masked there). */
  rawPhone: string | null;
  email: string | null;
  message: string | null;
  budgetMin: number | null;
  budgetMax: number | null;
  /** The budget as it was written ("40-50 lakh"), for the timeline. */
  budgetText: string | null;
  localities: string | null;
  propertyTypes: PropertyType[];
  bedrooms: number | null;
  listingType: ListingType | null;
  clientType: ClientType | null;
  /** A listing reference like BRX-2026-0038 (looked up by the route). */
  listingRef: string | null;
  /** The sender's own lead id, for skipping repeat deliveries. */
  externalId: string | null;
  /** "source" / "utm_source" / "portal" as sent; used only if it names a known lead source. */
  sourceHint: string | null;
  /** Other answers, [label, value], secrets removed. */
  extras: [string, string][];
  /** Every flattened field by loose key, for custom-field matching. */
  fields: Record<string, string>;
};

/** What a payload maps to (test deliveries and the "Try a payload" box). */
export type LeadPreview = {
  name: string | null;
  phone: string | null;
  email: string | null;
  source: string;
  type: string | null;
  listingType: ListingType | null;
  propertyTypes: string[];
  bedrooms: number | null;
  budgetMin: number | null;
  budgetMax: number | null;
  localities: string | null;
  listing: string | null;
  externalId: string | null;
  timeline: string;
};

const MAX_VALUE = 1000;
const MAX_EXTRAS = 25;

/** "Full Name" / "full_name" / "fullName" → "fullname". */
export const looseKey = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Keys whose values never reach the timeline or the deliveries log. */
const SECRET_KEY = /token|secret|password|passwd|pwd|signature|apikey|accesskey|authorization|auth|otp|hash|cookie|session|captcha|recaptcha|nonce/;
export const isSecretKey = (key: string) => SECRET_KEY.test(looseKey(key));

function scalar(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v.trim() ? v.trim().slice(0, MAX_VALUE) : null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return v ? "yes" : "no";
  return null;
}

/** Keys too generic to trust inside a nested object (see flattenPayload). */
const GENERIC_KEYS = new Set(["name", "id"]);

/**
 * Flattens the payload into [original key, value] pairs. Nested objects are walked
 * (3 levels); arrays of answers ({ name, values } / { key, value } / { question, answer })
 * become pairs; arrays of plain values are joined.
 */
export function flattenPayload(payload: unknown): [string, string][] {
  const out: [string, string][] = [];
  const seen = new Set<string>();
  const push = (key: string, value: string | null) => {
    const lk = looseKey(key);
    if (!lk || value === null || seen.has(lk)) return;
    seen.add(lk);
    out.push([key, value]);
  };
  const answerPair = (o: Record<string, unknown>): [string, string | null] | null => {
    const k = scalar(o.name) ?? scalar(o.key) ?? scalar(o.field) ?? scalar(o.label) ?? scalar(o.question) ?? scalar(o.title);
    if (!k) return null;
    const raw = o.values ?? o.value ?? o.answer ?? o.answers;
    const v = Array.isArray(raw) ? raw.map(scalar).filter(Boolean).join(", ") || null : scalar(raw);
    return [k, v];
  };
  const walk = (value: unknown, key: string, depth: number) => {
    if (depth > 3 || out.length > 200) return;
    if (Array.isArray(value)) {
      if (value.every((x) => x && typeof x === "object" && !Array.isArray(x) && answerPair(x as Record<string, unknown>))) {
        for (const x of value) {
          const pair = answerPair(x as Record<string, unknown>);
          if (pair) push(pair[0], pair[1]);
        }
      } else if (value.every((x) => scalar(x) !== null)) {
        if (key) push(key, value.map(scalar).join(", ").slice(0, MAX_VALUE));
      } else {
        for (const x of value.slice(0, 5)) walk(x, key, depth + 1);
      }
      return;
    }
    if (value && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>);
      // A nested object's plain "name" / "id" (a project, property or form) is not the
      // person's, unless that object also holds a phone: keep it as "property name" etc.
      const personal = depth === 0 || entries.some(([k]) => /phone|mobile|whatsapp|contact/.test(looseKey(k)));
      const label = (k: string) => (!personal && GENERIC_KEYS.has(looseKey(k)) ? `${key} ${k}`.trim() : k);
      // This level's own values first, so top-level fields beat nested ones.
      for (const [k, v] of entries) if (!v || typeof v !== "object") walk(v, label(k), depth + 1);
      for (const [k, v] of entries) if (v && typeof v === "object") walk(v, k, depth + 1);
      return;
    }
    if (key) push(key, scalar(value));
  };
  walk(payload, "", 0);
  return out;
}

// Loose keys per lead field, best first.
const KEYS = {
  name: ["name", "fullname", "contactname", "leadname", "customername", "clientname", "buyername", "yourname", "username", "displayname", "personname"],
  firstName: ["firstname", "fname", "givenname"],
  lastName: ["lastname", "lname", "surname", "familyname"],
  phone: ["phone", "phonenumber", "phoneno", "mobile", "mobilenumber", "mobileno", "contact", "contactnumber", "contactno", "contactphone", "tel", "telephone", "cell", "cellphone", "whatsapp", "whatsappnumber", "whatsappno", "primaryphone", "leadphone", "customerphone", "buyerphone", "leadmobile", "customermobile"],
  countryCode: ["countrycode", "isd", "isdcode", "dialcode", "phonecountrycode"],
  email: ["email", "emailaddress", "emailid", "mail", "leademail", "customeremail", "buyeremail", "contactemail"],
  message: ["message", "requirement", "requirements", "enquiry", "inquiry", "query", "comments", "comment", "notes", "note", "remarks", "description", "details", "yourmessage", "leadmessage", "additionalinfo", "additionalinformation"],
  budget: ["budget", "budgetrange", "pricerange", "price", "expectedprice", "expectedbudget", "yourbudget", "rentbudget", "maxprice", "budgetupto"],
  budgetMin: ["budgetmin", "minbudget", "minprice", "pricemin", "budgetfrom"],
  budgetMax: ["budgetmax", "maxbudget", "pricemax", "budgetto"],
  locality: ["locality", "localities", "location", "area", "preferredlocation", "preferredlocality", "preferredarea", "neighbourhood", "neighborhood", "sublocality", "projectlocation", "locationpreference"],
  propertyType: ["propertytype", "propertycategory", "category", "unittype", "propertysubtype", "typeofproperty", "lookingforproperty", "proptype"],
  bedrooms: ["bedrooms", "bhk", "beds", "bedroom", "configuration", "config", "noofbedrooms", "numberofbedrooms", "rooms"],
  purpose: ["purpose", "intent", "lookingfor", "listingtype", "transactiontype", "requirementtype", "leadtype", "enquirytype", "inquirytype", "for", "want", "iwantto", "dealtype"],
  listingRef: ["propertyref", "propertyreference", "listingref", "listingreference", "referenceno", "referencenumber", "refno", "reference", "propertycode", "listingcode", "propertyid", "listingid", "propid", "brixoraref"],
  externalId: ["leadid", "enquiryid", "inquiryid", "externalid", "submissionid", "responseid", "entryid", "leadgenid", "eventid", "requestid", "id"],
  source: ["source", "leadsource", "utmsource", "channel", "portal", "platform", "medium", "sourcename"],
};

/** Every key the mapper uses itself (not repeated under "other details"). */
const USED = new Set(Object.values(KEYS).flat());
/** Also not repeated: the integration's own meta fields. */
const IGNORED = new Set(["test", "dryrun", "city", "state", "country", "pincode", "zip", "zipcode", "utmmedium", "utmcampaign", "utmterm", "utmcontent", "formid", "formname", "pageurl", "url", "referrer", "useragent", "ip", "ipaddress", "timestamp", "createdat", "createdtime", "submittedat", "date", "time"]);

function pick(fields: Record<string, string>, keys: string[]) {
  for (const k of keys) if (fields[k]) return fields[k];
  return null;
}

/** "+91 98450-12345", "0091 9845012345", "919845012345", "098450 12345" → 919845012345. */
export function normalizeLeadPhone(raw: string | null, countryCode?: string | null): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  // "+91", "91", "091" and "0091" are all India.
  const cc = (countryCode ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (cc && cc !== "91" && digits.length === 10) return null; // another country's number
  return normalizeIndianPhone(digits);
}

const UNIT: [RegExp, number][] = [
  [/^(cr|crs|crore|crores)$/, 10_000_000],
  [/^(l|lac|lacs|lakh|lakhs|lk)$/, 100_000],
  [/^(k|thousand|thousands)$/, 1_000],
];

/**
 * Indian amounts: "45 lakh", "1.2 Cr", "50L", "₹45,00,000", "25k", "40-50 lakhs",
 * "1 to 1.5 crore". A range gives min and max; one amount is the upper limit.
 * Bare small numbers ("45") have no unit and are ignored.
 */
export function parseBudget(text: string | null): { min: number | null; max: number | null } {
  if (!text) return { min: null, max: null };
  const s = text.toLowerCase().replace(/₹|rs\.?|inr|rupees?/g, " ").replace(/(\d),(?=\d)/g, "$1");
  const unitOf = (word: string | undefined) => UNIT.find(([re]) => re.test(word ?? ""))?.[1] ?? null;
  // A number followed by some other word ("2 BHK", "1200 sqft") is not an amount; "to" / "and"
  // only join a range ("1 to 1.5 crore").
  const parts = [...s.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)?/g)]
    .filter((m) => !m[2] || unitOf(m[2]) !== null || /^(to|and)$/.test(m[2]))
    .slice(0, 2);
  const units = parts.map((m) => unitOf(m[2]));
  // "40-50 lakh": the first number takes the second one's unit, but only when the two are
  // written as a range, right next to each other.
  const lastUnit = units[units.length - 1] ?? null;
  const ranged =
    parts.length === 2 && /^[\s\-–—~/]*$/.test(s.slice((parts[0].index ?? 0) + parts[0][0].length, parts[1].index ?? 0));
  const values = parts
    .map((m, i) => {
      const n = Number(m[1]);
      const unit = units[i] ?? (i < parts.length - 1 && ranged ? lastUnit : null);
      if (unit) return Math.round(n * unit);
      return n >= 1000 ? Math.round(n) : null;
    })
    .filter((n): n is number => n !== null && n > 0 && n < 1e11);
  if (!values.length) return { min: null, max: null };
  if (values.length === 1) return { min: null, max: values[0] };
  const [a, b] = values;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

const TYPE_WORDS: [RegExp, PropertyType][] = [
  [/\b(apartment|apartments|flat|flats|condo|penthouse|studio|\d\s*bhk)\b/, "apartment"],
  [/\b(villa|villas|row\s*house)\b/, "villa"],
  [/\b(independent|house|bungalow|duplex|home)\b/, "independent_house"],
  [/\b(plot|plots|land|site|sites)\b/, "plot"],
  [/\b(commercial|building)\b/, "commercial"],
  [/\b(office|offices|coworking|co-working)\b/, "office"],
  [/\b(shop|shops|showroom|retail)\b/, "shop"],
  [/\b(warehouse|godown|storage)\b/, "warehouse"],
];

export function parsePropertyTypes(text: string | null): PropertyType[] {
  if (!text) return [];
  const s = text.toLowerCase().replace(/[_-]/g, " ");
  const out: PropertyType[] = [];
  for (const [re, type] of TYPE_WORDS) if (re.test(s) && !out.includes(type)) out.push(type);
  // "Independent house" should not also count as a commercial building etc.
  return out.slice(0, 4);
}

export function parseBedrooms(text: string | null): number | null {
  if (!text) return null;
  const m = text.match(/(\d{1,2})\s*(bhk|rk|bed|beds|bedroom|bedrooms|br)\b/i) ?? text.match(/^\s*(\d{1,2})\s*$/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : null;
}

/** What the sender wants: buy / rent / sell / rent out / invest. */
export function parsePurpose(text: string | null): { listingType: ListingType | null; clientType: ClientType | null } {
  if (!text) return { listingType: null, clientType: null };
  const s = text.toLowerCase();
  if (/\b(rent|lease|let)\s*out\b|landlord|owner.*rent/.test(s)) return { listingType: "rent", clientType: "landlord" };
  if (/\b(sell|selling|seller|resale\s*owner)\b/.test(s)) return { listingType: "sale", clientType: "seller" };
  if (/\binvest/.test(s)) return { listingType: "sale", clientType: "investor" };
  if (/\b(rent|rental|lease|tenant|pg|paying\s*guest|to\s*let)\b/.test(s)) return { listingType: "rent", clientType: "tenant" };
  if (/\b(buy|buyer|buying|purchase|sale|resale|new\s*launch)\b/.test(s)) return { listingType: "sale", clientType: "buyer" };
  return { listingType: null, clientType: null };
}

/** A listing reference like BRX-2026-0038 anywhere in the text. */
export function findListingRef(text: string | null): string | null {
  const m = text?.toUpperCase().match(/\b[A-Z]{2,6}-\d{4}-\d{3,6}\b/);
  return m ? m[0] : null;
}

const prettyKey = (k: string) =>
  k
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase())
    .slice(0, 60);

export function mapPayloadToLead(payload: unknown): MappedLead {
  const pairs = flattenPayload(payload);
  const fields: Record<string, string> = {};
  for (const [k, v] of pairs) fields[looseKey(k)] ??= v;

  // Name: full name, else first + last.
  const first = pick(fields, KEYS.firstName);
  const last = pick(fields, KEYS.lastName);
  let name = pick(fields, KEYS.name);
  if (!name && (first || last)) name = [first, last].filter(Boolean).join(" ");
  name = name?.replace(/\s+/g, " ").slice(0, 120) || null;

  // Phone: known keys, else any key that mentions phone / mobile / whatsapp.
  // The first candidate that is a valid number wins ("contact" may hold a name).
  const phoneCandidates = [
    ...KEYS.phone.map((k) => fields[k]),
    ...Object.entries(fields)
      .filter(([k]) => /phone|mobile|whatsapp|contactno/.test(k))
      .map(([, v]) => v),
  ].filter((v): v is string => Boolean(v));
  const countryCode = pick(fields, KEYS.countryCode);
  const rawPhone = phoneCandidates.find((v) => /\d{6}/.test(v.replace(/\D/g, ""))) ?? phoneCandidates[0] ?? null;
  const phone = phoneCandidates.map((v) => normalizeLeadPhone(v, countryCode)).find(Boolean) ?? null;

  const emailRaw = pick(fields, KEYS.email);
  const email = emailRaw && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw.toLowerCase().slice(0, 254) : null;
  const message = pick(fields, KEYS.message);

  const budgetText = pick(fields, KEYS.budget);
  const range = parseBudget(budgetText);
  const explicitMin = parseBudget(pick(fields, KEYS.budgetMin)).max;
  const explicitMax = parseBudget(pick(fields, KEYS.budgetMax)).max;
  let budgetMin = explicitMin ?? range.min;
  let budgetMax = explicitMax ?? range.max;
  if (budgetMin && budgetMax && budgetMin > budgetMax) [budgetMin, budgetMax] = [budgetMax, budgetMin];

  const typeText = pick(fields, KEYS.propertyType);
  const bedText = pick(fields, KEYS.bedrooms);
  // "2 BHK" in the message is a reliable hint; other words in free text are not.
  const bhkInText = (s: string | null) => s?.match(/\b\d{1,2}\s*(bhk|rk)\b/i)?.[0] ?? null;
  const propertyTypes = [typeText, bedText, bhkInText(message)].map(parsePropertyTypes).find((t) => t.length) ?? [];
  const bedrooms = parseBedrooms(bedText) ?? parseBedrooms(bhkInText(typeText)) ?? parseBedrooms(bhkInText(message));

  const purposeText = pick(fields, KEYS.purpose);
  let purpose = parsePurpose(purposeText);
  if (!purpose.listingType && !purpose.clientType) purpose = parsePurpose(typeText);

  const listingRef = findListingRef(pick(fields, KEYS.listingRef)) ?? findListingRef(message) ?? pick(fields, KEYS.listingRef)?.slice(0, 40) ?? null;

  const ext = pick(fields, KEYS.externalId);
  const externalId = ext && /^[\x21-\x7e]{1,80}$/.test(ext) ? ext : null;

  const localities = pick(fields, KEYS.locality)?.slice(0, 255) ?? null;

  const extras: [string, string][] = [];
  for (const [k, v] of pairs) {
    const lk = looseKey(k);
    if (USED.has(lk) || IGNORED.has(lk) || isSecretKey(k)) continue;
    if (extras.length >= MAX_EXTRAS) break;
    extras.push([prettyKey(k), v.slice(0, 300)]);
  }
  // City is useful context, but not a locality.
  const city = fields.city;
  if (city && extras.length < MAX_EXTRAS) extras.unshift(["City", city.slice(0, 80)]);

  return {
    name,
    phone,
    rawPhone,
    email,
    message: message?.slice(0, 2000) ?? null,
    budgetMin,
    budgetMax,
    budgetText: budgetText?.slice(0, 80) ?? null,
    localities,
    propertyTypes,
    bedrooms,
    listingType: purpose.listingType,
    clientType: purpose.clientType,
    listingRef,
    externalId,
    sourceHint: pick(fields, KEYS.source)?.slice(0, 80) ?? null,
    extras,
    fields: Object.fromEntries(Object.entries(fields).filter(([k]) => !isSecretKey(k))),
  };
}

/** "+91 98450 •••45": enough to recognise a delivery in the log, not enough to call. */
export function maskPhone(phone: string | null) {
  if (!phone) return "no phone";
  const d = phone.replace(/\D/g, "");
  if (d.length < 6) return "•••";
  return d.length === 12 && d.startsWith("91") ? `+91 ${d.slice(2, 4)}••• ••${d.slice(-3)}` : `•••${d.slice(-3)}`;
}

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
/** 4500000 → "45 L", 12000000 → "1.2 Cr", 25000 → "25,000". */
export function shortInr(n: number) {
  if (n >= 10_000_000) return `${inr.format(n / 10_000_000)} Cr`;
  if (n >= 100_000) return `${inr.format(n / 100_000)} L`;
  return inr.format(n);
}

export function budgetLabel(m: Pick<MappedLead, "budgetMin" | "budgetMax" | "budgetText">) {
  if (m.budgetMin && m.budgetMax) return `₹${shortInr(m.budgetMin)} – ₹${shortInr(m.budgetMax)}`;
  if (m.budgetMax) return `up to ₹${shortInr(m.budgetMax)}`;
  if (m.budgetMin) return `from ₹${shortInr(m.budgetMin)}`;
  return m.budgetText;
}

const TYPE_LABEL: Record<PropertyType, string> = {
  apartment: "apartment",
  villa: "villa",
  independent_house: "independent house",
  plot: "plot",
  commercial: "commercial building",
  office: "office",
  shop: "shop",
  warehouse: "warehouse",
};

/** "2 BHK apartment for rent". */
export function lookingForLabel(m: Pick<MappedLead, "bedrooms" | "propertyTypes" | "listingType">) {
  const parts = [m.bedrooms ? `${m.bedrooms} BHK` : null, m.propertyTypes.map((t) => TYPE_LABEL[t]).join(" / ") || null].filter(Boolean).join(" ");
  if (!parts && !m.listingType) return null;
  const purpose = m.listingType === "rent" ? "for rent" : m.listingType === "sale" ? "to buy" : null;
  return [parts || "Property", purpose].filter(Boolean).join(" ");
}

/** The timeline entry for the lead: what arrived, in plain lines. */
export function leadTimelineText(m: MappedLead, via: string) {
  const lines = [`Via ${via}`];
  if (m.message) lines.push(`Message: ${m.message}`);
  const looking = lookingForLabel(m);
  if (looking) lines.push(`Looking for: ${looking}`);
  const budget = budgetLabel(m);
  if (budget) lines.push(`Budget: ${budget}`);
  if (m.localities) lines.push(`Locality: ${m.localities}`);
  if (m.listingRef) lines.push(`Listing: ${m.listingRef}`);
  if (m.email) lines.push(`Email: ${m.email}`);
  if (m.extras.length) lines.push(`Other details: ${m.extras.map(([k, v]) => `${k}: ${v}`).join("; ")}`);
  return lines.join("\n").slice(0, 4000);
}

/** One line for the deliveries log (≤ 500 chars, phone masked, no secrets). */
export function deliverySummary(m: MappedLead) {
  const parts = [m.name ?? "No name", maskPhone(m.phone ?? m.rawPhone), lookingForLabel(m), budgetLabel(m), m.localities, m.listingRef].filter(Boolean);
  return parts.join(" · ").slice(0, 500);
}
