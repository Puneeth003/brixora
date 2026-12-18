import "server-only";
import { lookup } from "node:dns/promises";
import { after } from "next/server";
import { db, uuid } from "./db";
import { changeClientStage, logClientActivity } from "./crm";
import { clientDesk, clientDeskExpr } from "./desks";
import { formatPrice } from "./format";
import { sendMail } from "./mail";
import { draftMatches, listingWentLive } from "./lead-matches";
import { nextAssignee } from "./assign";
import { stageMap } from "./lead-stages";
import { mergedStages, stageLabel } from "./lead-stages-shared";
import { ensureConversation, inboxSettings, isBusinessHours, sendChatTemplate, sendChatText, windowOpen } from "./wa-inbox";
import {
  CONDITIONS,
  MAX_STEPS,
  MESSAGE_STEPS,
  branchStart,
  findStep,
  flatten,
  isStepType,
  isLeadTrigger,
  isTriggerType,
  list,
  describeSend,
  nextAfter,
  sendMode,
  stepMeta,
  stepProblem,
  str,
  triggerProblem,
  waitMs,
  type Step,
  type StepConfig,
  type Trigger,
  type TriggerType,
} from "./automation-types";
import type { Client } from "./types";

// Automations (More → Automations): Make.com / Zapier style journeys, migration 020.
// Events are read from the tables that already record them, so every way a lead can arrive
// or change is covered (website, imports, bulk edits, other automations):
//   new lead       clients.created_at
//   stage changed  client_stage_changes (kept by a database trigger)
//   WhatsApp in    wa_chat_messages (direction 'in')
//   tag added      client_tags.created_at
// processAutomations() runs from the every-minute cron and straight after a WhatsApp
// message arrives. Each event starts a journey once (unique automation + event key).

export type AutomationRow = {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  enabled_at: string | null;
  trigger_type: TriggerType;
  trigger_config: string | null;
  steps: string | null;
  once_per_lead: boolean;
  runs_total: number;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Automation = Omit<AutomationRow, "trigger_config" | "steps"> & { trigger: Trigger; stepList: Step[] };

export type RunRow = {
  id: string;
  automation_id: string;
  event_key: string;
  client_id: string | null;
  phone: string | null;
  status: "running" | "waiting" | "done" | "failed" | "stopped";
  step_id: string | null;
  waiting_reply: boolean;
  resume_at: string | null;
  context: string | null;
  log: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

export type RunLogEntry = { at: string; step: string | null; label: string; ok: boolean; text: string };

const json = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export function parseAutomation(r: AutomationRow): Automation {
  const { trigger_config, steps, ...rest } = r;
  return { ...rest, trigger: { type: r.trigger_type, config: json<StepConfig>(trigger_config, {}) }, stepList: json<Step[]>(steps, []) };
}

export async function loadAutomation(id: string) {
  const r = await db.one<AutomationRow>("SELECT * FROM automations WHERE id = ?", [id]);
  return r ? parseAutomation(r) : null;
}

// ---------------------------------------------------------------------------
// Saving: clean whatever the browser sent
// ---------------------------------------------------------------------------

const STEP_ID = /^s[a-z0-9]{1,20}$/;

function cleanConfig(raw: unknown): StepConfig {
  const out: StepConfig = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 30)) {
    if (!/^[a-zA-Z]{1,20}$/.test(k)) continue;
    if (typeof v === "string") out[k] = v.slice(0, 2000);
    else if (Array.isArray(v)) out[k] = v.slice(0, 20).map((x) => String(x ?? "").slice(0, 1000));
  }
  return out;
}

/** Steps from the builder, checked: known types, unique ids, at most MAX_STEPS, 6 levels deep. */
export function cleanSteps(raw: unknown): { ok: true; steps: Step[] } | { ok: false; error: string } {
  const seen = new Set<string>();
  let count = 0;
  const walk = (v: unknown, depth: number): Step[] | string => {
    if (!Array.isArray(v)) return [];
    if (depth > 6) return "If / else can be nested up to 6 levels.";
    const out: Step[] = [];
    for (const x of v) {
      const s = x as Partial<Step>;
      if (!s || !isStepType(s.type) || typeof s.id !== "string" || !STEP_ID.test(s.id) || seen.has(s.id)) return "One of the steps is broken. Reload the page.";
      seen.add(s.id);
      if (++count > MAX_STEPS) return `A journey can have up to ${MAX_STEPS} steps.`;
      const step: Step = { id: s.id, type: s.type, config: cleanConfig(s.config) };
      if (s.type === "condition") {
        const yes = walk(s.yes, depth + 1);
        const no = walk(s.no, depth + 1);
        if (typeof yes === "string") return yes;
        if (typeof no === "string") return no;
        step.yes = yes;
        step.no = no;
      }
      out.push(step);
    }
    return out;
  };
  const steps = walk(raw, 0);
  return typeof steps === "string" ? { ok: false, error: steps } : { ok: true, steps };
}

export function cleanTrigger(raw: unknown): Trigger | null {
  const t = raw as Partial<Trigger> | null;
  if (!t || !isTriggerType(t.type)) return null;
  return { type: t.type, config: cleanConfig(t.config) };
}

/** What stops a journey from being switched on (null = ready). */
export function journeyProblem(trigger: Trigger, steps: Step[]) {
  const t = triggerProblem(trigger);
  if (t) return `Trigger: ${t}`;
  if (!steps.length) return "Add at least one step.";
  for (const s of flatten(steps)) {
    const p = stepProblem(s);
    if (p) return `${stepMeta(s.type).label}: ${p}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Events → runs
// ---------------------------------------------------------------------------

const MARKS_KEY = "automation_marks";
/** Re-read this far back each scan so rows committed late aren't missed (the event key stops repeats). */
const LOOKBACK_MS = 3 * 60_000;
const BATCH = 300;
const STOP_WORDS = ["STOP", "UNSUBSCRIBE", "STOP PROMOTIONS", "START", "SUBSCRIBE"];

/** How far each event source has been read: timestamps, except stage changes (row id). */
type Marks = { lead?: string; stage?: number; wa?: string; tag?: string; asg?: string; visit?: string; visitUpd?: string; enq?: string; optout?: string; bcr?: string; waf?: string; lst?: string; deal?: string };
type DateMark = "lead" | "wa" | "tag" | "asg" | "visit" | "visitUpd" | "enq" | "optout" | "bcr" | "waf" | "lst" | "deal";
/** Triggers read from a table in order (the others are checked per automation: quiet, follow-up). */
const SCANNED: { type: TriggerType; mark: DateMark | "stage" }[] = [
  { type: "lead_created", mark: "lead" },
  { type: "stage_changed", mark: "stage" },
  { type: "whatsapp_received", mark: "wa" },
  { type: "tag_added", mark: "tag" },
  { type: "lead_assigned", mark: "asg" },
  { type: "visit_booked", mark: "visit" },
  { type: "visit_updated", mark: "visitUpd" },
  { type: "enquiry_received", mark: "enq" },
  { type: "wa_opted_out", mark: "optout" },
  { type: "broadcast_replied", mark: "bcr" },
  { type: "wa_failed", mark: "waf" },
  { type: "listing_event", mark: "lst" },
  { type: "deal_event", mark: "deal" },
];
/** Checked per automation each pass (their own hours / days). */
const TIMED: TriggerType[] = ["lead_quiet", "follow_up_due", "visit_upcoming", "reminder_overdue", "listing_expiring", "schedule"];

type Event = { key: string; at: string; clientId: string | null; phone: string | null; data: Record<string, string> };

async function readMarks(): Promise<Marks> {
  const row = await db.one<{ value: string }>("SELECT value FROM app_config WHERE name = ?", [MARKS_KEY]);
  return json<Marks>(row?.value, {});
}

async function saveMarks(m: Marks) {
  await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [MARKS_KEY, JSON.stringify(m)]);
}

const iso = (v: string | Date) => (v instanceof Date ? v : new Date(v)).toISOString();
const since = (mark: string) => new Date(new Date(mark).getTime() - LOOKBACK_MS);

function matches(a: Automation, e: Event): boolean {
  const c = a.trigger.config;
  switch (a.trigger.type) {
    case "lead_created": {
      const sources = list(c.sources);
      if (sources.length && !sources.includes(e.data.source)) return false;
      return !str(c.desk) || str(c.desk) === e.data.desk;
    }
    case "stage_changed":
      return str(c.to) === e.data.to && (!str(c.from) || str(c.from) === e.data.from);
    case "whatsapp_received": {
      const text = (e.data.body ?? "").trim().toLowerCase();
      if (STOP_WORDS.includes(text.toUpperCase())) return false;
      const kind = str(c.kind) || "any";
      if (kind !== "any" && (kind === "media" ? !["image", "video", "audio", "document"].includes(e.data.kind) : kind === "button" ? !["button", "interactive"].includes(e.data.kind) : e.data.kind !== kind)) return false;
      if (str(c.first) === "1" && e.data.first !== "1") return false;
      const kw = str(c.keyword).trim().toLowerCase();
      const mode = str(c.match) || "any";
      if (mode === "any" || !kw) return true;
      return mode === "exact" ? text === kw : text.includes(kw);
    }
    case "tag_added":
      return str(c.tag) === e.data.tag;
    case "lead_assigned":
      return !str(c.user) || str(c.user) === e.data.owner;
    case "visit_booked":
      return true;
    case "visit_updated":
      return list(c.statuses).includes(e.data.status);
    case "lead_quiet":
      return !str(c.stage) || str(c.stage) === e.data.stage;
    case "follow_up_due":
    case "visit_upcoming":
    case "reminder_overdue":
    case "schedule":
    case "wa_opted_out":
    case "wa_failed":
      return true;
    case "enquiry_received":
      return !str(c.listingType) || str(c.listingType) === e.data.listing_type;
    case "broadcast_replied":
      return !str(c.broadcast) || str(c.broadcast) === e.data.broadcast_id;
    case "listing_event":
    case "listing_expiring": {
      if (a.trigger.type === "listing_event" && !list(c.events).includes(e.data.event)) return false;
      if (str(c.listingType) && str(c.listingType) !== e.data.listing_type) return false;
      const area = str(c.locality).trim().toLowerCase();
      return !area || (e.data.locality ?? "").toLowerCase().includes(area);
    }
    case "deal_event":
      return list(c.events).includes(e.data.event) && (!str(c.dealType) || str(c.dealType) === e.data.deal_type);
  }
}

async function eventsFor(type: TriggerType, marks: Marks): Promise<Event[]> {
  switch (type) {
    case "lead_created": {
      const rows = await db.all<Pick<Client, "id" | "phone" | "source" | "desk" | "type" | "listing_type"> & { created_at: string }>(
        "SELECT id, phone, source, desk, type, listing_type, created_at FROM clients WHERE created_at >= ? AND deleted_at IS NULL ORDER BY created_at LIMIT ?",
        [since(marks.lead!), BATCH],
      );
      if (rows.length) marks.lead = iso(rows[rows.length - 1].created_at);
      return rows.map((r) => ({ key: `lead:${r.id}`, at: r.created_at, clientId: r.id, phone: r.phone, data: { source: r.source ?? "", desk: clientDesk(r) } }));
    }
    case "stage_changed": {
      const rows = await db.all<{ id: number; client_id: string | null; from_stage: string | null; to_stage: string; changed_at: string; phone: string | null }>(
        `SELECT sc.id, sc.client_id, sc.from_stage, sc.to_stage, sc.changed_at, c.phone
           FROM client_stage_changes sc JOIN clients c ON c.id = sc.client_id
          WHERE sc.id > ? AND c.deleted_at IS NULL ORDER BY sc.id LIMIT ?`,
        [marks.stage ?? 0, BATCH],
      );
      if (rows.length) marks.stage = rows[rows.length - 1].id;
      return rows.map((r) => ({ key: `stage:${r.id}`, at: r.changed_at, clientId: r.client_id, phone: r.phone, data: { from: r.from_stage ?? "", to: r.to_stage } }));
    }
    case "whatsapp_received": {
      const rows = await db.all<{ id: string; phone: string; body: string | null; kind: string; first: number; created_at: string; client_id: string | null }>(
        `SELECT m.id, m.phone, m.body, m.kind, m.created_at,
                NOT EXISTS (SELECT 1 FROM wa_chat_messages e WHERE e.phone = m.phone AND e.direction = 'in' AND e.created_at < m.created_at) AS first,
                COALESCE(w.client_id, (SELECT c.id FROM clients c WHERE c.phone = m.phone AND c.deleted_at IS NULL LIMIT 1)) AS client_id
           FROM wa_chat_messages m LEFT JOIN wa_conversations w ON w.phone = m.phone
          WHERE m.direction = 'in' AND m.created_at >= ? ORDER BY m.created_at LIMIT ?`,
        [since(marks.wa!), BATCH],
      );
      if (rows.length) marks.wa = iso(rows[rows.length - 1].created_at);
      return rows.map((r) => ({ key: `wa:${r.id}`, at: r.created_at, clientId: r.client_id, phone: r.phone, data: { body: r.body ?? "", kind: r.kind, first: Number(r.first) ? "1" : "0" } }));
    }
    case "tag_added": {
      const rows = await db.all<{ client_id: string; tag_id: number; created_at: string; phone: string }>(
        `SELECT ct.client_id, ct.tag_id, ct.created_at, c.phone FROM client_tags ct JOIN clients c ON c.id = ct.client_id
          WHERE ct.created_at >= ? AND c.deleted_at IS NULL ORDER BY ct.created_at LIMIT ?`,
        [since(marks.tag!), BATCH],
      );
      if (rows.length) marks.tag = iso(rows[rows.length - 1].created_at);
      return rows.map((r) => ({ key: `tag:${r.client_id}:${r.tag_id}:${new Date(r.created_at).getTime()}`, at: r.created_at, clientId: r.client_id, phone: r.phone, data: { tag: String(r.tag_id) } }));
    }
    case "lead_assigned": {
      // Every assignment (rules, round-robin, by hand, by a journey) is on the lead's timeline.
      const rows = await db.all<{ id: string; client_id: string; created_at: string; phone: string; assigned_to: string | null }>(
        `SELECT a.id, a.client_id, a.created_at, c.phone, c.assigned_to FROM client_activities a JOIN clients c ON c.id = a.client_id
          WHERE a.type = 'assigned' AND a.created_at >= ? AND c.deleted_at IS NULL AND c.assigned_to IS NOT NULL ORDER BY a.created_at LIMIT ?`,
        [since(marks.asg!), BATCH],
      );
      if (rows.length) marks.asg = iso(rows[rows.length - 1].created_at);
      return rows.map((r) => ({ key: `asg:${r.id}`, at: r.created_at, clientId: r.client_id, phone: r.phone, data: { owner: r.assigned_to ?? "" } }));
    }
    case "visit_booked": {
      const rows = await db.all<{ id: string; client_id: string; created_at: string; phone: string; status: string }>(
        `SELECT v.id, v.client_id, v.created_at, c.phone, v.status FROM lead_visits v JOIN clients c ON c.id = v.client_id
          WHERE v.created_at >= ? AND c.deleted_at IS NULL ORDER BY v.created_at LIMIT ?`,
        [since(marks.visit!), BATCH],
      );
      if (rows.length) marks.visit = iso(rows[rows.length - 1].created_at);
      return rows.map((r) => ({ key: `visit:${r.id}`, at: r.created_at, clientId: r.client_id, phone: r.phone, data: { status: r.status } }));
    }
    case "visit_updated": {
      const rows = await db.all<{ id: string; client_id: string; updated_at: string; phone: string; status: string }>(
        `SELECT v.id, v.client_id, v.updated_at, c.phone, v.status FROM lead_visits v JOIN clients c ON c.id = v.client_id
          WHERE v.updated_at >= ? AND v.status IN ('done', 'no_show', 'cancelled') AND c.deleted_at IS NULL ORDER BY v.updated_at LIMIT ?`,
        [since(marks.visitUpd!), BATCH],
      );
      if (rows.length) marks.visitUpd = iso(rows[rows.length - 1].updated_at);
      return rows.map((r) => ({ key: `visitupd:${r.id}:${r.status}`, at: r.updated_at, clientId: r.client_id, phone: r.phone, data: { status: r.status } }));
    }
    case "enquiry_received": {
      const rows = await db.all<{ id: string; client_id: string; created_at: string; phone: string; property_id: string | null; listing_type: string | null }>(
        `SELECT a.id, a.client_id, a.created_at, c.phone, a.property_id, p.listing_type FROM client_activities a JOIN clients c ON c.id = a.client_id
           LEFT JOIN properties p ON p.id = a.property_id
          WHERE a.type = 'enquiry' AND a.created_at >= ? AND c.deleted_at IS NULL ORDER BY a.created_at LIMIT ?`,
        [since(marks.enq!), BATCH],
      );
      if (rows.length) marks.enq = iso(rows[rows.length - 1].created_at);
      return rows.map((r) => ({ key: `enq:${r.id}`, at: r.created_at, clientId: r.client_id, phone: r.phone, data: { property_id: r.property_id ?? "", listing_type: r.listing_type ?? "" } }));
    }
    case "wa_opted_out": {
      const rows = await db.all<{ phone: string; created_at: string; client_id: string | null }>(
        `SELECT o.phone, o.created_at, (SELECT c.id FROM clients c WHERE c.phone = o.phone AND c.deleted_at IS NULL LIMIT 1) AS client_id
           FROM wa_optouts o WHERE o.created_at >= ? ORDER BY o.created_at LIMIT ?`,
        [since(marks.optout!), BATCH],
      );
      if (rows.length) marks.optout = iso(rows[rows.length - 1].created_at);
      return rows.map((r) => ({ key: `optout:${r.phone}:${new Date(r.created_at).getTime()}`, at: r.created_at, clientId: r.client_id, phone: r.phone, data: {} }));
    }
    case "broadcast_replied": {
      const rows = await db.all<{ broadcast_id: string; phone: string; replied_at: string; client_id: string | null }>(
        `SELECT r.broadcast_id, r.phone, r.replied_at, (SELECT c.id FROM clients c WHERE c.phone = r.phone AND c.deleted_at IS NULL LIMIT 1) AS client_id
           FROM broadcast_recipients r WHERE r.replied_at >= ? ORDER BY r.replied_at LIMIT ?`,
        [since(marks.bcr!), BATCH],
      );
      if (rows.length) marks.bcr = iso(rows[rows.length - 1].replied_at);
      return rows.map((r) => ({ key: `bcr:${r.broadcast_id}:${r.phone}`, at: r.replied_at, clientId: r.client_id, phone: r.phone, data: { broadcast_id: r.broadcast_id } }));
    }
    case "wa_failed": {
      const rows = await db.all<{ id: string; phone: string; updated_at: string; error: string | null; client_id: string | null }>(
        `SELECT m.id, m.phone, m.updated_at, m.error, (SELECT c.id FROM clients c WHERE c.phone = m.phone AND c.deleted_at IS NULL LIMIT 1) AS client_id
           FROM wa_chat_messages m WHERE m.direction = 'out' AND m.status = 'failed' AND m.updated_at >= ? ORDER BY m.updated_at LIMIT ?`,
        [since(marks.waf!), BATCH],
      );
      if (rows.length) marks.waf = iso(rows[rows.length - 1].updated_at);
      return rows.map((r) => ({ key: `waf:${r.id}`, at: r.updated_at, clientId: r.client_id, phone: r.phone, data: { error: (r.error ?? "").slice(0, 200) } }));
    }
    case "listing_event": {
      // The listing's history (activity_log): every status change, change request, enquiry and audit.
      const rows = await db.all<{ id: string; entity_id: string; action: string; created_at: string } & OwnerRow>(
        `SELECT l.id, l.entity_id, l.action, l.created_at, ${OWNER_COLS}
           FROM activity_log l JOIN properties p ON p.id = l.entity_id LEFT JOIN users o ON o.id = p.owner_id
          WHERE l.entity_type = 'property' AND l.created_at >= ? ORDER BY l.created_at LIMIT ?`,
        [since(marks.lst!), BATCH],
      );
      if (rows.length) marks.lst = iso(rows[rows.length - 1].created_at);
      const out: Event[] = [];
      for (const r of rows) out.push({ ...(await ownerEvent(r, `lst:${r.id}`, r.created_at)), data: { ...ownerData(r), event: r.action.split(":")[0], change: r.action.split(":")[1] ?? "" } });
      return out;
    }
    case "deal_event": {
      const mark = since(marks.deal!);
      const rows = await db.all<{ id: string; client_id: string | null; phone: string | null; deal_type: string; status: string; fee_status: string; created_at: string; updated_at: string }>(
        `SELECT d.id, d.client_id, c.phone, d.deal_type, d.status, d.fee_status, d.created_at, d.updated_at
           FROM deals d LEFT JOIN clients c ON c.id = d.client_id
          WHERE d.updated_at >= ? ORDER BY d.updated_at LIMIT ?`,
        [mark, BATCH],
      );
      if (rows.length) marks.deal = iso(rows[rows.length - 1].updated_at);
      const out: Event[] = [];
      for (const r of rows) {
        const base = { clientId: r.client_id, phone: r.phone };
        const data = { deal_id: r.id, deal_type: r.deal_type };
        if (new Date(r.created_at) >= mark) out.push({ ...base, key: `deal:${r.id}:created`, at: r.created_at, data: { ...data, event: "created" } });
        if (r.status === "closed" || r.status === "cancelled") out.push({ ...base, key: `deal:${r.id}:${r.status}`, at: r.updated_at, data: { ...data, event: r.status } });
        if (r.fee_status === "paid") out.push({ ...base, key: `deal:${r.id}:paid`, at: r.updated_at, data: { ...data, event: "paid" } });
      }
      return out;
    }
    default:
      return [];
  }
}

// Listing journeys run for the owner: their phone, and their lead record if they have one.
type OwnerRow = { property_id: string; listing_type: string; locality: string; owner_phone: string | null; owner_name: string | null };
const OWNER_COLS = "p.id AS property_id, p.listing_type, p.locality, o.phone AS owner_phone, o.name AS owner_name";
const ownerData = (r: OwnerRow) => ({ property_id: r.property_id, listing_type: r.listing_type, locality: r.locality, name: r.owner_name ?? "" });
async function ownerEvent(r: OwnerRow, key: string, at: string): Promise<Omit<Event, "data">> {
  const client = r.owner_phone ? await db.one<{ id: string }>("SELECT id FROM clients WHERE phone = ? AND deleted_at IS NULL LIMIT 1", [r.owner_phone]) : null;
  return { key, at, clientId: client?.id ?? null, phone: r.owner_phone };
}

const DAY_MS = 86_400_000;

/**
 * Time-based triggers, per automation (each has its own number of days): leads that went
 * quiet, and follow-up dates that arrived, since the automation was switched on (at most
 * two days back). The event key holds the time, so each quiet spell / follow-up fires once.
 */
async function timedEvents(a: Automation, now: Date): Promise<Event[]> {
  const from = new Date(Math.max(new Date(a.enabled_at ?? now).getTime(), now.getTime() - 2 * DAY_MS));
  if (a.trigger.type === "lead_quiet") {
    const days = Math.min(90, Math.max(1, Number(str(a.trigger.config.days)) || 7));
    const rows = await db.all<{ id: string; phone: string; status: string; last_contact_at: string }>(
      `SELECT id, phone, status, last_contact_at FROM clients
        WHERE deleted_at IS NULL AND status NOT IN ('won', 'lost') AND last_contact_at IS NOT NULL
          AND last_contact_at <= ? AND last_contact_at >= ? ORDER BY last_contact_at LIMIT ?`,
      [new Date(now.getTime() - days * DAY_MS), new Date(from.getTime() - days * DAY_MS), BATCH],
    );
    return rows.map((r) => {
      const last = new Date(r.last_contact_at).getTime();
      return { key: `quiet:${r.id}:${last}`, at: new Date(last + days * DAY_MS).toISOString(), clientId: r.id, phone: r.phone, data: { stage: r.status, days: String(days) } };
    });
  }
  if (a.trigger.type === "follow_up_due") {
    const rows = await db.all<{ id: string; phone: string; next_follow_up: string }>(
      `SELECT id, phone, next_follow_up FROM clients
        WHERE deleted_at IS NULL AND status NOT IN ('won', 'lost') AND next_follow_up <= ? AND next_follow_up >= ? ORDER BY next_follow_up LIMIT ?`,
      [now, from, BATCH],
    );
    return rows.map((r) => ({ key: `fu:${r.id}:${new Date(r.next_follow_up).getTime()}`, at: r.next_follow_up, clientId: r.id, phone: r.phone, data: {} }));
  }
  if (a.trigger.type === "visit_upcoming") {
    const hours = Math.min(168, Math.max(1, Number(str(a.trigger.config.hours)) || 24));
    const rows = await db.all<{ id: string; client_id: string; phone: string; scheduled_at: string; property_id: string | null }>(
      `SELECT v.id, v.client_id, c.phone, v.scheduled_at, v.property_id FROM lead_visits v JOIN clients c ON c.id = v.client_id
        WHERE v.status IN ('requested', 'confirmed') AND c.deleted_at IS NULL AND v.scheduled_at > ? AND v.scheduled_at <= ? AND v.scheduled_at >= ?
        ORDER BY v.scheduled_at LIMIT ?`,
      [now, new Date(now.getTime() + hours * 3_600_000), new Date(from.getTime() + hours * 3_600_000), BATCH],
    );
    return rows.map((r) => {
      const t = new Date(r.scheduled_at).getTime();
      return { key: `vup:${r.id}:${t}:${hours}`, at: new Date(Math.max(t - hours * 3_600_000, from.getTime())).toISOString(), clientId: r.client_id, phone: r.phone, data: { visit_id: r.id, property_id: r.property_id ?? "" } };
    });
  }
  if (a.trigger.type === "reminder_overdue") {
    const hours = Math.min(720, Math.max(1, Number(str(a.trigger.config.hours)) || 2));
    const rows = await db.all<{ id: string; client_id: string; phone: string; remind_at: string; message: string; user_id: string | null }>(
      `SELECT r.id, r.client_id, c.phone, r.remind_at, r.message, r.user_id FROM lead_reminders r JOIN clients c ON c.id = r.client_id
        WHERE r.done_at IS NULL AND c.deleted_at IS NULL AND r.remind_at <= ? AND r.remind_at >= ? ORDER BY r.remind_at LIMIT ?`,
      [new Date(now.getTime() - hours * 3_600_000), new Date(from.getTime() - hours * 3_600_000), BATCH],
    );
    return rows.map((r) => ({
      key: `rem:${r.id}:${new Date(r.remind_at).getTime()}:${hours}`,
      at: new Date(new Date(r.remind_at).getTime() + hours * 3_600_000).toISOString(),
      clientId: r.client_id,
      phone: r.phone,
      data: { reminder: r.message.slice(0, 200), reminder_user: r.user_id ?? "" },
    }));
  }
  if (a.trigger.type === "listing_expiring") {
    const days = Math.min(60, Math.max(1, Number(str(a.trigger.config.days)) || 7));
    const rows = await db.all<{ id: string; expires_at: string } & OwnerRow>(
      `SELECT p.id, p.expires_at, ${OWNER_COLS} FROM properties p LEFT JOIN users o ON o.id = p.owner_id
        WHERE p.status = 'approved' AND p.expires_at > ? AND p.expires_at <= ? AND p.expires_at >= ? ORDER BY p.expires_at LIMIT ?`,
      [now, new Date(now.getTime() + days * DAY_MS), new Date(from.getTime() + days * DAY_MS), BATCH],
    );
    const out: Event[] = [];
    for (const r of rows) {
      const t = new Date(r.expires_at).getTime();
      out.push({ ...(await ownerEvent(r, `exp:${r.id}:${t}:${days}`, new Date(Math.max(t - days * DAY_MS, from.getTime())).toISOString())), data: ownerData(r) });
    }
    return out;
  }
  if (a.trigger.type === "schedule") return scheduledEvents(a, now);
  return [];
}

const IST_MS = 5.5 * 3_600_000;

/**
 * "On a schedule": on the ticked weekdays at the time (India time), once per day, for every
 * lead the filters allow (open leads only unless the filter says otherwise; at most 500).
 */
async function scheduledEvents(a: Automation, now: Date): Promise<Event[]> {
  const c = a.trigger.config;
  const ist = new Date(now.getTime() + IST_MS);
  const day = ist.toISOString().slice(0, 10);
  if (!list(c.days).includes(String(ist.getUTCDay()))) return [];
  const [h, m] = str(c.time).split(":").map(Number);
  const due = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), h || 0, m || 0) - IST_MS;
  if (now.getTime() < due || due < new Date(a.enabled_at ?? now).getTime()) return [];
  // Today's batch already started?
  if (await db.one("SELECT 1 AS x FROM automation_runs WHERE automation_id = ? AND event_key LIKE ? LIMIT 1", [a.id, `sch:${day}:%`])) return [];
  const f = leadFilterSql(c);
  const rows = await db.all<{ id: string; phone: string }>(`SELECT c.id, c.phone FROM clients c WHERE c.deleted_at IS NULL AND ${f.sql} ORDER BY c.created_at DESC LIMIT 500`, f.values);
  const at = new Date(due).toISOString();
  return rows.map((r) => ({ key: `sch:${day}:${r.id}`, at, clientId: r.id, phone: r.phone, data: {} }));
}

/** The "Only for leads where…" filters as SQL on clients c. */
function leadFilterSql(c: StepConfig): { sql: string; values: unknown[] } {
  const parts: string[] = [];
  const values: unknown[] = [];
  if (str(c.fOpen) !== "0") parts.push("c.status NOT IN ('won', 'lost')");
  if (str(c.fDesk)) {
    parts.push(`(${clientDeskExpr("c")}) = ?`);
    values.push(str(c.fDesk));
  }
  for (const [key, col] of [
    ["fSources", "c.source"],
    ["fStages", "c.status"],
  ] as const) {
    const v = list(c[key]);
    if (v.length) {
      parts.push(`${col} IN (?)`);
      values.push(v);
    }
  }
  if (str(c.fTemp)) {
    parts.push(str(c.fTemp) === "none" ? "c.temperature IS NULL" : "c.temperature = ?");
    if (str(c.fTemp) !== "none") values.push(str(c.fTemp));
  }
  const tags = list(c.fTags).map(Number).filter((n) => n > 0);
  if (tags.length) {
    parts.push("EXISTS (SELECT 1 FROM client_tags ct WHERE ct.client_id = c.id AND ct.tag_id IN (?))");
    values.push(tags);
  }
  if (str(c.fOwner) === "none") parts.push("c.assigned_to IS NULL");
  else if (str(c.fOwner)) {
    parts.push("c.assigned_to = ?");
    values.push(str(c.fOwner));
  }
  return { sql: parts.length ? parts.join(" AND ") : "1 = 1", values };
}

const FILTER_KEYS = ["fOpen", "fDesk", "fSources", "fStages", "fTemp", "fTags", "fOwner"];

/** Does the lead pass the automation's "Only for leads where…" filters? (No filters = yes.) */
async function passesLeadFilters(a: Automation, clientId: string | null) {
  const c = a.trigger.config;
  const used = FILTER_KEYS.some((k) => (k === "fOpen" ? str(c.fOpen) === "1" : list(c[k]).length > 0));
  if (!used) return true;
  if (!clientId) return false;
  const f = leadFilterSql(str(c.fOpen) === "1" ? c : { ...c, fOpen: "0" });
  return Boolean(await db.one(`SELECT 1 AS x FROM clients c WHERE c.id = ? AND c.deleted_at IS NULL AND ${f.sql}`, [clientId, ...f.values]));
}

/** Wakes journeys waiting for a reply from numbers that just wrote. */
async function wakeOnReplies(marks: Marks) {
  if (!marks.wa) return;
  await db.run(
    `UPDATE automation_runs r
       JOIN wa_chat_messages m ON m.phone = r.phone AND m.direction = 'in' AND m.created_at >= ? AND m.created_at >= r.updated_at
        SET r.resume_at = UTC_TIMESTAMP(3), r.waiting_reply = 0
      WHERE r.status = 'waiting' AND r.waiting_reply = 1`,
    [since(marks.wa)],
  );
}

async function startRun(a: Automation, e: Event) {
  if (a.once_per_lead && e.clientId && (await db.one("SELECT 1 AS x FROM automation_runs WHERE automation_id = ? AND client_id = ? LIMIT 1", [a.id, e.clientId]))) return;
  const first = a.stepList[0]?.id ?? null;
  const id = uuid();
  const res = await db.run(
    "INSERT IGNORE INTO automation_runs (id, automation_id, event_key, client_id, phone, status, step_id, context, log) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)",
    [id, a.id, e.key, e.clientId, e.phone, first, JSON.stringify(e.data), JSON.stringify([entry(null, "Started", true, startText(a.trigger.type, e))])],
  );
  if (!res.affectedRows) return;
  await db.run("UPDATE automations SET runs_total = runs_total + 1, last_run_at = UTC_TIMESTAMP(3) WHERE id = ?", [a.id]);
  await executeRun(id);
}

function startText(t: TriggerType, e: Event) {
  if (t === "stage_changed") return `Moved ${e.data.from || "?"} → ${e.data.to}`;
  if (t === "whatsapp_received") return `WhatsApp: ${(e.data.body || "(media)").slice(0, 120)}`;
  if (t === "tag_added") return "Tag added";
  if (t === "lead_assigned") return "Lead assigned";
  if (t === "visit_booked") return "Site visit booked";
  if (t === "visit_updated") return `Site visit ${e.data.status === "no_show" ? "no-show" : e.data.status}`;
  if (t === "lead_quiet") return `No contact for ${e.data.days} days`;
  if (t === "follow_up_due") return "Follow-up date reached";
  if (t === "reminder_overdue") return `Reminder overdue: ${e.data.reminder ?? ""}`;
  if (t === "enquiry_received") return "Enquiry on a property";
  if (t === "schedule") return "Scheduled run";
  if (t === "wa_opted_out") return "Opted out of WhatsApp";
  if (t === "broadcast_replied") return "Replied to a broadcast";
  if (t === "wa_failed") return `WhatsApp message failed: ${e.data.error ?? ""}`;
  if (t === "visit_upcoming") return "Site visit coming up";
  if (t === "listing_event") return `Listing: ${e.data.event.replace(/_/g, " ")}${e.data.change ? ` (${e.data.change})` : ""}`;
  if (t === "listing_expiring") return "Listing about to expire";
  if (t === "deal_event") return `Deal ${e.data.event}`;
  return `New lead (${e.data.source || "unknown source"})`;
}

let busy: Promise<void> | null = null;

/** Reads new events, starts journeys, continues the ones whose wait is over. Never throws. */
export function processAutomations(): Promise<void> {
  // One pass at a time in this process; a second call waits for the running one.
  busy ??= pass()
    .catch((e) => console.error("[automations] pass failed", e))
    .finally(() => {
      busy = null;
    });
  return busy;
}

/** After a WhatsApp message: run straight away (after the webhook has answered). */
export function kickAutomations() {
  const run = () => processAutomations();
  try {
    after(run);
  } catch {
    void run();
  }
}

async function pass() {
  const now = new Date();
  const marks = await readMarks();
  // First run (or a new event source): start reading from now, never from the beginning.
  const before = JSON.stringify(marks);
  for (const { mark } of SCANNED) if (mark !== "stage") marks[mark] ??= now.toISOString();
  marks.stage ??= (await db.one<{ id: number | null }>("SELECT MAX(id) AS id FROM client_stage_changes"))?.id ?? 0;
  if (JSON.stringify(marks) !== before) await saveMarks(marks);

  const automations = (await db.all<AutomationRow>("SELECT * FROM automations WHERE enabled = 1")).map(parseAutomation);
  const types = new Set(automations.map((a) => a.trigger.type));
  const waBefore = marks.wa;
  const start = async (a: Automation, e: Event) => {
    if (!a.enabled_at || new Date(e.at) < new Date(a.enabled_at) || !matches(a, e)) return;
    // The "Only for leads where…" filters (schedule runs already applied them).
    if (isLeadTrigger(a.trigger.type) && a.trigger.type !== "schedule" && !(await passesLeadFilters(a, e.clientId))) return;
    await startRun(a, e).catch((err) => console.error(`[automations] start ${a.id} failed`, err));
  };

  for (const { type, mark } of SCANNED) {
    if (!types.has(type)) {
      // Nobody listens: just move the mark along.
      if (mark === "stage") marks.stage = (await db.one<{ id: number | null }>("SELECT MAX(id) AS id FROM client_stage_changes"))?.id ?? marks.stage;
      else marks[mark] = now.toISOString();
      continue;
    }
    const events = await eventsFor(type, marks);
    for (const e of events) for (const a of automations) if (a.trigger.type === type) await start(a, e);
  }
  for (const a of automations) {
    if (!TIMED.includes(a.trigger.type)) continue;
    for (const e of await timedEvents(a, now)) await start(a, e);
  }
  await wakeOnReplies({ wa: waBefore });
  await saveMarks(marks);
  await runDue();
}

async function runDue() {
  // A run stuck in "running" (server restarted mid-step) is given up after 15 minutes.
  await db.run(
    "UPDATE automation_runs SET status = 'failed', error = 'Stopped unexpectedly (server restart).' WHERE status = 'running' AND updated_at < UTC_TIMESTAMP(3) - INTERVAL 15 MINUTE",
  );
  const due = await db.all<{ id: string }>("SELECT id FROM automation_runs WHERE status = 'waiting' AND resume_at <= UTC_TIMESTAMP(3) ORDER BY resume_at LIMIT 100");
  for (const r of due) {
    const claimed = await db.run("UPDATE automation_runs SET status = 'running' WHERE id = ? AND status = 'waiting' AND resume_at <= UTC_TIMESTAMP(3)", [r.id]);
    if (claimed.affectedRows) await executeRun(r.id).catch((e) => console.error("[automations] run failed", e));
  }
}

// ---------------------------------------------------------------------------
// Running steps
// ---------------------------------------------------------------------------

type Lead = Client & { owner_name: string | null; owner_phone: string | null; property_title: string | null };

// "hold": stay on this step (review: until someone decides, ms null; schedule: ms).
type Outcome = { next: "continue" } | { next: "goto"; id: string | null } | { next: "wait"; ms: number; reply: boolean } | { next: "hold"; ms: number | null } | { next: "stop" };

const entry = (step: Step | null, label: string, ok: boolean, text: string): RunLogEntry => ({ at: new Date().toISOString(), step: step?.id ?? null, label, ok, text: text.slice(0, 500) });

async function loadLead(clientId: string | null, phone: string | null): Promise<Lead | null> {
  const where = clientId ? "c.id = ?" : "c.phone = ?";
  const key = clientId ?? phone;
  if (!key) return null;
  return db.one<Lead>(
    `SELECT c.*, u.name AS owner_name, u.phone AS owner_phone, p.title AS property_title
       FROM clients c LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN properties p ON p.id = c.property_id
      WHERE ${where} AND c.deleted_at IS NULL LIMIT 1`,
    [key],
  );
}

async function fill(text: string, lead: Lead | null, phone: string | null, ctx: Record<string, string> = {}) {
  const stages = lead ? mergedStages(await stageMap()) : [];
  const who = lead?.name ?? (ctx.name || null);
  const first = (who ?? "").trim().split(/\s+/)[0] ?? "";
  const propertyId = ctx.property_id || lead?.property_id || null;
  const p = propertyId && /\{(property|property_ref|property_link|price)\}/.test(text)
    ? await db.one<{ title: string; reference_no: string; price: number; listing_type: "sale" | "rent" }>("SELECT title, reference_no, price, listing_type FROM properties WHERE id = ?", [propertyId])
    : null;
  const visit = ctx.visit_id && text.includes("{visit_time}") ? await db.one<{ scheduled_at: string }>("SELECT scheduled_at FROM lead_visits WHERE id = ?", [ctx.visit_id]) : null;
  const deal = ctx.deal_id && text.includes("{deal_value}") ? await db.one<{ deal_value: number; deal_type: "sale" | "rent" }>("SELECT deal_value, deal_type FROM deals WHERE id = ?", [ctx.deal_id]) : null;
  const budget = lead?.budget_max ? formatPrice(Number(lead.budget_max), lead.listing_type ?? undefined) : lead?.budget_min ? formatPrice(Number(lead.budget_min), lead.listing_type ?? undefined) : "";
  const values: Record<string, string> = {
    first_name: first || "there",
    name: who ?? "there",
    phone: lead?.phone ?? phone ?? "",
    agent_name: lead?.owner_name ?? "our team",
    agent_phone: lead?.owner_phone ? `+${lead.owner_phone}` : "",
    stage: lead ? stageLabel(stages, lead.status) : "",
    locality: lead?.localities ?? "",
    budget,
    property: p?.title ?? lead?.property_title ?? "",
    property_ref: p?.reference_no ?? "",
    property_link: p ? `${await siteUrl()}/properties/${p.reference_no}` : "",
    price: p ? formatPrice(Number(p.price), p.listing_type) : "",
    visit_time: visit ? new Date(visit.scheduled_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "",
    deal_value: deal ? formatPrice(Number(deal.deal_value), deal.deal_type) : "",
  };
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? values[k] : m));
}

async function runStep(a: Automation, run: RunRow, step: Step, log: RunLogEntry[]): Promise<Outcome> {
  const c = step.config;
  const label = stepMeta(step.type).label;
  const lead = await loadLead(run.client_id, run.phone);
  const phone = lead?.phone ?? run.phone;
  const ctx = json<Record<string, string>>(run.context, {});
  const f = (text: string) => fill(text, lead, phone, ctx);
  const ok = (text: string) => log.push(entry(step, label, true, text));
  const fail = (text: string) => log.push(entry(step, label, false, text));
  const by = `automation “${a.name}”`;
  const skip = (text: string): Outcome => {
    fail(text);
    return { next: "continue" };
  };
  const done = (text: string): Outcome => {
    ok(text);
    return { next: "continue" };
  };
  const needLead = () => {
    if (!lead) fail("Skipped: this number isn't a lead.");
    return Boolean(lead);
  };

  if (MESSAGE_STEPS.includes(step.type)) {
    const held = await messageGate(run, step, lead, phone, ctx, f, ok);
    if (held) return held;
  }

  switch (step.type) {
    case "send_template": {
      if (!phone) return skip("Skipped: no phone number.");
      const body = await Promise.all(list(c.body).map((v) => f(v)));
      const header = await Promise.all(list(c.header).map((v) => f(v)));
      const mediaType = str(c.mediaType);
      const media = ["image", "video", "document"].includes(mediaType) && str(c.mediaLink) ? { type: mediaType as "image" | "video" | "document", link: str(c.mediaLink) } : null;
      const preview = (str(c.bodyText) || `Template ${str(c.name)}`).replace(/\{\{(\d+)\}\}/g, (m, n: string) => body[Number(n) - 1] ?? m);
      const r = await sendChatTemplate(phone, { name: str(c.name), lang: str(c.lang) || "en", body, header, media }, preview, null);
      if (r.ok) ok(`Sent template ${str(c.name)}.`);
      else fail(`Template not sent: ${r.error}`);
      return { next: "continue" };
    }
    case "send_text": {
      if (!phone) return skip("Skipped: no phone number.");
      const r = await sendChatText(phone, await f(str(c.text)), null, "auto");
      if (r.ok) ok("Message sent.");
      else fail(`Not sent: ${r.error}`);
      return { next: "continue" };
    }
    case "chat_status": {
      if (!phone) return skip("Skipped: no phone number.");
      await ensureConversation(phone);
      await db.update("wa_conversations", { status: str(c.status) }, "phone = ?", [phone]);
      ok(`Chat set to ${str(c.status)}.`);
      return { next: "continue" };
    }
    case "wait": {
      const ms = waitMs(c);
      ok(`Waiting ${span(c)}.`);
      return { next: "wait", ms, reply: false };
    }
    case "wait_reply": {
      const ms = waitMs(c);
      if (phone && (await db.one("SELECT 1 AS x FROM wa_chat_messages WHERE phone = ? AND direction = 'in' AND created_at > ? LIMIT 1", [phone, run.created_at]))) {
        ok("Already replied: going on.");
        return { next: "continue" };
      }
      ok(`Waiting up to ${span(c)} for a reply.`);
      return { next: "wait", ms, reply: true };
    }
    case "condition": {
      const yes = await check(step, lead, phone, run);
      const def = CONDITIONS.find((d) => d.field === str(c.field));
      ok(`${def?.label ?? "Check"}: ${yes ? "yes" : "no"}.`);
      return { next: "goto", id: branchStart(a.stepList, step, yes) };
    }
    case "stop":
      ok("Journey ended.");
      return { next: "stop" };
    case "change_stage": {
      if (!needLead() || !lead) return { next: "continue" };
      const to = str(c.stage);
      if (lead.status === to) return done("Already in that stage.");
      const moved = await changeClientStage(lead, to, { actorId: null, note: `By ${by}` });
      if (moved) ok(`Moved to ${to}.`);
      else fail("Not moved: that stage isn't on this lead's desk, or the lead changed meanwhile.");
      return { next: "continue" };
    }
    case "assign": {
      if (!needLead() || !lead) return { next: "continue" };
      const to = str(c.to);
      let userId: string | null = null;
      let name: string | null = null;
      if (to === "auto") {
        if (lead.assigned_to) return done(`Already owned by ${lead.owner_name ?? "someone"}.`);
        const next = await nextAssignee(clientDesk(lead));
        userId = next?.id ?? null;
        name = next?.name ?? next?.email ?? null;
      } else {
        const u = await db.one<{ id: string; name: string | null; email: string | null }>("SELECT id, name, email FROM users WHERE id = ? AND is_active = 1", [to]);
        userId = u?.id ?? null;
        name = u?.name ?? u?.email ?? null;
      }
      if (!userId) return skip("Nobody to assign to (person inactive, or nobody on the desk).");
      if (userId === lead.assigned_to) return done(`Already owned by ${name}.`);
      await db.update("clients", { assigned_to: userId }, "id = ?", [lead.id]);
      await db.update("wa_conversations", { assigned_to: userId }, "phone = ?", [lead.phone]);
      if (to === "auto") await db.update("users", { last_assigned_at: new Date() }, "id = ?", [userId]);
      await logClientActivity({ clientId: lead.id, type: "assigned", body: `Assigned to ${name ?? "agent"} by ${by}` });
      ok(`Assigned to ${name}.`);
      return { next: "continue" };
    }
    case "add_tag":
    case "remove_tag": {
      if (!needLead() || !lead) return { next: "continue" };
      const tag = await db.one<{ id: number; label: string }>("SELECT id, label FROM lead_tags WHERE id = ?", [Number(str(c.tag))]);
      if (!tag) return skip("That tag was deleted.");
      const res =
        step.type === "add_tag"
          ? await db.run("INSERT IGNORE INTO client_tags (client_id, tag_id, created_by) VALUES (?, ?, NULL)", [lead.id, tag.id])
          : await db.run("DELETE FROM client_tags WHERE client_id = ? AND tag_id = ?", [lead.id, tag.id]);
      if (res.affectedRows) await logClientActivity({ clientId: lead.id, type: "tag", body: `${step.type === "add_tag" ? "Added" : "Removed"} ${tag.label} (${by})` });
      ok(res.affectedRows ? `${step.type === "add_tag" ? "Added" : "Removed"} ${tag.label}.` : `No change (${tag.label}).`);
      return { next: "continue" };
    }
    case "reminder": {
      if (!needLead() || !lead) return { next: "continue" };
      const who = str(c.who) || "owner";
      const userId = who === "owner" ? lead.assigned_to : who;
      const hours = Math.max(0, Math.min(Number(str(c.inHours)) || 0, 24 * 90));
      await db.insert("lead_reminders", {
        id: uuid(),
        client_id: lead.id,
        user_id: userId ?? null,
        remind_at: new Date(Date.now() + hours * 3_600_000),
        message: (await f(str(c.message))).slice(0, 500),
        created_by: null,
      });
      ok(userId ? `Reminder set${hours ? ` for ${hours} h from now` : ""}.` : "Reminder set (the lead has no owner, so nobody in particular).");
      return { next: "continue" };
    }
    case "note": {
      if (!needLead() || !lead) return { next: "continue" };
      await logClientActivity({ clientId: lead.id, type: "note", body: `${await f(str(c.text))}\n(${by})` });
      ok("Note added.");
      return { next: "continue" };
    }
    case "wait_hours": {
      const settings = await inboxSettings();
      const ms = msUntilOpen(settings, Date.now());
      if (!ms) return done("Open now: going on.");
      ok(`Closed now: waiting ${Math.round(ms / 60_000)} minutes for business hours.`);
      return { next: "wait", ms, reply: false };
    }
    case "set_temperature": {
      if (!needLead() || !lead) return { next: "continue" };
      const t = str(c.temperature);
      if (lead.temperature === t) return done(`Already ${t}.`);
      await db.update("clients", { temperature: t }, "id = ?", [lead.id]);
      await logClientActivity({ clientId: lead.id, type: "temperature", body: `Marked ${t} (${by})` });
      return done(`Marked ${t}.`);
    }
    case "set_follow_up": {
      if (!needLead() || !lead) return { next: "continue" };
      const at = new Date(Date.now() + waitMs(c));
      await db.update("clients", { next_follow_up: at }, "id = ?", [lead.id]);
      return done(`Follow-up set for ${at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.`);
    }
    case "prepare_matches": {
      if (!needLead() || !lead) return { next: "continue" };
      const draft = await draftMatches(lead, "new_lead");
      return draft ? done(`${draft.count} match${draft.count === 1 ? "" : "es"} ready in Matches to approve.`) : done("No new matches (already waiting, sent recently, or nothing suits).");
    }
    case "send_email": {
      if (!needLead() || !lead) return { next: "continue" };
      if (!lead.email) return done("Skipped: the lead has no email address.");
      const subject = (await f(str(c.subject))).slice(0, 200);
      const text = await f(str(c.text));
      await sendMail({ to: lead.email, subject, text, html: htmlOf(text) });
      return done(`Emailed ${lead.email}.`);
    }
    case "email_staff": {
      const who = str(c.who) || "owner";
      const userId = who === "owner" ? (lead?.assigned_to ?? null) : who;
      const u = userId ? await db.one<{ email: string | null; name: string | null }>("SELECT email, name FROM users WHERE id = ? AND is_active = 1", [userId]) : null;
      if (!u?.email) return skip(who === "owner" ? "Not sent: the lead has no owner with an email address." : "Not sent: that person has no email address.");
      const subject = (await f(str(c.subject))).slice(0, 200);
      const link = lead ? `\n\nOpen the lead: ${await siteUrl()}/admin/clients/${lead.id}` : "";
      const text = `${await f(str(c.text))}${link}\n\n(${by})`;
      await sendMail({ to: u.email, subject, text, html: htmlOf(text) });
      return done(`Emailed ${u.name ?? u.email}.`);
    }
    case "offer_listing": {
      if (!ctx.property_id) return skip("Skipped: this journey isn't about a listing.");
      const n = await listingWentLive(ctx.property_id);
      return done(n ? `Prepared for ${n} matching lead${n === 1 ? "" : "s"} (Matches to approve).` : "No open leads suit it right now (or match drafts are off).");
    }
    case "webhook": {
      const url = str(c.url).trim();
      if (!safeWebhookUrl(url)) return skip("Not sent: the address must be a public https:// address.");
      // The name must not point inside our own network either.
      const addrs = await lookup(new URL(url).hostname, { all: true }).catch(() => []);
      if (!addrs.length || addrs.some((x) => !safeWebhookUrl(`https://${x.family === 6 ? `[${x.address}]` : x.address}/`))) return skip("Not sent: that address can't be reached from here (private network or unknown name).");
      const stages = mergedStages(await stageMap());
      const payload = {
        automation: a.name,
        sent_at: new Date().toISOString(),
        trigger: a.trigger.type,
        context: ctx,
        lead: lead
          ? {
              id: lead.id,
              name: lead.name,
              phone: lead.phone,
              email: lead.email,
              stage: stageLabel(stages, lead.status),
              stage_key: lead.status,
              source: lead.source,
              desk: clientDesk(lead),
              temperature: lead.temperature,
              owner: lead.owner_name,
              localities: lead.localities,
              budget_min: lead.budget_min,
              budget_max: lead.budget_max,
              property: lead.property_title,
              created_at: lead.created_at,
            }
          : { phone },
      };
      try {
        const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Brixora-Automations" }, body: JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(10_000), cache: "no-store" });
        return res.ok ? done(`Sent (HTTP ${res.status}).`) : skip(`The other app answered HTTP ${res.status}.`);
      } catch (e) {
        return skip(`Couldn't reach the address: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}

/** Context key for a message step's review / schedule state. */
const sendKey = (stepId: string) => `send:${stepId}`;

async function setContext(run: RunRow, patch: Record<string, string>) {
  const ctx = { ...json<Record<string, string>>(run.context, {}), ...patch };
  run.context = JSON.stringify(ctx);
  await db.update("automation_runs", { context: run.context }, "id = ?", [run.id]);
}

/**
 * "When to send" on a message step. Null = send now. Review: the message goes to Messages to
 * approve and the run holds on this step until someone sends (context "approved") or skips it.
 * Schedule: the run holds until the time, then sends (context "due").
 */
async function messageGate(
  run: RunRow,
  step: Step,
  lead: Lead | null,
  phone: string | null,
  ctx: Record<string, string>,
  f: (text: string) => Promise<string>,
  ok: (text: string) => void,
): Promise<Outcome | null> {
  const c = step.config;
  const mode = sendMode(c);
  const state = ctx[sendKey(step.id)];
  if (mode === "now" || state === "approved" || state === "due") return null;
  if (state === "skipped") {
    ok("Not sent: skipped in review.");
    return { next: "continue" };
  }
  if (mode === "schedule") {
    const at = str(c.sendAt);
    const ms = at === "business" ? msUntilOpen(await inboxSettings(), Date.now()) : msUntilTime(at, Date.now());
    if (!ms) return null;
    await setContext(run, { [sendKey(step.id)]: "due" });
    ok(`Scheduled: sending ${describeSend(c)} (in ${ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.max(1, Math.round(ms / 60_000))} min`}).`);
    return { next: "hold", ms };
  }
  // Review first. Nothing to review when it couldn't go anyway: the send below logs why.
  const email = step.type === "send_email";
  if (email ? !lead?.email : !phone) return null;
  const preview =
    step.type === "send_email"
      ? `${await f(str(c.subject))}\n\n${await f(str(c.text))}`
      : step.type === "send_text"
        ? await f(str(c.text))
        : await (async () => {
            const body = await Promise.all(list(c.body).map((v) => f(v)));
            return (str(c.bodyText) || `Template ${str(c.name)}`).replace(/\{\{(\d+)\}\}/g, (m, n: string) => body[Number(n) - 1] ?? m);
          })();
  const a = await db.one<{ name: string }>("SELECT name FROM automations WHERE id = ?", [run.automation_id]);
  await db.insert("message_approvals", {
    id: uuid(),
    kind: "journey",
    run_id: run.id,
    step_id: step.id,
    client_id: lead?.id ?? null,
    phone: phone ?? null,
    channel: email ? "email" : "whatsapp",
    title: `${a?.name ?? "Journey"}: ${stepMeta(step.type).label}${step.type === "send_template" ? ` (${str(c.name)})` : ""}`.slice(0, 200),
    preview: preview.slice(0, 4000),
    payload: email ? JSON.stringify({ to: lead?.email }) : null,
  });
  await setContext(run, { [sendKey(step.id)]: "pending" });
  ok("Waiting for review in Messages to approve.");
  return { next: "hold", ms: null };
}

/** Time until the next HH:MM in India time; 0 when it is that minute now. */
function msUntilTime(hm: string, now: number) {
  const [h, m] = hm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  const ist = new Date(now + 330 * 60_000);
  const nowMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  let diff = h * 60 + m - nowMin;
  if (diff === 0) return 0;
  if (diff < 0) diff += 1440;
  return diff * 60_000 - ist.getUTCSeconds() * 1000;
}

/**
 * Someone sent or skipped a journey message in review: the run carries on from that step
 * straight away. Returns the send's error, if it failed.
 */
export async function resumeReviewed(runId: string, stepId: string, send: boolean): Promise<{ ok: boolean; error?: string }> {
  const run = await db.one<RunRow>("SELECT * FROM automation_runs WHERE id = ?", [runId]);
  if (!run || run.status !== "waiting" || run.step_id !== stepId) return { ok: false, error: "This journey has moved on or was stopped." };
  if (json<Record<string, string>>(run.context, {})[sendKey(stepId)] !== "pending") return { ok: false, error: "This message was already decided." };
  await setContext(run, { [sendKey(stepId)]: send ? "approved" : "skipped" });
  const claimed = await db.run("UPDATE automation_runs SET status = 'running', resume_at = NULL WHERE id = ? AND status = 'waiting'", [runId]);
  if (!claimed.affectedRows) return { ok: false, error: "This journey has moved on or was stopped." };
  const startedAt = new Date().toISOString();
  await executeRun(runId);
  if (!send) return { ok: true };
  const after = await db.one<{ log: string | null }>("SELECT log FROM automation_runs WHERE id = ?", [runId]);
  const mine = json<RunLogEntry[]>(after?.log ?? null, []).filter((l) => l.step === stepId && l.at >= startedAt);
  const bad = mine.find((l) => !l.ok);
  return bad ? { ok: false, error: bad.text } : { ok: true };
}

/** Time until business hours (Live chat settings, India time); 0 when open now. Looks 8 days ahead. */
function msUntilOpen(s: Awaited<ReturnType<typeof inboxSettings>>, now: number) {
  if (!s.days.length || isBusinessHours(s, now)) return 0;
  const step = 15 * 60_000;
  const start = Math.ceil(now / step) * step;
  for (let t = start; t < now + 8 * DAY_MS; t += step) if (isBusinessHours(s, t)) return t - now;
  return 0;
}

function htmlOf(text: string) {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5">${esc.replace(/\n/g, "<br>")}</div>`;
}

async function siteUrl() {
  const { site } = await import("./site");
  return site.url.replace(/\/$/, "");
}

/** Webhooks only to public https addresses (no localhost, private or link-local IPs). */
export function safeWebhookUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || (!h.includes(".") && !h.includes(":"))) return false;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)) return false;
  if (h.includes(":") && (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80") || h.startsWith("::ffff:"))) return false;
  return true;
}

/** "1 day", "3 hours". */
function span(c: StepConfig) {
  const n = str(c.amount);
  const unit = str(c.unit) || "days";
  return `${n} ${n === "1" ? unit.replace(/s$/, "") : unit}`;
}

async function check(step: Step, lead: Lead | null, phone: string | null, run: RunRow): Promise<boolean> {
  const c = step.config;
  const op = str(c.op);
  const value = str(c.value);
  const is = (actual: string | null | undefined) => (op === "not" ? actual !== value : actual === value);
  switch (str(c.field)) {
    case "replied": {
      const replied = Boolean(phone && (await db.one("SELECT 1 AS x FROM wa_chat_messages WHERE phone = ? AND direction = 'in' AND created_at > ? LIMIT 1", [phone, run.created_at])));
      return op === "no" ? !replied : replied;
    }
    case "stage":
      return is(lead?.status);
    case "source":
      return is(lead?.source);
    case "desk":
      return is(lead ? clientDesk(lead) : null);
    case "owner":
      return op === "no" ? !lead?.assigned_to : Boolean(lead?.assigned_to);
    case "tag": {
      const has = Boolean(lead && (await db.one("SELECT 1 AS x FROM client_tags WHERE client_id = ? AND tag_id = ?", [lead.id, Number(value)])));
      return op === "lacks" ? !has : has;
    }
    case "hours": {
      const open = isBusinessHours(await inboxSettings(), Date.now());
      return op === "no" ? !open : open;
    }
    case "window": {
      const conv = phone ? await db.one<{ last_inbound_at: string | null }>("SELECT last_inbound_at FROM wa_conversations WHERE phone = ?", [phone]) : null;
      const open = windowOpen(conv?.last_inbound_at, Date.now());
      return op === "no" ? !open : open;
    }
    case "temperature":
      return is(lead?.temperature ?? "");
    case "email":
      return op === "no" ? !lead?.email : Boolean(lead?.email);
    case "visit": {
      const has = Boolean(lead && (await db.one("SELECT 1 AS x FROM lead_visits WHERE client_id = ? AND status IN ('requested', 'confirmed') AND scheduled_at >= UTC_TIMESTAMP(3) LIMIT 1", [lead.id])));
      return op === "no" ? !has : has;
    }
    case "random":
      return Math.random() * 100 < (Number(op) || 50);
  }
  return false;
}

/** Runs a journey from its current step until it waits, ends or fails. */
async function executeRun(runId: string) {
  const run = await db.one<RunRow>("SELECT * FROM automation_runs WHERE id = ?", [runId]);
  if (!run || run.status !== "running") return;
  const log = json<RunLogEntry[]>(run.log, []);
  const save = (patch: Record<string, unknown>) => db.update("automation_runs", { ...patch, log: JSON.stringify(log.slice(-120)) }, "id = ?", [run.id]);

  const row = await db.one<AutomationRow>("SELECT * FROM automations WHERE id = ?", [run.automation_id]);
  if (!row || !row.enabled) {
    log.push(entry(null, "Stopped", false, "The automation was turned off."));
    return save({ status: "stopped", resume_at: null, waiting_reply: false });
  }
  const a = parseAutomation(row);
  let stepId = run.step_id;
  let lastError: string | null = run.error;
  for (let i = 0; i < MAX_STEPS + 5; i++) {
    const step = findStep(a.stepList, stepId);
    if (!step) {
      if (stepId) log.push(entry(null, "Ended", false, "The next step was removed from the journey."));
      else log.push(entry(null, "Finished", true, "Journey complete."));
      return save({ status: "done", step_id: null, resume_at: null, waiting_reply: false, error: lastError });
    }
    let out: Outcome;
    const before = log.length;
    try {
      out = await runStep(a, run, step, log);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.push(entry(step, stepMeta(step.type).label, false, `Error: ${msg}`));
      return save({ status: "failed", step_id: step.id, error: msg.slice(0, 500) });
    }
    const failed = log.slice(before).find((l) => !l.ok);
    if (failed) lastError = failed.text;
    if (out.next === "stop") return save({ status: "done", step_id: null, resume_at: null, waiting_reply: false, error: lastError });
    if (out.next === "hold") {
      return save({ status: "waiting", step_id: step.id, resume_at: out.ms === null ? null : new Date(Date.now() + out.ms), waiting_reply: false, error: lastError });
    }
    if (out.next === "wait") {
      return save({ status: "waiting", step_id: nextAfter(a.stepList, step.id), resume_at: new Date(Date.now() + out.ms), waiting_reply: out.reply, error: lastError });
    }
    stepId = out.next === "goto" ? out.id : nextAfter(a.stepList, step.id);
    await db.update("automation_runs", { step_id: stepId }, "id = ?", [run.id]);
  }
  log.push(entry(null, "Stopped", false, "Too many steps in one go."));
  return save({ status: "failed", error: "Too many steps in one go." });
}

/** Stops every waiting journey of an automation (turned off or deleted). */
export async function stopRuns(automationId: string) {
  await db.run("UPDATE automation_runs SET status = 'stopped', resume_at = NULL, waiting_reply = 0 WHERE automation_id = ? AND status IN ('waiting', 'running')", [automationId]);
}

export async function stopRun(runId: string) {
  return (await db.run("UPDATE automation_runs SET status = 'stopped', resume_at = NULL, waiting_reply = 0 WHERE id = ? AND status = 'waiting'", [runId])).affectedRows > 0;
}

export function parseLog(raw: string | null) {
  return json<RunLogEntry[]>(raw, []);
}
