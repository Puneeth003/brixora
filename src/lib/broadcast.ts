import "server-only";
import { db, uuid } from "./db";
import { clientDeskFilter } from "./desks";
import { formatPrice, normalizeIndianPhone } from "./format";
import { site } from "./site";
import { sendTemplateMessage, whatsappConnection, type HeaderMedia } from "./whatsapp";

// WhatsApp broadcasts (Admin → Broadcasts), like AiSensy / Interakt campaigns: one
// approved Meta template sent to many numbers, each with its own variables.
//
//   createBroadcast()     resolves the audience into broadcast_recipients rows
//   processBroadcasts()   sends due broadcasts in small batches; called right after
//                         "Send now" (via after()) and every minute by the cron route
//   webhook               updates each recipient's delivered / read / failed, replied_at,
//                         and records STOP replies in wa_optouts
//
// Recipients are claimed with a random token (UPDATE … LIMIT), so two runners never send
// the same row. A row left "sending" by a crash is marked failed, never resent blindly:
// the message may have gone out.

// ---------------------------------------------------------------------------
// Types shared with the admin screens
// ---------------------------------------------------------------------------

export type BroadcastStatus = "scheduled" | "sending" | "paused" | "done" | "cancelled";
export type RecipientStatus = "pending" | "sending" | "sent" | "delivered" | "read" | "failed" | "skipped";

/**
 * CRM leads filter (Broadcasts → New → CRM leads). Empty lists and null values mean "any";
 * every filter that is set must match.
 */
export type ClientAudience = {
  types: string[];
  statuses: string[];
  sources: string[];
  /** "sale" (sellers and buyers) and / or "rent". */
  desks?: string[];
  /** Lead received in the last N days, or between two IST dates (YYYY-MM-DD). */
  receivedDays?: number | null;
  receivedFrom?: string | null;
  receivedTo?: string | null;
  /** Enquired about one of these listings (property ids). */
  propertyIds?: string[];
  /** Enquired about any listing in one of these localities. */
  enquiredLocalities?: string[];
  /** Their budget (or the price of what they enquired about) falls in this range, in ₹. */
  budgetMin?: number | null;
  budgetMax?: number | null;
  /** Want one of these localities (their requirement or the listing they asked about). */
  localities?: string[];
  propertyTypes?: string[];
  /** 1–4; 4 means 4 or more. */
  bedrooms?: number[];
  temperatures?: string[];
  /** Staff ids; "none" = unassigned. */
  agents?: string[];
  tags?: string[];
  /** "never": nobody has contacted them yet; a number: not contacted in that many days. */
  contact?: "never" | number | null;
  /** "overdue", "week" (due in the next 7 days) or "none" (no follow-up set). */
  followUp?: "overdue" | "week" | "none" | null;
  /** Leave out won and lost leads. */
  openOnly?: boolean;
  /** Leads whose requirement fits this listing: for announcing a new property. */
  matchPropertyId?: string | null;
};

/** Who gets the broadcast. Every part is optional; the result is de-duplicated by phone. */
export type AudienceSpec = {
  /** CRM leads. Empty arrays mean "any". */
  clients?: ClientAudience | null;
  /** Leave out anyone a broadcast already reached in the last N days (all sources). */
  skipRecentDays?: number | null;
  /** Website members (owner accounts with a phone). */
  members?: boolean;
  /** People who sent an enquiry in the last `days` days (null = ever). */
  enquiries?: { days: number | null } | null;
  /** Uploaded CSV / pasted numbers. `fields` holds the other CSV columns, by header. */
  contacts?: { phone: string; name?: string; fields?: Record<string, string> }[];
  /** Leads chosen one by one (client ids). */
  picked?: string[];
  /** Everyone an earlier broadcast went to, or only those who read / replied / … */
  previous?: { id: string; who: PreviousWho } | null;
};

export type PreviousWho = "all" | "delivered" | "read" | "unread" | "replied" | "not_replied" | "failed";
export const PREVIOUS_WHO: { value: PreviousWho; label: string; where: string }[] = [
  { value: "all", label: "Everyone it went to", where: "status IN ('sent', 'delivered', 'read', 'failed')" },
  { value: "delivered", label: "Delivered", where: "status IN ('delivered', 'read')" },
  { value: "read", label: "Read it", where: "status = 'read'" },
  { value: "unread", label: "Didn't read it", where: "status IN ('sent', 'delivered')" },
  { value: "replied", label: "Replied", where: "replied_at IS NOT NULL" },
  { value: "not_replied", label: "Didn't reply", where: "replied_at IS NULL AND status IN ('sent', 'delivered', 'read')" },
  { value: "failed", label: "Failed (send again)", where: "status = 'failed'" },
];

/** Where one template variable gets its value. */
export type VariableSource =
  | { kind: "text"; value: string }
  /** "name", "phone", or a CSV column header. `fallback` is used when it is empty. */
  | { kind: "field"; field: string; fallback: string };

export type BroadcastConfig = {
  /** Template text snapshot, for the preview in the report. */
  body: string;
  header: string | null;
  headerFormat: string | null;
  footer: string | null;
  buttons: string[];
  headerMedia: HeaderMedia | null;
  /** {{1}}… in the body, in order. */
  variables: VariableSource[];
  /** The text header's {{1}}, if it has one. */
  headerVariables: VariableSource[];
};

export type BroadcastInput = {
  name: string;
  template: { name: string; lang: string; category: string | null };
  config: BroadcastConfig;
  audience: AudienceSpec;
  /** ISO time, or null to send now. */
  scheduledAt: string | null;
};

export type Contact = { phone: string; name: string | null; fields: Record<string, string> };

export type AudienceResult = {
  contacts: Contact[];
  optedOut: number;
  invalid: number;
  duplicates: number;
};

export type BroadcastCounts = Record<RecipientStatus, number> & { total: number; replied: number };

export type BroadcastRow = {
  id: string;
  name: string;
  template_name: string;
  template_lang: string;
  template_category: string | null;
  config: BroadcastConfig;
  audience: AudienceSpec;
  status: BroadcastStatus;
  scheduled_at: string;
  started_at: string | null;
  finished_at: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type RecipientRow = {
  id: number;
  phone: string;
  name: string | null;
  params: { body: string[]; header: string[] };
  status: RecipientStatus;
  error: string | null;
  sent_at: string | null;
  replied_at: string | null;
  updated_at: string;
};

export const MAX_RECIPIENTS = 10_000;

// ---------------------------------------------------------------------------
// Audience
// ---------------------------------------------------------------------------

/** Digits with country code; 10-digit Indian numbers get 91. Null if not a usable number. */
export function cleanPhone(input: string): string | null {
  const indian = normalizeIndianPhone(input);
  if (indian) return indian;
  const digits = input.replace(/\D/g, "");
  return /^[1-9]\d{9,14}$/.test(digits) && !/^91/.test(digits) ? digits : null;
}

export async function optedOutPhones(): Promise<Set<string>> {
  const rows = await db.all<{ phone: string }>(
    "SELECT phone FROM wa_optouts UNION SELECT phone FROM users WHERE wa_opt_out = 1 AND phone IS NOT NULL",
  );
  return new Set(rows.map((r) => r.phone));
}

/** The people an audience spec covers, de-duplicated, without opted-out numbers. */
export async function resolveAudience(spec: AudienceSpec): Promise<AudienceResult> {
  const raw: { phone: string; name: string | null; fields: Record<string, string> }[] = [];

  if (spec.clients) {
    const q = await clientAudienceQuery(spec.clients);
    const rows = await db.all<ClientAudienceRow>(q.sql, q.values);
    for (const r of rows) raw.push({ phone: r.phone, name: r.name, fields: clientFields(r) });
  }

  if (spec.members) {
    const rows = await db.all<{ name: string | null; phone: string; email: string | null }>(
      "SELECT name, phone, email FROM users WHERE role = 'owner' AND phone IS NOT NULL ORDER BY created_at",
    );
    for (const r of rows) raw.push({ phone: r.phone, name: r.name, fields: { email: r.email ?? "" } });
  }

  if (spec.enquiries) {
    const days = spec.enquiries.days;
    const rows = await db.all<{ name: string; phone: string }>(
      `SELECT name, phone FROM enquiries ${days ? "WHERE created_at > ?" : ""} ORDER BY created_at DESC`,
      days ? [new Date(Date.now() - days * 86_400_000)] : [],
    );
    for (const r of rows) raw.push({ phone: r.phone, name: r.name, fields: {} });
  }

  if (spec.picked?.length) {
    const rows = await db.all<ClientAudienceRow>(leadRowsSql("c.id IN (?)"), [spec.picked.slice(0, MAX_RECIPIENTS)]);
    for (const r of rows) raw.push({ phone: r.phone, name: r.name, fields: clientFields(r) });
  }

  if (spec.previous) {
    const who = PREVIOUS_WHO.find((w) => w.value === spec.previous!.who) ?? PREVIOUS_WHO[0];
    const rows = await db.all<{ phone: string; name: string | null }>(
      `SELECT phone, name FROM broadcast_recipients WHERE broadcast_id = ? AND ${who.where} ORDER BY id`,
      [spec.previous.id],
    );
    // Lead details (area, budget, agent…) when the number is a lead, so variables still fill in.
    const leads = rows.length ? await db.all<ClientAudienceRow>(leadRowsSql("c.phone IN (?)"), [rows.map((r) => r.phone)]) : [];
    const byPhone = new Map(leads.map((l) => [l.phone, l]));
    for (const r of rows) {
      const lead = byPhone.get(r.phone);
      raw.push({ phone: r.phone, name: r.name ?? lead?.name ?? null, fields: lead ? clientFields(lead) : {} });
    }
  }

  for (const c of spec.contacts ?? []) raw.push({ phone: c.phone, name: c.name?.trim() || null, fields: c.fields ?? {} });

  const optedOutSet = await optedOutPhones();
  // Frequency cap: people a broadcast reached recently are left out (counted as opted out).
  if (spec.skipRecentDays) {
    const recent = await db.all<{ phone: string }>(
      "SELECT DISTINCT phone FROM broadcast_recipients WHERE sent_at > ? AND status IN ('sent', 'delivered', 'read')",
      [new Date(Date.now() - spec.skipRecentDays * 86_400_000)],
    );
    for (const r of recent) optedOutSet.add(r.phone);
  }
  const seen = new Map<string, Contact>();
  let invalid = 0;
  let duplicates = 0;
  let optedOut = 0;
  for (const r of raw) {
    const phone = cleanPhone(r.phone);
    if (!phone) {
      invalid++;
      continue;
    }
    const existing = seen.get(phone);
    if (existing) {
      duplicates++;
      // Keep the first row, but fill in a missing name or fields from later ones.
      if (!existing.name && r.name) existing.name = r.name;
      for (const [k, v] of Object.entries(r.fields)) if (v && !existing.fields[k]) existing.fields[k] = v;
      continue;
    }
    if (optedOutSet.has(phone)) {
      optedOut++;
      seen.set(phone, { phone: "", name: null, fields: {} }); // counted once
      continue;
    }
    seen.set(phone, { phone, name: r.name, fields: { ...r.fields } });
  }
  return { contacts: [...seen.values()].filter((c) => c.phone), optedOut, invalid, duplicates };
}

// ---------------------------------------------------------------------------
// CRM leads audience
// ---------------------------------------------------------------------------

type ClientAudienceRow = {
  name: string;
  phone: string;
  email: string | null;
  localities: string | null;
  bedrooms: number | null;
  budget_min: number | null;
  budget_max: number | null;
  listing_type: "sale" | "rent" | null;
  agent_name: string | null;
  agent_phone: string | null;
  property_title: string | null;
  property_ref: string | null;
  property_locality: string | null;
  property_price: number | null;
  property_listing_type: "sale" | "rent" | null;
};

const IST_OFFSET = "+05:30";
const istDay = (d: string | null | undefined, plusDays = 0) => {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = new Date(`${d}T00:00:00${IST_OFFSET}`);
  if (Number.isNaN(t.getTime())) return null;
  return new Date(t.getTime() + plusDays * 86_400_000);
};
const likeEsc = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`);

/**
 * The SQL for a CRM leads audience. `ep` is the listing the lead came in on (their
 * property_id); budget, locality, type and BHK filters accept a match on either the lead's
 * own requirement or that listing, since most website leads only say which property they liked.
 */
export async function clientAudienceQuery(f: ClientAudience): Promise<{ sql: string; values: unknown[] }> {
  // Leads in Trash never get broadcasts.
  const where: string[] = ["c.deleted_at IS NULL"];
  const values: unknown[] = [];
  const add = (sql: string, ...v: unknown[]) => {
    where.push(sql);
    values.push(...v);
  };
  const inList = (column: string, list: string[] | undefined) => {
    if (list?.length) add(`${column} IN (?)`, list);
  };
  inList("c.type", f.types);
  inList("c.status", f.statuses);
  inList("c.source", f.sources);
  inList("c.temperature", f.temperatures);

  const desks = (f.desks ?? []).filter((d) => d === "sale" || d === "rent");
  if (desks.length === 1) {
    const d = clientDeskFilter(desks[0] as "sale" | "rent");
    add(d.sql, ...d.values);
  }

  if (f.receivedDays) add("c.created_at > ?", new Date(Date.now() - f.receivedDays * 86_400_000));
  else {
    const from = istDay(f.receivedFrom);
    const to = istDay(f.receivedTo, 1);
    if (from) add("c.created_at >= ?", from);
    if (to) add("c.created_at < ?", to);
  }

  if (f.propertyIds?.length) {
    add("(c.property_id IN (?) OR EXISTS (SELECT 1 FROM enquiries e WHERE e.client_id = c.id AND e.property_id IN (?)))", f.propertyIds, f.propertyIds);
  }
  if (f.enquiredLocalities?.length) {
    add(
      `(ep.locality IN (?) OR EXISTS (SELECT 1 FROM enquiries e JOIN properties p2 ON p2.id = e.property_id WHERE e.client_id = c.id AND p2.locality IN (?)))`,
      f.enquiredLocalities,
      f.enquiredLocalities,
    );
  }

  // Budget: the lead's range overlaps the chosen one; with no budget of their own, the price
  // of the listing they enquired about counts.
  const bMin = f.budgetMin && f.budgetMin > 0 ? f.budgetMin : null;
  const bMax = f.budgetMax && f.budgetMax > 0 ? f.budgetMax : null;
  if (bMin || bMax) {
    // Sale budgets are lakhs and crores, rents thousands a month: with no Sale / Rent chosen,
    // the amount decides which side is meant, so rentals and sales never mix.
    if (desks.length !== 1) {
      const side = clientDeskFilter((bMax ?? bMin ?? 0) <= 5_00_000 ? "rent" : "sale");
      add(side.sql, ...side.values);
    }
    const own: string[] = ["(c.budget_min IS NOT NULL OR c.budget_max IS NOT NULL)"];
    const ownV: unknown[] = [];
    if (bMin) {
      own.push("COALESCE(c.budget_max, c.budget_min) >= ?");
      ownV.push(bMin);
    }
    if (bMax) {
      own.push("COALESCE(c.budget_min, c.budget_max) <= ?");
      ownV.push(bMax);
    }
    const viaListing: string[] = ["c.budget_min IS NULL", "c.budget_max IS NULL", "ep.price IS NOT NULL"];
    const viaV: unknown[] = [];
    if (bMin) {
      viaListing.push("ep.price >= ?");
      viaV.push(bMin);
    }
    if (bMax) {
      viaListing.push("ep.price <= ?");
      viaV.push(bMax);
    }
    add(`((${own.join(" AND ")}) OR (${viaListing.join(" AND ")}))`, ...ownV, ...viaV);
  }

  if (f.localities?.length) {
    const parts = f.localities.map(() => "c.localities LIKE ?");
    add(`(${parts.join(" OR ")} OR ep.locality IN (?))`, ...f.localities.map((l) => `%${likeEsc(l)}%`), f.localities);
  }
  if (f.propertyTypes?.length) {
    const parts = f.propertyTypes.map(() => "c.property_types LIKE ?");
    add(`(${parts.join(" OR ")} OR ep.property_type IN (?))`, ...f.propertyTypes.map((t) => `%"${likeEsc(t)}"%`), f.propertyTypes);
  }
  if (f.bedrooms?.length) {
    const exact = f.bedrooms.filter((b) => b >= 1 && b <= 3);
    const plus = f.bedrooms.includes(4);
    const beds = (col: string) => {
      const p: string[] = [];
      if (exact.length) p.push(`${col} IN (${exact.map(() => "?").join(", ")})`);
      if (plus) p.push(`${col} >= 4`);
      return p.length ? `(${p.join(" OR ")})` : "0";
    };
    add(`(${beds("c.bedrooms")} OR (c.bedrooms IS NULL AND ${beds("ep.bedrooms")}))`, ...exact, ...exact);
  }

  if (f.agents?.length) {
    const ids = f.agents.filter((a) => a !== "none");
    const parts: string[] = [];
    if (f.agents.includes("none")) parts.push("c.assigned_to IS NULL");
    if (ids.length) parts.push("c.assigned_to IN (?)");
    add(`(${parts.join(" OR ")})`, ...(ids.length ? [ids] : []));
  }
  if (f.tags?.length) add("EXISTS (SELECT 1 FROM client_tags ct WHERE ct.client_id = c.id AND ct.tag_id IN (?))", f.tags);

  if (f.contact === "never") add("c.first_contact_at IS NULL");
  else if (typeof f.contact === "number" && f.contact > 0) add("(c.last_contact_at IS NULL OR c.last_contact_at < ?)", new Date(Date.now() - f.contact * 86_400_000));

  if (f.followUp === "overdue") add("c.next_follow_up IS NOT NULL AND c.next_follow_up < UTC_TIMESTAMP(3)");
  else if (f.followUp === "week") add("c.next_follow_up >= UTC_TIMESTAMP(3) AND c.next_follow_up < ?", new Date(Date.now() + 7 * 86_400_000));
  else if (f.followUp === "none") add("c.next_follow_up IS NULL");

  if (f.openOnly || f.matchPropertyId) add("c.status NOT IN ('won', 'lost')");

  // "Matches a listing": same side (sale / rent), the price fits their budget (10% either
  // way) and the place or the size fits. For announcing a new property to the right people.
  if (f.matchPropertyId) {
    const p = await db.one<{ id: string; listing_type: string; price: number; locality: string; property_type: string; bedrooms: number | null }>(
      "SELECT id, listing_type, price, locality, property_type, bedrooms FROM properties WHERE id = ?",
      [f.matchPropertyId],
    );
    if (!p) add("0");
    else {
      const side = clientDeskFilter(p.listing_type === "rent" ? "rent" : "sale");
      add(side.sql, ...side.values);
      add("(COALESCE(c.budget_max, ep.price) IS NULL OR COALESCE(c.budget_max, ep.price * 1.25) >= ?)", Math.round(p.price * 0.9));
      add("(COALESCE(c.budget_min, ep.price) IS NULL OR COALESCE(c.budget_min, ep.price * 0.75) <= ?)", Math.round(p.price * 1.1));
      const fits = ["c.localities LIKE ?", "ep.locality = ?", "c.property_types LIKE ?", "ep.property_type = ?"];
      const fitV: unknown[] = [`%${likeEsc(p.locality)}%`, p.locality, `%"${likeEsc(p.property_type)}"%`, p.property_type];
      if (p.bedrooms) {
        fits.push("c.bedrooms = ?", "ep.bedrooms = ?");
        fitV.push(p.bedrooms, p.bedrooms);
      }
      add(`(${fits.join(" OR ")})`, ...fitV);
      // Not the people already working on this listing with us.
      add("(c.property_id IS NULL OR c.property_id <> ?)", p.id);
    }
  }

  return {
    sql: `SELECT c.name, c.phone, c.email, c.localities, c.bedrooms, c.budget_min, c.budget_max, c.listing_type,
                 u.name AS agent_name, u.phone AS agent_phone,
                 ep.title AS property_title, ep.reference_no AS property_ref, ep.locality AS property_locality,
                 ep.price AS property_price, ep.listing_type AS property_listing_type
            FROM clients c
            LEFT JOIN properties ep ON ep.id = c.property_id
            LEFT JOIN users u ON u.id = c.assigned_to
           WHERE ${where.join(" AND ")}
           ORDER BY c.created_at`,
    values,
  };
}

/** The lead columns the audience needs, for leads picked by id or found by phone. */
function leadRowsSql(where: string) {
  return `SELECT c.name, c.phone, c.email, c.localities, c.bedrooms, c.budget_min, c.budget_max, c.listing_type,
                 u.name AS agent_name, u.phone AS agent_phone,
                 ep.title AS property_title, ep.reference_no AS property_ref, ep.locality AS property_locality,
                 ep.price AS property_price, ep.listing_type AS property_listing_type
            FROM clients c
            LEFT JOIN properties ep ON ep.id = c.property_id
            LEFT JOIN users u ON u.id = c.assigned_to
           WHERE c.deleted_at IS NULL AND c.phone IS NOT NULL AND ${where}
           ORDER BY c.created_at`;
}

/** Values a template variable can take from a lead (see the Personalise step). */
function clientFields(r: ClientAudienceRow): Record<string, string> {
  const rent = (r.listing_type ?? r.property_listing_type) === "rent" ? "rent" : "sale";
  const budget =
    r.budget_min && r.budget_max
      ? `${formatPrice(r.budget_min)} – ${formatPrice(r.budget_max, rent)}`
      : r.budget_max
        ? `up to ${formatPrice(r.budget_max, rent)}`
        : r.budget_min
          ? `from ${formatPrice(r.budget_min, rent)}`
          : r.property_price
            ? formatPrice(r.property_price, r.property_listing_type ?? undefined)
            : "";
  return {
    email: r.email ?? "",
    localities: r.localities ?? r.property_locality ?? "",
    budget,
    bhk: r.bedrooms ? `${r.bedrooms} BHK` : "",
    property: r.property_title ?? "",
    property_ref: r.property_ref ?? "",
    property_link: r.property_ref ? `${site.url}/properties/${r.property_ref}` : "",
    agent: r.agent_name ?? "",
    agent_phone: r.agent_phone ? `+${r.agent_phone}` : "",
  };
}

/** Fills each variable for one contact. Meta rejects empty values, so "-" is the last resort. */
export function resolveVariables(sources: VariableSource[], c: Contact): string[] {
  return sources.map((s) => {
    let v = "";
    if (s.kind === "text") v = s.value;
    else if (s.field === "name") v = c.name ?? "";
    else if (s.field === "phone") v = `+${c.phone}`;
    else v = c.fields[s.field] ?? "";
    v = v.replace(/\s*\n\s*/g, " ").replace(/\s{5,}/g, "    ").trim();
    if (!v && s.kind === "field") v = s.fallback.trim();
    return v || "-";
  });
}

// ---------------------------------------------------------------------------
// Create / control
// ---------------------------------------------------------------------------

export async function createBroadcast(input: BroadcastInput, createdBy: string | null) {
  const { contacts } = await resolveAudience(input.audience);
  if (!contacts.length) throw new Error("No one to send to: the audience is empty after removing invalid and opted-out numbers.");
  if (contacts.length > MAX_RECIPIENTS) throw new Error(`Too many recipients (${contacts.length}). The limit is ${MAX_RECIPIENTS} per broadcast.`);

  const id = uuid();
  // The audience is stored without the uploaded rows themselves (they're in recipients).
  const audience: AudienceSpec = { ...input.audience, contacts: undefined };
  const uploaded = input.audience.contacts?.length ?? 0;
  await db.insert("broadcasts", {
    id,
    name: input.name,
    template_name: input.template.name,
    template_lang: input.template.lang,
    template_category: input.template.category,
    config: input.config,
    audience: { ...audience, uploaded },
    status: "scheduled",
    scheduled_at: input.scheduledAt ? new Date(input.scheduledAt) : new Date(),
    created_by: createdBy,
  });
  for (let i = 0; i < contacts.length; i += 500) {
    const chunk = contacts.slice(i, i + 500);
    // Flat placeholders: db params would JSON-encode nested row arrays.
    await db.run(
      `INSERT IGNORE INTO broadcast_recipients (broadcast_id, phone, name, params) VALUES ${chunk.map(() => "(?, ?, ?, ?)").join(", ")}`,
      chunk.flatMap((c) => [
        id,
        c.phone,
        c.name?.slice(0, 120) ?? null,
        JSON.stringify({ body: resolveVariables(input.config.variables, c), header: resolveVariables(input.config.headerVariables, c) }),
      ]),
    );
  }
  return { id, recipients: contacts.length };
}

export async function getBroadcast(id: string) {
  return db.one<BroadcastRow>(
    `SELECT b.*, u.name AS created_by_name FROM broadcasts b LEFT JOIN users u ON u.id = b.created_by WHERE b.id = ?`,
    [id],
  );
}

/** Recipient counts per status for the given broadcasts. */
export async function broadcastCounts(ids: string[]): Promise<Map<string, BroadcastCounts>> {
  const out = new Map<string, BroadcastCounts>();
  if (!ids.length) return out;
  const empty = (): BroadcastCounts => ({ total: 0, replied: 0, pending: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 });
  const rows = await db.all<{ broadcast_id: string; status: RecipientStatus; n: number; replied: number }>(
    `SELECT broadcast_id, status, COUNT(*) AS n, SUM(replied_at IS NOT NULL) AS replied
       FROM broadcast_recipients WHERE broadcast_id IN (?) GROUP BY broadcast_id, status`,
    [ids],
  );
  for (const id of ids) out.set(id, empty());
  for (const r of rows) {
    const c = out.get(r.broadcast_id)!;
    c[r.status] = Number(r.n);
    c.total += Number(r.n);
    c.replied += Number(r.replied) || 0;
  }
  return out;
}

export async function setBroadcastStatus(id: string, from: BroadcastStatus[], to: BroadcastStatus) {
  const extra = to === "cancelled" ? ", finished_at = UTC_TIMESTAMP(3)" : "";
  const res = await db.run(`UPDATE broadcasts SET status = ?${extra} WHERE id = ? AND status IN (?)`, [to, id, from]);
  if (to === "cancelled" && res.affectedRows) {
    await db.run("UPDATE broadcast_recipients SET status = 'skipped', error = 'Broadcast cancelled' WHERE broadcast_id = ? AND status = 'pending'", [id]);
  }
  return res.affectedRows > 0;
}

/** Puts failed recipients back in the queue and starts the broadcast again. */
export async function retryFailedRecipients(id: string) {
  const res = await db.run(
    "UPDATE broadcast_recipients SET status = 'pending', error = NULL, claim = NULL, wa_message_id = NULL, attempts = 0, retry_at = NULL WHERE broadcast_id = ? AND status = 'failed'",
    [id],
  );
  if (res.affectedRows) {
    await db.run("UPDATE broadcasts SET status = 'sending', finished_at = NULL WHERE id = ? AND status IN ('done', 'paused', 'sending')", [id]);
  }
  return res.affectedRows;
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

// Sent one at a time with a breathing gap (about 40 a minute), so Meta's rate limits and
// spam checks aren't hit; slow is fine. A message that fails for a reason that clears up
// is put back in the queue and tried again later, up to MAX_ATTEMPTS sends in all:
//   rate limits, temporary errors, network trouble   5, then 30 minutes later
//   131049 "healthy ecosystem engagement" (Meta's per-person marketing limit)   1, then 2 days later
// Numbers not on WhatsApp, bad template data and the like fail at once (no point retrying).
const BATCH = 10;
/** Gap between two messages, plus up to half of it again at random. */
const GAP_MS = 1_200;
const MAX_ATTEMPTS = 3;
/** Stop after this long; the caller (or the next cron run) continues. */
const TIME_BUDGET_MS = 50_000;
const RATE_LIMIT = new Set([4, 80007, 130429, 131048, 131056]);
const TEMPORARY = new Set([-1, 1, 2, 17, 131000, 131016, 133004]);
const ECOSYSTEM = 131049;

/** How long before trying again after a failed send `attempts` (1, 2…); null = don't. */
function retryDelay(code: number | undefined, attempts: number): number | null {
  if (code === undefined || attempts >= MAX_ATTEMPTS) return null;
  if (code === ECOSYSTEM) return attempts * 86_400_000;
  if (RATE_LIMIT.has(code) || TEMPORARY.has(code)) return (attempts === 1 ? 5 : 30) * 60_000;
  return null;
}

function requeue(id: number, error: string, waitMs: number) {
  const at = new Date(Date.now() + waitMs);
  const when = at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return db.run("UPDATE broadcast_recipients SET status = 'pending', retry_at = ?, claim = NULL, wa_message_id = NULL, error = ? WHERE id = ?", [
    at,
    `${error.slice(0, 1800)} (trying again ${when})`,
    id,
  ]);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let running: Promise<number> | null = null;

/**
 * Sends what's due; returns how many recipients were processed (0 = nothing left now).
 * Safe to call often: one runner per process, rows claimed atomically.
 */
export function processBroadcasts(): Promise<number> {
  running ??= run().finally(() => {
    running = null;
  });
  return running;
}

async function run(): Promise<number> {
  const started = Date.now();
  let sent = 0;

  // Rows a crashed runner left half-way: the message may have gone out, so don't resend.
  await db.run(
    `UPDATE broadcast_recipients SET status = 'failed', error = 'Interrupted while sending. Use "Retry failed" to send again.'
      WHERE status = 'sending' AND claimed_at < ?`,
    [new Date(Date.now() - 10 * 60_000)],
  );

  await db.run(
    "UPDATE broadcasts SET status = 'sending', started_at = COALESCE(started_at, UTC_TIMESTAMP(3)) WHERE status = 'scheduled' AND scheduled_at <= UTC_TIMESTAMP(3)",
  );

  const conn = await whatsappConnection();
  const active = await db.all<{ id: string; template_name: string; template_lang: string; config: BroadcastConfig }>(
    "SELECT id, template_name, template_lang, config FROM broadcasts WHERE status = 'sending' ORDER BY scheduled_at",
  );

  for (const b of active) {
    while (Date.now() - started < TIME_BUDGET_MS) {
      // Paused or cancelled meanwhile?
      const still = await db.one<{ status: BroadcastStatus }>("SELECT status FROM broadcasts WHERE id = ?", [b.id]);
      if (still?.status !== "sending") break;

      const claim = uuid();
      // Retries wait for their time (retry_at).
      await db.run(
        `UPDATE broadcast_recipients SET status = 'sending', claim = ?, claimed_at = UTC_TIMESTAMP(3), attempts = attempts + 1, retry_at = NULL
          WHERE broadcast_id = ? AND status = 'pending' AND (retry_at IS NULL OR retry_at <= UTC_TIMESTAMP(3)) ORDER BY id LIMIT ${BATCH}`,
        [claim, b.id],
      );
      const rows = await db.all<{ id: number; phone: string; attempts: number; params: { body?: string[]; header?: string[] } }>(
        "SELECT id, phone, attempts, params FROM broadcast_recipients WHERE claim = ? AND status = 'sending' ORDER BY id",
        [claim],
      );
      if (!rows.length) break;

      let limited = false;
      for (const r of rows) {
        if (limited || Date.now() - started >= TIME_BUDGET_MS) {
          // Not sent in this run: back in the queue as it was (this try isn't counted).
          await db.run("UPDATE broadcast_recipients SET status = 'pending', claim = NULL, attempts = GREATEST(attempts - 1, 0) WHERE id = ? AND status = 'sending'", [r.id]);
          continue;
        }
        const result = await sendTemplateMessage(
          r.phone,
          { name: b.template_name, lang: b.template_lang, body: r.params?.body ?? [], header: r.params?.header ?? [], media: b.config.headerMedia },
          conn,
        );
        sent++;
        if (result.ok) {
          await db.run("UPDATE broadcast_recipients SET status = 'sent', wa_message_id = ?, error = NULL, sent_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'sending'", [result.waMessageId, r.id]);
        } else {
          const wait = retryDelay(result.code, Number(r.attempts) || 1);
          if (wait !== null) await requeue(r.id, result.error, wait);
          else await db.run("UPDATE broadcast_recipients SET status = 'failed', error = ? WHERE id = ? AND status = 'sending'", [result.error.slice(0, 2000), r.id]);
          // Meta says slow down: stop here; the next run (a minute later) carries on.
          if (result.code !== undefined && RATE_LIMIT.has(result.code)) limited = true;
        }
        await pause(GAP_MS + Math.floor(Math.random() * (GAP_MS / 2)));
      }
      if (limited) break;
    }

    const left = await db.count("SELECT COUNT(*) FROM broadcast_recipients WHERE broadcast_id = ? AND status IN ('pending', 'sending')", [b.id]);
    if (!left) await db.run("UPDATE broadcasts SET status = 'done', finished_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'sending'", [b.id]);
    if (Date.now() - started >= TIME_BUDGET_MS) break;
  }
  return sent;
}

// ---------------------------------------------------------------------------
// Webhook hooks
// ---------------------------------------------------------------------------

const RANK: Record<string, number> = { pending: 0, sending: 0, sent: 1, delivered: 2, read: 3 };

/** Delivery status from Meta for a broadcast message. Returns false if it isn't one. */
export async function recordBroadcastStatus(waMessageId: string, status: string, error: string | null, code?: number) {
  const row = await db.one<{ id: number; broadcast_id: string; status: RecipientStatus; attempts: number }>(
    "SELECT id, broadcast_id, status, attempts FROM broadcast_recipients WHERE wa_message_id = ? LIMIT 1",
    [waMessageId],
  );
  if (!row) return false;
  if (status === "failed") {
    if ((RANK[row.status] ?? 0) >= RANK.delivered) return true;
    // Not delivered: some reasons (Meta's per-person marketing limit) clear up later.
    const wait = retryDelay(code, Number(row.attempts) || 1);
    if (wait !== null) {
      await requeue(row.id, error ?? "failed", wait);
      await db.run("UPDATE broadcasts SET status = 'sending', finished_at = NULL WHERE id = ? AND status = 'done'", [row.broadcast_id]);
    } else {
      await db.run("UPDATE broadcast_recipients SET status = 'failed', error = ? WHERE id = ?", [error ?? "failed", row.id]);
    }
  } else if (status in RANK && RANK[status] > (RANK[row.status] ?? -1)) {
    await db.run("UPDATE broadcast_recipients SET status = ?, error = NULL WHERE id = ?", [status, row.id]);
  }
  return true;
}

/**
 * An inbound message: marks the latest broadcast to that number (last 3 days) as replied.
 * Returns that broadcast the first time the number replies to it (null otherwise).
 */
export async function recordBroadcastReply(phone: string): Promise<{ broadcast: string; name: string | null } | null> {
  const row = await db.one<{ id: number; name: string | null; broadcast: string }>(
    `SELECT r.id, r.name, b.name AS broadcast FROM broadcast_recipients r JOIN broadcasts b ON b.id = r.broadcast_id
      WHERE r.phone = ? AND r.replied_at IS NULL AND r.sent_at > ? ORDER BY r.sent_at DESC LIMIT 1`,
    [phone, new Date(Date.now() - 3 * 86_400_000)],
  );
  if (!row) return null;
  const res = await db.run("UPDATE broadcast_recipients SET replied_at = UTC_TIMESTAMP(3) WHERE id = ? AND replied_at IS NULL", [row.id]);
  return res.affectedRows ? { broadcast: row.broadcast, name: row.name } : null;
}

export async function optOut(phone: string, source: "reply" | "admin") {
  await db.run("INSERT IGNORE INTO wa_optouts (phone, source) VALUES (?, ?)", [phone, source]);
}

export async function optIn(phone: string) {
  await db.run("DELETE FROM wa_optouts WHERE phone = ?", [phone]);
}

/** Keeps sending until nothing is due (for after(): the Node server has no time limit). */
export async function drainBroadcasts() {
  try {
    for (let i = 0; i < 500; i++) if (!(await processBroadcasts())) break;
  } catch (e) {
    console.error("[broadcast] sending failed", e);
  }
}
