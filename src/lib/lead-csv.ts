// Lead CSV import / export helpers (feature: bulk actions, CSV import / export, trash).
// Plain module (no server imports): the import page parses the file and guesses the
// column mapping in the browser; the server actions re-validate every value.

/** Most rows one import may carry. Bigger files are split by the user. */
export const IMPORT_MAX_ROWS = 5000;
/** Largest CSV the import page accepts. */
export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
/** Rows sent to the server per import call (each call re-checks the session). */
export const IMPORT_BATCH = 50;

/**
 * Parses CSV text (RFC 4180: quoted fields, "" escapes, CRLF / LF, commas inside quotes).
 * Also accepts semicolon- or tab-separated files (Excel in some locales) when the header
 * line has more of those than commas. Drops a UTF-8 BOM and fully blank lines.
 */
export function parseCsv(input: string): string[][] {
  let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  text = text.replace(/\r\n?/g, "\n");
  const firstLine = text.slice(0, text.indexOf("\n") === -1 ? text.length : text.indexOf("\n"));
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const sep = count(";") > count(",") && count(";") >= count("\t") ? ";" : count("\t") > count(",") ? "\t" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/** One CSV cell, quoted, with spreadsheet formula injection neutralised. */
export function csvCell(v: unknown) {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Undo csvCell's formula guard ("'+91…" → "+91…") on values read back in. */
export function uncell(v: string) {
  return v.replace(/^'(?=[=+\-@])/, "").trim();
}

// ---------------------------------------------------------------------------
// Import fields
// ---------------------------------------------------------------------------

export type ImportFieldKey =
  | "name"
  | "phone"
  | "alt_phone"
  | "email"
  | "type"
  | "source"
  | "desk"
  | "stage"
  | "temperature"
  | "listing_type"
  | "property_types"
  | "localities"
  | "bedrooms"
  | "budget_min"
  | "budget_max"
  | "notes"
  | "tags"
  | "agent_email";

export type ImportField = { key: string; label: string; required?: boolean; hint?: string; aliases: string[] };

/** The lead fields a CSV column can fill (custom fields are added as "cf:<field_key>"). */
export const IMPORT_FIELDS: (ImportField & { key: ImportFieldKey })[] = [
  { key: "name", label: "Name", required: true, aliases: ["name", "fullname", "leadname", "clientname", "customer", "customername", "contactname", "firstname"] },
  { key: "phone", label: "Phone", required: true, hint: "Indian mobile, any format", aliases: ["phone", "mobile", "mobileno", "mobilenumber", "phonenumber", "phoneno", "contact", "contactnumber", "whatsapp", "cell"] },
  { key: "alt_phone", label: "Other phone", aliases: ["altphone", "alternatephone", "otherphone", "phone2", "secondaryphone", "alternatenumber"] },
  { key: "email", label: "Email", aliases: ["email", "emailaddress", "mail", "emailid"] },
  { key: "type", label: "Client type", hint: "buyer, tenant, seller, landlord, investor", aliases: ["type", "clienttype", "leadtype", "category"] },
  { key: "source", label: "Source", hint: "a lead source name or key", aliases: ["source", "leadsource", "channel", "medium"] },
  { key: "desk", label: "Desk", hint: "sale, rent or buy", aliases: ["desk", "pipeline", "team"] },
  { key: "stage", label: "Stage", hint: "a stage of the lead's desk", aliases: ["stage", "status", "leadstage", "leadstatus", "pipelinestage"] },
  { key: "temperature", label: "Temperature", hint: "hot, warm or cold", aliases: ["temperature", "heat", "priority", "rating"] },
  { key: "listing_type", label: "Buy or rent", hint: "sale or rent", aliases: ["listingtype", "lookingfor", "purpose", "saleorrent", "buyorrent", "intent"] },
  { key: "property_types", label: "Property types", hint: "separate with ;", aliases: ["propertytype", "propertytypes", "property", "unittype"] },
  { key: "localities", label: "Localities", aliases: ["localities", "locality", "location", "locations", "area", "areas", "preferredlocation", "city"] },
  { key: "bedrooms", label: "Bedrooms", hint: "e.g. 3 or 3 BHK", aliases: ["bedrooms", "bhk", "beds", "bedroom", "configuration"] },
  { key: "budget_min", label: "Budget from", hint: "e.g. 45 L, 1.2 Cr, 25000", aliases: ["budgetmin", "minbudget", "budgetfrom", "minprice", "pricefrom"] },
  { key: "budget_max", label: "Budget up to", hint: "e.g. 60 L, 1.5 Cr", aliases: ["budget", "budgetmax", "maxbudget", "budgetto", "budgetupto", "maxprice", "priceto", "price"] },
  { key: "notes", label: "Notes", aliases: ["notes", "note", "remarks", "comments", "comment", "description", "requirement", "message"] },
  { key: "tags", label: "Tags", hint: "existing tags, separate with ;", aliases: ["tags", "tag", "labels", "label"] },
  { key: "agent_email", label: "Agent email", hint: "an active agent's email", aliases: ["agentemail", "agent", "assignedto", "assignee", "owner", "owneremail", "salesperson"] },
];

/** Header text reduced to letters and digits, for matching. */
export function canonHeader(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Guesses which CSV column fills which field (by header aliases, then custom field
 * labels). Returns { fieldKey: columnIndex }; each column is used once.
 */
export function guessMapping(headers: string[], extra: { key: string; label: string }[] = []): Record<string, number> {
  const canon = headers.map(canonHeader);
  const used = new Set<number>();
  const out: Record<string, number> = {};
  const take = (key: string, names: string[]) => {
    for (const name of names) {
      const i = canon.findIndex((h, idx) => h === name && !used.has(idx));
      if (i !== -1) {
        out[key] = i;
        used.add(i);
        return;
      }
    }
  };
  for (const f of IMPORT_FIELDS) take(f.key, [canonHeader(f.label), ...f.aliases]);
  for (const f of extra) take(f.key, [canonHeader(f.label), canonHeader(f.key.replace(/^cf:/, ""))]);
  return out;
}

// ---------------------------------------------------------------------------
// Value parsing (shared so the preview and the import agree)
// ---------------------------------------------------------------------------

/**
 * Rupee amounts as people write them: "45,00,000", "₹45 L", "1.2 Cr", "1.2 crore",
 * "25k", "60 lakhs". Returns whole rupees, or null when it isn't an amount.
 */
export function parseAmount(raw: string): number | null {
  const s = raw.toLowerCase().replace(/[₹,\s]|rs\.?|inr/g, "");
  if (!s) return null;
  const m = /^(\d+(?:\.\d+)?)(cr|crore|crores|l|lac|lacs|lakh|lakhs|k|thousand)?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  const mult = unit.startsWith("c") ? 1e7 : unit.startsWith("l") ? 1e5 : unit.startsWith("k") || unit === "thousand" ? 1e3 : 1;
  const value = Math.round(n * mult);
  return Number.isFinite(value) && value > 0 && value <= 10_000_000_000 ? value : null;
}

/** "3", "3 BHK", "3bhk" → 3. */
export function parseBedrooms(raw: string): number | null {
  const m = /^(\d{1,2})\s*(bhk|bed|beds|bedrooms?|rk)?$/i.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 20 ? n : null;
}

/** "a; b, c" → ["a", "b", "c"] (semicolons, commas or pipes). */
export function splitList(raw: string) {
  return raw
    .split(/[;,|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Loose match of a value against options by key or label ("Site visit" = "site_visit"). */
export function matchOption<T extends { value: string; label: string }>(options: T[], raw: string): T | undefined {
  const c = canonHeader(raw);
  if (!c) return undefined;
  return options.find((o) => canonHeader(o.value) === c || canonHeader(o.label) === c);
}

// ---------------------------------------------------------------------------
// Import payloads (browser ⇄ import-actions.ts)
// ---------------------------------------------------------------------------

/** One CSV row after mapping: { fieldKey or "cf:<field_key>": raw text }, with its line in the file. */
export type ImportRowInput = { line: number; values: Record<string, string> };

export type ImportOptions = {
  /** A phone number already on file: update that lead with the file's values, or leave it alone. */
  duplicates: "update" | "skip";
  /** lead_sources key for rows without a (known) source. */
  defaultSource: string;
  /** Client type for rows without one; "" = buyer (tenant when they want to rent). */
  defaultType: string;
  /** Desk for rows without one; "" = worked out from the client type. */
  defaultDesk: string;
  fileName: string;
};

export type ImportRowCheck = {
  line: number;
  /** new = will be added; update = updates the lead with this number; skip = left alone; error = can't be imported. */
  action: "new" | "update" | "skip" | "error";
  name: string;
  phone: string;
  /** Why the row can't be imported. */
  errors: string[];
  /** Values that will be dropped or replaced by a default. */
  warnings: string[];
  /** Name on file when the number already exists. */
  existingName?: string | null;
  /** The number belongs to a lead in Trash (update mode restores it). */
  trashed?: boolean;
};

export type ImportPreview =
  | { ok: true; rows: ImportRowCheck[]; counts: Record<ImportRowCheck["action"], number> }
  | { ok: false; error: string };

export type ImportRowResult = {
  line: number;
  outcome: "created" | "updated" | "skipped" | "failed";
  name: string;
  message: string | null;
  clientId: string | null;
  /** Who holds the lead after the import (name), if anyone. */
  agent: string | null;
};

export type ImportBatchResult = { ok: true; results: ImportRowResult[] } | { ok: false; error: string };
