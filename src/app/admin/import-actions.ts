"use server";

import { revalidatePath } from "next/cache";
import { requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { assignLead } from "@/lib/assign";
import { changeClientStage, createOrMergeLead, logClientActivity } from "@/lib/crm";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { PROPERTY_TYPES } from "@/lib/constants";
import { clientDesk, DESKS, isDesk, type Desk } from "@/lib/desks";
import { normalizeIndianPhone } from "@/lib/format";
import { fieldsFor } from "@/lib/lead-fields";
import { allSources, type LeadSource } from "@/lib/lead-sources";
import { findStage, stageMap, type StageMap } from "@/lib/lead-stages";
import { restoreFromTrash } from "@/lib/lead-trash";
import {
  canonHeader,
  IMPORT_BATCH,
  IMPORT_MAX_ROWS,
  matchOption,
  parseAmount,
  parseBedrooms,
  splitList,
  uncell,
  type ImportBatchResult,
  type ImportOptions,
  type ImportPreview,
  type ImportRowCheck,
  type ImportRowInput,
  type ImportRowResult,
} from "@/lib/lead-csv";
import type { Client, ClientType, CustomFieldValue, LeadCustomField, LeadTemperature, ListingType, PropertyType } from "@/lib/types";

// CSV import of leads (feature: CSV import). Admins only. The browser parses the file and
// maps columns; every value is validated again here. previewImport checks the whole file
// (nothing is written); runImportBatch imports up to IMPORT_BATCH rows per call, so a big
// file shows progress and each call re-checks the session.
//   * New numbers go through createOrMergeLead (source, stage, custom fields, timeline
//     entry "import", then assignment rules / desk round-robin unless an agent is given).
//   * A number already on file (live or in Trash) is skipped, or updated with the file's
//     non-empty values when the admin chose "update" (a trashed lead is restored).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FIRST_CALLBACK_MS = 2 * 60 * 60 * 1000;

const PROPERTY_SYNONYMS: Record<string, PropertyType> = {
  flat: "apartment",
  apartments: "apartment",
  house: "independent_house",
  independenthouse: "independent_house",
  land: "plot",
  site: "plot",
  plots: "plot",
  office: "office",
  shop: "shop",
  showroom: "shop",
  godown: "warehouse",
  villa: "villa",
  villas: "villa",
};

type Agent = { id: string; name: string | null; email: string };
type Tag = { id: number; label: string };
type Existing = Pick<Client, "id" | "name" | "phone" | "deleted_at">;

type Context = {
  sources: LeadSource[];
  stages: StageMap;
  tags: Tag[];
  agents: Map<string, Agent>;
  fields: LeadCustomField[];
  existing: Map<string, Existing>;
};

/** A row's values, checked and converted. Only fields the file filled are set. */
type Lead = {
  name: string;
  phone: string;
  altPhone?: string;
  email?: string;
  type?: ClientType;
  desk?: Desk;
  stage?: string;
  source?: string;
  temperature?: LeadTemperature;
  listingType?: ListingType;
  propertyTypes?: PropertyType[];
  localities?: string;
  bedrooms?: number;
  budgetMin?: number;
  budgetMax?: number;
  notes?: string;
  tags: Tag[];
  agent?: Agent;
  custom: Record<string, CustomFieldValue>;
  /** The desk the lead will be on (stages and custom fields are checked against it). */
  rowDesk: Desk;
  /** type / desk came from the import defaults, not the file: used for new leads only. */
  typeIsDefault?: boolean;
  deskIsDefault?: boolean;
};

function cleanOptions(o: ImportOptions | undefined): ImportOptions {
  return {
    duplicates: o?.duplicates === "update" ? "update" : "skip",
    defaultSource: typeof o?.defaultSource === "string" ? o.defaultSource : "import",
    defaultType: CLIENT_TYPES.some((t) => t.value === o?.defaultType) ? String(o?.defaultType) : "",
    defaultDesk: isDesk(o?.defaultDesk) ? String(o?.defaultDesk) : "",
    fileName: String(o?.fileName ?? "CSV file").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 80) || "CSV file",
  };
}

function cleanRows(rows: unknown, max: number): ImportRowInput[] | null {
  if (!Array.isArray(rows) || rows.length > max) return null;
  const out: ImportRowInput[] = [];
  for (const r of rows) {
    const line = Number((r as ImportRowInput)?.line);
    const values = (r as ImportRowInput)?.values;
    if (!Number.isInteger(line) || !values || typeof values !== "object") return null;
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(values)) {
      if (typeof k === "string" && k.length <= 70 && typeof v === "string") clean[k] = uncell(v).slice(0, 5000);
    }
    out.push({ line, values: clean });
  }
  return out;
}

async function loadContext(phones: string[]): Promise<Context> {
  const [sources, stages, tags, agents, fieldLists, existing] = await Promise.all([
    allSources(),
    stageMap(),
    db.all<Tag>("SELECT id, label FROM lead_tags WHERE is_active = 1").catch(() => [] as Tag[]),
    db.all<Agent>(
      `SELECT id, name, email FROM users
        WHERE is_active = 1 AND role IN ('admin', 'agent') AND (agent_type IS NULL OR agent_type = 'agent') AND email IS NOT NULL`,
    ),
    Promise.all((["sale", "rent", "buy"] as Desk[]).map((d) => fieldsFor(d))),
    phones.length ? db.all<Existing>("SELECT id, name, phone, deleted_at FROM clients WHERE phone IN (?)", [phones]) : Promise.resolve([] as Existing[]),
  ]);
  const fields: LeadCustomField[] = [];
  for (const list of fieldLists) for (const f of list) if (!fields.some((x) => x.field_key === f.field_key)) fields.push(f);
  return {
    sources,
    stages,
    tags,
    agents: new Map(agents.map((a) => [a.email.toLowerCase(), a])),
    fields,
    existing: new Map(existing.map((e) => [e.phone, e])),
  };
}

function customValue(f: LeadCustomField, raw: string): { value?: CustomFieldValue; warning?: string } {
  switch (f.field_type) {
    case "number": {
      const n = Number(raw.replace(/[,₹\s]/g, ""));
      return Number.isFinite(n) ? { value: n } : { warning: `${f.label}: “${raw}” isn't a number, left empty.` };
    }
    case "checkbox": {
      const v = raw.toLowerCase();
      if (["yes", "y", "true", "1", "✓"].includes(v)) return { value: true };
      if (["no", "n", "false", "0"].includes(v)) return { value: false };
      return { warning: `${f.label}: use Yes or No.` };
    }
    case "date": {
      const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
      const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
      const parts = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : null;
      if (!parts) return { warning: `${f.label}: “${raw}” isn't a date (use YYYY-MM-DD or DD/MM/YYYY).` };
      const [y, m, d] = parts;
      const date = new Date(`${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T00:00:00Z`);
      const ymd = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
      // 31/02/2026 would roll over to March: refuse it instead.
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== ymd) return { warning: `${f.label}: “${raw}” isn't a date.` };
      return { value: ymd };
    }
    case "select": {
      const opt = (f.options_json ?? []).find((o) => canonHeader(o) === canonHeader(raw));
      return opt ? { value: opt } : { warning: `${f.label}: “${raw}” isn't one of the choices.` };
    }
    default:
      return { value: raw.slice(0, f.field_type === "textarea" ? 4000 : 500) };
  }
}

/** Checks one row. Errors stop the row; warnings drop a value or use the default. */
function checkRow(values: Record<string, string>, ctx: Context, opts: ImportOptions): { errors: string[]; warnings: string[]; lead: Lead | null } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const v = (k: string) => (values[k] ?? "").trim();

  const name = v("name").replace(/\s+/g, " ").slice(0, 120);
  if (!name) errors.push("Name is missing.");
  const phoneRaw = v("phone");
  const phone = normalizeIndianPhone(phoneRaw);
  if (!phoneRaw) errors.push("Phone is missing.");
  else if (!phone) errors.push(`“${phoneRaw}” isn't a valid Indian mobile number.`);

  const lead: Lead = { name, phone: phone ?? "", tags: [], custom: {}, rowDesk: "buy" };

  if (v("alt_phone")) {
    if (v("alt_phone").length <= 20) lead.altPhone = v("alt_phone");
    else warnings.push("Other phone is too long, left out.");
  }
  if (v("email")) {
    if (EMAIL_RE.test(v("email")) && v("email").length <= 254) lead.email = v("email").toLowerCase();
    else warnings.push(`“${v("email")}” isn't a valid email, left out.`);
  }
  if (v("type")) {
    const t = matchOption(CLIENT_TYPES, v("type"));
    if (t) lead.type = t.value;
    else warnings.push(`Client type “${v("type")}” unknown${opts.defaultType ? `, using ${opts.defaultType}` : ""}.`);
  }
  if (!lead.type && opts.defaultType) {
    lead.type = opts.defaultType as ClientType;
    lead.typeIsDefault = true;
  }

  if (v("listing_type")) {
    const c = canonHeader(v("listing_type"));
    if (["sale", "buy", "purchase", "buying", "resale"].includes(c)) lead.listingType = "sale";
    else if (["rent", "rental", "lease", "renting", "tolet"].includes(c)) lead.listingType = "rent";
    else warnings.push(`Buy or rent “${v("listing_type")}” unknown, left out.`);
  }
  if (v("desk")) {
    const d = matchOption(
      DESKS.flatMap((x) => [
        { value: x.value, label: x.label },
        { value: x.value, label: x.short },
      ]),
      v("desk"),
    );
    if (d) lead.desk = d.value;
    else warnings.push(`Desk “${v("desk")}” unknown${opts.defaultDesk ? `, using ${opts.defaultDesk}` : ""}.`);
  }
  if (!lead.desk && isDesk(opts.defaultDesk)) {
    lead.desk = opts.defaultDesk;
    lead.deskIsDefault = true;
  }
  const type = lead.type ?? (lead.listingType === "rent" ? "tenant" : "buyer");
  lead.rowDesk = clientDesk({ desk: lead.desk ?? null, type, listing_type: lead.listingType ?? null });

  if (v("stage")) {
    const stages = ctx.stages[lead.rowDesk];
    const s = matchOption(
      stages.map((x) => ({ value: x.key, label: x.label })),
      v("stage"),
    );
    if (s) lead.stage = s.value;
    else warnings.push(`Stage “${v("stage")}” isn't on the ${lead.rowDesk} desk; a new lead starts at ${stages[0]?.label ?? "New"}.`);
  }
  if (v("source")) {
    const s = matchOption(
      ctx.sources.map((x) => ({ value: x.key, label: x.label })),
      v("source"),
    );
    if (s) lead.source = s.value;
    else warnings.push(`Source “${v("source")}” unknown, using the default source.`);
  }
  if (v("temperature")) {
    const t = canonHeader(v("temperature"));
    if (t === "hot" || t === "warm" || t === "cold") lead.temperature = t;
    else warnings.push(`Temperature “${v("temperature")}” unknown (use hot, warm or cold).`);
  }
  if (v("property_types")) {
    const types = new Set<PropertyType>();
    for (const item of splitList(v("property_types"))) {
      const p = matchOption(PROPERTY_TYPES, item)?.value ?? PROPERTY_SYNONYMS[canonHeader(item)];
      if (p) types.add(p);
      else warnings.push(`Property type “${item}” unknown, left out.`);
    }
    if (types.size) lead.propertyTypes = [...types];
  }
  if (v("localities")) lead.localities = v("localities").slice(0, 255);
  if (v("bedrooms")) {
    const b = parseBedrooms(v("bedrooms"));
    if (b !== null) lead.bedrooms = b;
    else warnings.push(`Bedrooms “${v("bedrooms")}” isn't a number, left out.`);
  }
  for (const [key, label] of [
    ["budget_min", "Budget from"],
    ["budget_max", "Budget up to"],
  ] as const) {
    if (!v(key)) continue;
    const n = parseAmount(v(key));
    if (n === null) warnings.push(`${label} “${v(key)}” isn't an amount, left out.`);
    else if (key === "budget_min") lead.budgetMin = n;
    else lead.budgetMax = n;
  }
  if (lead.budgetMin && lead.budgetMax && lead.budgetMin > lead.budgetMax) {
    [lead.budgetMin, lead.budgetMax] = [lead.budgetMax, lead.budgetMin];
    warnings.push("Budget from was higher than up to; swapped.");
  }
  if (v("notes")) lead.notes = v("notes").slice(0, 4000);
  if (v("tags")) {
    for (const label of splitList(v("tags"))) {
      const tag = ctx.tags.find((t) => canonHeader(t.label) === canonHeader(label));
      if (tag) {
        if (!lead.tags.some((t) => t.id === tag.id)) lead.tags.push(tag);
      } else warnings.push(`Tag “${label}” doesn't exist, left out.`);
    }
  }
  if (v("agent_email")) {
    const a = ctx.agents.get(v("agent_email").toLowerCase());
    if (a) lead.agent = a;
    else warnings.push(`No active agent with email “${v("agent_email")}”; the lead is assigned automatically.`);
  }
  for (const [key, raw] of Object.entries(values)) {
    if (!key.startsWith("cf:") || !raw.trim()) continue;
    const f = ctx.fields.find((x) => `cf:${x.field_key}` === key);
    if (!f) continue;
    if (f.desk && f.desk !== lead.rowDesk) {
      warnings.push(`${f.label} is only used on the ${f.desk} desk, left out.`);
      continue;
    }
    const r = customValue(f, raw.trim());
    if (r.warning) warnings.push(r.warning);
    else if (r.value !== undefined) lead.custom[f.field_key] = r.value;
  }
  return { errors, warnings, lead: errors.length ? null : lead };
}

/** Checks the whole file without writing anything. */
export async function previewImport(input: { rows: ImportRowInput[]; options: ImportOptions }): Promise<ImportPreview> {
  await requireFullAdmin();
  const rows = cleanRows(input?.rows, IMPORT_MAX_ROWS);
  if (!rows) return { ok: false, error: `The file can have at most ${IMPORT_MAX_ROWS.toLocaleString("en-IN")} rows. Split it and import each part.` };
  if (!rows.length) return { ok: false, error: "The file has no rows to import." };
  const opts = cleanOptions(input?.options);
  const phones = [...new Set(rows.map((r) => normalizeIndianPhone(r.values.phone ?? "")).filter((p): p is string => Boolean(p)))];
  const ctx = await loadContext(phones);
  if (!ctx.sources.some((s) => s.key === opts.defaultSource)) return { ok: false, error: "Choose a default source." };

  const seen = new Map<string, number>();
  const out: ImportRowCheck[] = rows.map((r) => {
    const { errors, warnings, lead } = checkRow(r.values, ctx, opts);
    const base = { line: r.line, name: lead?.name ?? (r.values.name ?? "").trim(), phone: lead?.phone ?? (r.values.phone ?? "").trim(), errors, warnings };
    if (!lead) return { ...base, action: "error" as const };
    const first = seen.get(lead.phone);
    if (first !== undefined) return { ...base, action: "skip" as const, warnings: [`Same phone number as row ${first}; only the first is imported.`, ...warnings] };
    seen.set(lead.phone, r.line);
    const existing = ctx.existing.get(lead.phone);
    if (!existing) return { ...base, action: "new" as const };
    return {
      ...base,
      action: opts.duplicates === "update" ? ("update" as const) : ("skip" as const),
      existingName: existing.name,
      trashed: Boolean(existing.deleted_at),
    };
  });
  const counts = { new: 0, update: 0, skip: 0, error: 0 };
  for (const r of out) counts[r.action]++;
  return { ok: true, rows: out, counts };
}

/** Imports one batch of rows (call previewImport first; rows already skipped in the preview are not sent). */
export async function runImportBatch(input: { rows: ImportRowInput[]; options: ImportOptions }): Promise<ImportBatchResult> {
  const admin = await requireFullAdmin();
  const rows = cleanRows(input?.rows, IMPORT_BATCH);
  if (!rows) return { ok: false, error: `Send at most ${IMPORT_BATCH} rows at a time.` };
  const opts = cleanOptions(input?.options);
  const phones = [...new Set(rows.map((r) => normalizeIndianPhone(r.values.phone ?? "")).filter((p): p is string => Boolean(p)))];
  const ctx = await loadContext(phones);
  const defaultSource = ctx.sources.some((s) => s.key === opts.defaultSource) ? opts.defaultSource : "import";

  const results: ImportRowResult[] = [];
  for (const r of rows) {
    const { errors, lead } = checkRow(r.values, ctx, opts);
    const fail = (message: string): ImportRowResult => ({ line: r.line, outcome: "failed", name: lead?.name ?? r.values.name ?? "", message, clientId: null, agent: null });
    if (!lead) {
      results.push(fail(errors.join(" ")));
      continue;
    }
    try {
      // Re-read: an earlier row of this batch (or someone else) may have added the number.
      const existing = await db.one<Client>("SELECT * FROM clients WHERE phone = ?", [lead.phone]);
      if (existing && opts.duplicates === "skip") {
        results.push({ line: r.line, outcome: "skipped", name: lead.name, message: existing.deleted_at ? "Number belongs to a lead in Trash." : "Number already on file.", clientId: existing.id, agent: null });
        continue;
      }
      const res = existing ? await updateLead(existing, lead, r.line, opts, admin.userId) : await createLead(lead, r.line, opts, defaultSource, admin.userId);
      results.push(res);
    } catch (err) {
      console.error("[import] row failed", r.line, err);
      results.push(fail("Something went wrong saving this row."));
    }
  }
  revalidatePath("/admin/clients");
  return { ok: true, results };
}

async function holderName(clientId: string) {
  const h = await db.one<{ name: string | null; email: string | null }>(
    "SELECT u.name, u.email FROM clients c JOIN users u ON u.id = c.assigned_to WHERE c.id = ?",
    [clientId],
  );
  return h ? (h.name ?? h.email) : null;
}

async function addTags(clientId: string, tags: Tag[], actorId: string) {
  const added: string[] = [];
  for (const t of tags) {
    const res = await db.run("INSERT IGNORE INTO client_tags (client_id, tag_id, created_by) VALUES (?, ?, ?)", [clientId, t.id, actorId]);
    if (res.affectedRows) added.push(t.label);
  }
  if (added.length) await logClientActivity({ clientId, type: "tag", body: `Tag added: ${added.join(", ")}`, actorId });
}

/** Gives the lead to the file's agent, only while it still has the owner we saw. */
async function assignTo(clientId: string, agent: Agent, current: string | null, actorId: string) {
  if (current === agent.id) return;
  const res = await db.run(
    `UPDATE clients SET assigned_to = ?,
            next_follow_up = CASE WHEN status NOT IN ('won', 'lost') THEN COALESCE(next_follow_up, ?) ELSE next_follow_up END
      WHERE id = ? AND assigned_to <=> ?`,
    [agent.id, new Date(Date.now() + FIRST_CALLBACK_MS), clientId, current],
  );
  if (!res.affectedRows) return;
  await db.update("users", { last_assigned_at: new Date() }, "id = ?", [agent.id]);
  await logClientActivity({ clientId, type: "assigned", body: `Assigned to ${agent.name ?? agent.email} (CSV import)`, actorId });
}

async function createLead(lead: Lead, line: number, opts: ImportOptions, defaultSource: string, actorId: string): Promise<ImportRowResult> {
  const res = await createOrMergeLead({
    name: lead.name,
    phone: lead.phone,
    email: lead.email ?? null,
    type: lead.type ?? null,
    desk: lead.desk ?? null,
    stage: lead.stage ?? null,
    source: lead.source ?? defaultSource,
    listingType: lead.listingType ?? null,
    propertyTypes: lead.propertyTypes,
    localities: lead.localities ?? null,
    bedrooms: lead.bedrooms ?? null,
    budgetMin: lead.budgetMin ?? null,
    budgetMax: lead.budgetMax ?? null,
    notes: lead.notes ?? null,
    customFields: Object.keys(lead.custom).length ? lead.custom : undefined,
    message: `Imported from ${opts.fileName}, row ${line}.`,
    activityType: "import",
    actorId,
    // With an agent in the file, assign after; otherwise rules / desk round-robin now.
    assign: !lead.agent,
  });
  if (!res.ok) {
    const why = res.error === "invalid_phone" ? "Invalid phone number." : res.error === "invalid_name" ? "Name is missing." : "Could not save this row.";
    return { line, outcome: "failed", name: lead.name, message: why, clientId: null, agent: null };
  }
  const extra: Record<string, unknown> = {};
  if (lead.altPhone) extra.alt_phone = lead.altPhone;
  if (lead.temperature) extra.temperature = lead.temperature;
  if (Object.keys(extra).length) await db.update("clients", extra, "id = ? AND deleted_at IS NULL", [res.clientId]);
  if (lead.agent) {
    const now = await db.one<{ assigned_to: string | null }>("SELECT assigned_to FROM clients WHERE id = ?", [res.clientId]);
    await assignTo(res.clientId, lead.agent, now?.assigned_to ?? null, actorId);
    // Settles the desk; the lead keeps the agent just given.
    await assignLead(res.clientId, { actorId }).catch((err) => console.error("[import] assign failed", err));
  }
  await addTags(res.clientId, lead.tags, actorId);
  // A number that arrived meanwhile from elsewhere is merged rather than duplicated.
  const outcome = res.created ? "created" : "updated";
  const message = res.created ? null : res.restored ? "Merged into a lead restored from Trash." : "Merged into an existing lead.";
  return { line, outcome, name: lead.name, message, clientId: res.clientId, agent: await holderName(res.clientId) };
}

const LABELS: Record<string, string> = {
  name: "name",
  email: "email",
  alt_phone: "other phone",
  type: "type",
  desk: "desk",
  source: "source",
  temperature: "temperature",
  listing_type: "buy or rent",
  property_types: "property types",
  localities: "localities",
  bedrooms: "bedrooms",
  budget_min: "budget from",
  budget_max: "budget up to",
  notes: "notes",
  custom_json: "custom fields",
};

/** Update mode: the file's non-empty values replace what is on file. */
async function updateLead(existing: Client, lead: Lead, line: number, opts: ImportOptions, actorId: string): Promise<ImportRowResult> {
  let restored = false;
  if (existing.deleted_at) restored = (await restoreFromTrash([existing.id], actorId)).length > 0;

  const set: Record<string, unknown> = {};
  const put = (col: string, value: unknown, current: unknown) => {
    if (value === undefined) return;
    if (JSON.stringify(value) !== JSON.stringify(current ?? null)) set[col] = value;
  };
  put("name", lead.name, existing.name);
  put("email", lead.email, existing.email);
  put("alt_phone", lead.altPhone, existing.alt_phone);
  // The import's default type / desk are for new leads; an existing lead keeps its own.
  if (!lead.typeIsDefault) put("type", lead.type, existing.type);
  if (!lead.deskIsDefault) put("desk", lead.desk, existing.desk);
  put("source", lead.source, existing.source);
  put("temperature", lead.temperature, existing.temperature);
  put("listing_type", lead.listingType, existing.listing_type);
  put("property_types", lead.propertyTypes, existing.property_types);
  put("localities", lead.localities, existing.localities);
  put("bedrooms", lead.bedrooms, existing.bedrooms);
  put("budget_min", lead.budgetMin, existing.budget_min);
  put("budget_max", lead.budgetMax, existing.budget_max);
  // Notes written by staff are never overwritten: new text goes on the timeline instead.
  let noteForTimeline: string | null = null;
  if (lead.notes && lead.notes !== existing.notes) {
    if (!existing.notes) set.notes = lead.notes;
    else noteForTimeline = lead.notes;
  }
  if (Object.keys(lead.custom).length) {
    const merged = { ...(existing.custom_json ?? {}), ...lead.custom };
    put("custom_json", merged, existing.custom_json);
  }

  // A desk or type change can leave the lead on a stage its new desk doesn't have: back to "new".
  const after = {
    desk: (set.desk as Desk | undefined) ?? existing.desk,
    type: (set.type as ClientType | undefined) ?? existing.type,
    listing_type: (set.listing_type as ListingType | undefined) ?? existing.listing_type,
  };
  const newDesk = clientDesk(after);
  const stageOk = Boolean(findStage((await stageMap())[newDesk], existing.status));
  if (!stageOk) Object.assign(set, { status: "new", lost_reason: null });

  if (Object.keys(set).length) {
    // Race-safe when the stage is reset: only if nobody moved the lead meanwhile.
    const changed = stageOk
      ? await db.update("clients", set, "id = ?", [existing.id])
      : await db.update("clients", set, "id = ? AND status = ?", [existing.id, existing.status]);
    if (!changed && !stageOk) return { line, outcome: "failed", name: lead.name, message: "Someone changed this lead while importing. Try the row again.", clientId: existing.id, agent: null };
  }
  const fields = Object.keys(set)
    .filter((k) => LABELS[k])
    .map((k) => LABELS[k]);
  await logClientActivity({
    clientId: existing.id,
    type: "import",
    body: `Updated from ${opts.fileName}, row ${line}${fields.length ? `: ${fields.join(", ")}` : " (no changes)"}.`,
    actorId,
  });
  if (noteForTimeline) await logClientActivity({ clientId: existing.id, type: "note", body: noteForTimeline, actorId });

  const status = stageOk ? existing.status : "new";
  if (lead.stage && lead.stage !== status) {
    await changeClientStage({ id: existing.id, status, ...after }, lead.stage, {
      actorId,
      lostReason: lead.stage === "lost" ? "Imported as lost" : null,
      note: "From CSV import.",
    });
  }
  if (lead.agent) await assignTo(existing.id, lead.agent, existing.assigned_to, actorId);
  // Unassigned (or held by someone who left): rules, then the desk round-robin.
  await assignLead(existing.id, { actorId }).catch((err) => console.error("[import] assign failed", err));
  await addTags(existing.id, lead.tags, actorId);
  return {
    line,
    outcome: "updated",
    name: lead.name,
    message: restored ? "Restored from Trash and updated." : fields.length ? null : "Already up to date.",
    clientId: existing.id,
    agent: await holderName(existing.id),
  };
}
