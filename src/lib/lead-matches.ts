import "server-only";
import { pushSoon, pushTo } from "./push";
import { notifyAdmins } from "./push-events";
import { after } from "next/server";
import { db, transaction, uuid } from "./db";
import { randomToken } from "./crypto";
import { clientScope, logClientActivity } from "./crm";
import { propertyTypeLabel } from "./constants";
import { displayPhone, formatPrice } from "./format";
import { fitsClient, isLooking } from "./match";
import { bestSuggestions } from "./match-score";
import { firstName, shortlistMessage, shortlistUrl } from "./lead-shortlist";
import { site } from "./site";
import { getSite } from "./site-settings";
import { normalizePhone, notify, templateSettings } from "./whatsapp";
import type { Staff } from "./auth";
import type { Client, ListingType, PropertyType } from "./types";

// New-lead WhatsApp flow (Leads → Matches to approve):
//   1. A new lead arrives (website enquiry or requirement, Facebook Lead Ads, an
//      integration): they get the "enquiry_welcome" thank-you at once (or it waits in
//      Automations → Messages to approve when set to "Review first").
//   2. The site picks their best matching live listings as a draft.
//   3. The lead owner and the admins get "staff_matches_pending" on WhatsApp, and the draft
//      waits in Matches to approve. Per message (new-lead matches / new listing) it is
//      sent by a person, straight away, after N hours, or daily at a set time (settings.modes).
//   4. Sending makes a private shortlist link (/s/<token>) and messages the client
//      ("matches_ready", or "new_listing_for_you" for a single new listing).
// The same queue gets one draft per suiting lead when a new listing goes live, and their
// reply buttons ("Book a visit", "Show more options", "Not interested") act on the lead.
// Every send skips numbers that replied STOP. Nothing here throws into the caller.

/** Matches per draft. */
const MAX_PER_DRAFT = 5;
/** No new draft for a lead sent matches this recently (unless they asked for more). */
const COOLDOWN_DAYS = 3;
/** One thank-you per number in this window. */
const WELCOME_EVERY_DAYS = 7;
/** Owner is reminded once a draft has waited this long. */
const REMIND_AFTER_HOURS = 4;
/** Shortlist links made from a draft stay open this long. */
const LINK_DAYS = 30;
/** Daytime (IST) for automatic sends. */
const DAY_START_IST = 9;
const DAY_END_IST = 21;
/** A new listing is offered to at most this many leads. */
const MAX_LEADS_PER_LISTING = 200;

/**
 * How a prepared message goes out:
 *   now       straight away (automatic sends wait for daytime, 9 am to 9 pm)
 *   review    waits for someone to send it (Matches to approve / Messages to approve)
 *   auto      waits for review, sent by itself after autoSendHours if nobody did
 *   schedule  waits, and everything waiting goes out daily at sendAt (India time)
 */
export type MatchSendMode = "now" | "review" | "auto" | "schedule";
export type DraftKind = "new_lead" | "new_listing";

export type LeadMatchSettings = {
  /** Thank-you message to every new lead. */
  welcome: boolean;
  /** Thank-you: at once, or into Messages to approve. */
  welcomeMode: "now" | "review";
  /** Draft matches for new leads and new listings. */
  drafts: boolean;
  /** Per message: matches for a new lead (and "show more options"), a new listing for a lead. */
  modes: Record<DraftKind, { mode: MatchSendMode; hours: number; at: string }>;
  /** Old setting (before per-message modes); kept in step with modes.new_lead. */
  autoSendHours: number;
};

const SETTINGS_KEY = "lead_matches";
const SCAN_KEY = "lead_matches_scan_at";
export const AUTO_SEND_CHOICES = [0, 2, 4, 8, 24] as const;
const MODE_VALUES: MatchSendMode[] = ["now", "review", "auto", "schedule"];
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const SCHED_KEY = "lead_matches_sent_on";
export const DEFAULT_LEAD_MATCH_SETTINGS: LeadMatchSettings = {
  welcome: true,
  welcomeMode: "now",
  drafts: true,
  modes: { new_lead: { mode: "review", hours: 4, at: "10:00" }, new_listing: { mode: "review", hours: 4, at: "10:00" } },
  autoSendHours: 0,
};

/** Checks settings from the database or a form; unknown values fall back to `base`. */
export function cleanLeadMatchSettings(v: Partial<LeadMatchSettings> & { autoSendHours?: unknown }, base = DEFAULT_LEAD_MATCH_SETTINGS): LeadMatchSettings {
  const oldHours = Number(v.autoSendHours);
  const legacy = (AUTO_SEND_CHOICES as readonly number[]).includes(oldHours) && oldHours > 0;
  const mode = (k: DraftKind) => {
    const m = (v.modes as Partial<LeadMatchSettings["modes"]> | undefined)?.[k];
    const b = base.modes[k];
    if (!m) return legacy ? { mode: "auto" as const, hours: oldHours, at: b.at } : b;
    const hours = Number(m.hours);
    return {
      mode: MODE_VALUES.includes(m.mode) ? m.mode : b.mode,
      hours: (AUTO_SEND_CHOICES as readonly number[]).includes(hours) && hours > 0 ? hours : b.hours,
      at: typeof m.at === "string" && HM.test(m.at) ? m.at : b.at,
    };
  };
  const modes = { new_lead: mode("new_lead"), new_listing: mode("new_listing") };
  return {
    welcome: v.welcome !== false,
    welcomeMode: v.welcomeMode === "review" ? "review" : "now",
    drafts: v.drafts !== false,
    modes,
    autoSendHours: modes.new_lead.mode === "auto" ? modes.new_lead.hours : 0,
  };
}

export async function leadMatchSettings(): Promise<LeadMatchSettings> {
  const row = await db.one<{ value: string }>("SELECT value FROM app_config WHERE name = ?", [SETTINGS_KEY]);
  try {
    return cleanLeadMatchSettings(JSON.parse(row?.value ?? "{}") as Partial<LeadMatchSettings>);
  } catch {
    return DEFAULT_LEAD_MATCH_SETTINGS;
  }
}

export async function saveLeadMatchSettings(s: LeadMatchSettings) {
  // A daily time already past today starts tomorrow, not the moment it's saved.
  const { day, hm } = istNow();
  const row = await db.one<{ value: string }>("SELECT value FROM app_config WHERE name = ?", [SCHED_KEY]);
  const sentOn = JSON.parse(row?.value ?? "{}") as Partial<Record<DraftKind, string>>;
  let changed = false;
  for (const k of ["new_lead", "new_listing"] as DraftKind[]) {
    if (s.modes[k].mode === "schedule" && hm >= s.modes[k].at && sentOn[k] !== day) {
      sentOn[k] = day;
      changed = true;
    }
  }
  if (changed) await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [SCHED_KEY, JSON.stringify(sentOn)]);
  await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [SETTINGS_KEY, JSON.stringify(s)]);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const parseIds = (v: unknown): string[] => {
  try {
    const a = typeof v === "string" ? JSON.parse(v) : v;
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** "a 2 BHK apartment in Whitefield under ₹80 L", or null when nothing is stated. */
export function requirementText(c: Pick<Client, "bedrooms" | "property_types" | "localities" | "budget_max" | "listing_type">): string | null {
  const type = c.property_types?.[0] ? propertyTypeLabel(c.property_types[0]).split(" / ")[0].toLowerCase() : null;
  const bhk = c.bedrooms ? `${c.bedrooms} BHK` : null;
  const what = [bhk, type ?? (bhk ? "home" : null)].filter(Boolean).join(" ");
  const area = (c.localities ?? "").split(",")[0]?.trim() || null;
  const budget = c.budget_max ? `under ${formatPrice(Number(c.budget_max), c.listing_type ?? undefined)}` : null;
  if (!what && !area && !budget) return null;
  const head = what ? `a ${what}` : "a property";
  return [head, area ? `in ${area}` : null, budget].filter(Boolean).join(" ").replace(/^a ([aeiou])/i, "an $1");
}

async function optedOut(phone: string) {
  return (await db.count("SELECT (SELECT COUNT(*) FROM wa_optouts WHERE phone = ?) + (SELECT COUNT(*) FROM users WHERE phone = ? AND wa_opt_out = 1)", [phone, phone])) > 0;
}

type Person = { id: string; name: string | null; phone: string | null };

async function leadOwner(c: Pick<Client, "assigned_to">): Promise<Person | null> {
  if (!c.assigned_to) return null;
  return db.one<Person>("SELECT id, name, phone FROM users WHERE id = ? AND is_active = 1 AND role IN ('admin', 'agent')", [c.assigned_to]);
}

function activeAdmins() {
  return db.all<Person>("SELECT id, name, phone FROM users WHERE role = 'admin' AND is_active = 1 AND phone IS NOT NULL");
}

/** Sends the "waiting for approval" alert to each person once (by phone). */
async function alertStaff(people: (Person | null)[], what: string) {
  const link = `${site.url}/admin/matches`;
  const seen = new Set<string>();
  for (const p of people) {
    const phone = p?.phone ? normalizePhone(p.phone) : "";
    if (!phone || seen.has(phone)) continue;
    seen.add(phone);
    await notify(phone, "staff_matches_pending", [what, link]);
  }
  // The same, as a notification on their phones and PCs.
  const ids = people.map((p) => p?.id).filter((x): x is string => Boolean(x));
  pushSoon(() => pushTo(ids, "approval_waiting", { title: "Matches waiting for approval", body: what.charAt(0).toUpperCase() + what.slice(1), url: "/admin/matches", tag: "matches" }));
}

/** Listings already sent to this lead (any shortlist) or turned down by them. */
async function alreadyOffered(clientId: string) {
  const rows = await db.all<{ property_id: string }>(
    `SELECT i.property_id FROM lead_shortlist_items i JOIN lead_shortlists s ON s.id = i.shortlist_id WHERE s.client_id = ?
     UNION SELECT property_id FROM lead_match_dismissed WHERE client_id = ?`,
    [clientId, clientId],
  );
  return new Set(rows.map((r) => r.property_id));
}

async function sentRecently(clientId: string) {
  return (
    (await db.count(`SELECT COUNT(*) FROM lead_match_drafts WHERE client_id = ? AND status = 'sent' AND decided_at > UTC_TIMESTAMP(3) - INTERVAL ${COOLDOWN_DAYS} DAY`, [clientId])) > 0
  );
}

function pendingDraftFor(clientId: string) {
  return db.one<{ id: string; property_ids: string }>("SELECT id, property_ids FROM lead_match_drafts WHERE client_id = ? AND status = 'pending' LIMIT 1", [clientId]);
}

function insertDraft(id: string, clientId: string, kind: "new_lead" | "new_listing" | "more", propertyIds: string[]) {
  return db.run("INSERT INTO lead_match_drafts (id, client_id, kind, property_ids) VALUES (?, ?, ?, ?)", [id, clientId, kind, JSON.stringify(propertyIds)]);
}

/** A send that didn't go through: back to pending, with the reason. */
function reopenDraft(id: string, error: string) {
  return db.run("UPDATE lead_match_drafts SET status = 'pending', decided_by = NULL, decided_at = NULL, shortlist_id = NULL, send_error = ? WHERE id = ?", [error.slice(0, 500), id]);
}

/** Runs `fn` after the response when inside a request, else right away (never throws). */
export function inBackground(label: string, fn: () => Promise<unknown>) {
  const run = () => fn().catch((e) => console.error(`[lead-matches] ${label} failed`, e));
  try {
    after(run);
  } catch {
    void run();
  }
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

/**
 * Picks a lead's best new matches as a pending draft. Null when they aren't looking, already
 * have a draft waiting, were sent matches in the last few days (except when they asked for
 * more), or nothing suits them.
 */
export async function draftMatches(client: Client, kind: "new_lead" | "more"): Promise<{ id: string; count: number } | null> {
  if (!isLooking(client) || client.deleted_at) return null;
  if (await pendingDraftFor(client.id)) return null;
  if (kind !== "more" && (await sentRecently(client.id))) return null;
  const skip = await alreadyOffered(client.id);
  const picks = (await bestSuggestions(client, { limit: 20 }))
    .filter((s) => (s.tier === "best" || s.tier === "good") && !skip.has(s.id))
    .slice(0, MAX_PER_DRAFT);
  if (!picks.length) return null;
  const id = uuid();
  await insertDraft(id, client.id, kind, picks.map((p) => p.id));
  return { id, count: picks.length };
}

/**
 * A new lead arrived from outside (not typed in by staff, not a CSV import). Sends the
 * thank-you, drafts their matches and tells the lead owner and the admins. Never throws.
 */
export async function leadArrived(clientId: string, opts: { created: boolean }) {
  try {
    const settings = await leadMatchSettings();
    const client = await db.one<Client>("SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL", [clientId]);
    if (!client?.phone) return;
    const phone = normalizePhone(client.phone);
    const owner = await leadOwner(client);
    const wants = requirementText(client);
    const property = client.property_id
      ? await db.one<{ title: string; locality: string }>("SELECT title, locality FROM properties WHERE id = ?", [client.property_id])
      : null;

    // 1. Thank-you, once a week at most, only once its template is added.
    if (settings.welcome && (await templateSettings()).enquiry_welcome.added && !(await optedOut(phone))) {
      const recent = await db.count(
        `SELECT COUNT(*) FROM messages WHERE recipient_phone = ? AND template_name = 'enquiry_welcome' AND created_at > UTC_TIMESTAMP(3) - INTERVAL ${WELCOME_EVERY_DAYS} DAY`,
        [phone],
      );
      // Already talking on WhatsApp (they wrote to us, got the auto-reply or a reply from the
      // team in the last day): a thank-you on top would be a second greeting.
      const chatting = await db
        .count("SELECT COUNT(*) FROM wa_chat_messages WHERE phone = ? AND created_at > UTC_TIMESTAMP(3) - INTERVAL 1 DAY", [phone])
        .catch(() => 0);
      if (!recent && !chatting) {
        const about = property ? `the ${property.title}, ${property.locality}` : (wants ?? "a property with us");
        const who = owner?.name ? `${firstName(owner.name)} from our team` : "Someone from our team";
        const params = [firstName(client.name), about, who];
        const waiting = await db.count("SELECT COUNT(*) FROM message_approvals WHERE kind = 'welcome' AND phone = ? AND status = 'pending'", [phone]).catch(() => 0);
        if (settings.welcomeMode === "review") {
          if (!waiting)
            await db.insert("message_approvals", {
              id: uuid(),
              kind: "welcome",
              client_id: client.id,
              phone,
              channel: "whatsapp",
              title: "Thank-you message (enquiry_welcome)",
              preview: welcomePreview(params),
              payload: JSON.stringify({ params }),
            });
          if (!waiting) notifyAdmins("approval_waiting", "Message waiting for approval", `Thank-you message to ${client.name}`, "/admin/automations/approvals", "approvals");
        } else {
          const sent = await notify(phone, "enquiry_welcome", params);
          if (sent.ok && !sent.suppressed) await logClientActivity({ clientId, type: "whatsapp", body: "Thank-you message sent on WhatsApp (automatic)." });
        }
      }
    }

    // 2. + 3. Matches for approval, and who to tell.
    const draft = settings.drafts ? await draftMatches(client, "new_lead") : null;
    if (draft && settings.modes.new_lead.mode === "now") {
      inBackground("send matches", () => autoSendDue());
      if (opts.created && owner?.phone)
        await notify(owner.phone, "staff_new_lead", [client.name, displayPhone(client.phone), wants ?? (property ? property.title : "a property"), `${site.url}/admin/clients/${client.id}`]);
    } else if (draft) {
      const what = `${draft.count} match${draft.count === 1 ? "" : "es"} for ${client.name}${wants ? ` (${wants.replace(/^an? /, "")})` : ""}`;
      await alertStaff([owner, ...(await activeAdmins())], what);
    } else if (opts.created && owner?.phone) {
      await notify(owner.phone, "staff_new_lead", [client.name, displayPhone(client.phone), wants ?? (property ? property.title : "a property"), `${site.url}/admin/clients/${client.id}`]);
    }
  } catch (e) {
    console.error("[lead-matches] lead arrival failed", e);
  }
}

/** What the thank-you says, for review (the approved template's wording isn't stored here). */
export function welcomePreview([name, about, who]: string[]) {
  return `Hi ${name}, thank you for your enquiry about ${about}. ${who} will call you shortly.`;
}

/**
 * A listing went live: one draft for each open lead it suits (or added to a draft already
 * waiting), then one alert per lead owner and one to the admins.
 */
export async function listingWentLive(propertyId: string) {
  const settings = await leadMatchSettings();
  if (!settings.drafts) return 0;
  const l = await db.one<{ id: string; title: string; locality: string; price: number; listing_type: ListingType; property_type: PropertyType; bedrooms: number | null }>(
    "SELECT id, title, locality, price, listing_type, property_type, bedrooms FROM public_properties WHERE id = ?",
    [propertyId],
  );
  if (!l) return 0;
  const leads = await db.all<Client>(
    `SELECT c.* FROM clients c
      WHERE c.deleted_at IS NULL AND c.status NOT IN ('won', 'lost') AND c.type NOT IN ('seller', 'landlord')
        AND (c.listing_type IS NULL OR c.listing_type = ?)
        AND NOT EXISTS (SELECT 1 FROM lead_match_dismissed d WHERE d.client_id = c.id AND d.property_id = ?)
        AND NOT EXISTS (SELECT 1 FROM lead_shortlist_items i JOIN lead_shortlists s ON s.id = i.shortlist_id WHERE s.client_id = c.id AND i.property_id = ?)
      ORDER BY c.updated_at DESC LIMIT 2000`,
    [l.listing_type, l.id, l.id],
  );
  const listing = { listing_type: l.listing_type, property_type: l.property_type, price: Number(l.price), bedrooms: l.bedrooms, locality: l.locality };
  const perOwner = new Map<string | null, number>();
  let total = 0;
  for (const c of leads) {
    if (total >= MAX_LEADS_PER_LISTING) break;
    // Only leads who stated something to match on; fitsClient treats blanks as "any".
    if (!c.listing_type && !c.property_types?.length && !c.budget_max && !c.localities) continue;
    if (!isLooking(c) || !fitsClient(c, listing)) continue;
    const pending = await pendingDraftFor(c.id);
    if (pending) {
      const ids = parseIds(pending.property_ids);
      if (ids.includes(l.id) || ids.length >= MAX_PER_DRAFT * 2) continue;
      await db.run("UPDATE lead_match_drafts SET property_ids = ? WHERE id = ? AND status = 'pending'", [JSON.stringify([l.id, ...ids]), pending.id]);
    } else {
      if (await sentRecently(c.id)) continue;
      await insertDraft(uuid(), c.id, "new_listing", [l.id]);
    }
    total++;
    perOwner.set(c.assigned_to, (perOwner.get(c.assigned_to) ?? 0) + 1);
  }
  if (!total) return 0;
  if (settings.modes.new_listing.mode === "now") {
    // Goes out by itself: no "waiting for approval" alerts.
    inBackground("send new-listing matches", () => autoSendDue());
    return total;
  }
  const leadsText = (n: number) => `${n} lead${n === 1 ? "" : "s"}`;
  const listingText = `${l.title} in ${l.locality} (${formatPrice(Number(l.price), l.listing_type)})`;
  const admins = await activeAdmins();
  const adminPhones = new Set(admins.map((a) => normalizePhone(a.phone ?? "")));
  for (const [ownerId, n] of perOwner) {
    if (!ownerId) continue;
    const owner = await leadOwner({ assigned_to: ownerId });
    if (owner?.phone && !adminPhones.has(normalizePhone(owner.phone))) await alertStaff([owner], `the new listing ${listingText} suits ${leadsText(n)} of yours`);
  }
  await alertStaff(admins, `the new listing ${listingText} suits ${leadsText(total)}`);
  return total;
}

/** New listings since the last run (first run: none, it only sets the mark). */
async function scanNewListings() {
  const row = await db.one<{ value: string }>("SELECT value FROM app_config WHERE name = ?", [SCAN_KEY]);
  const now = new Date();
  await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [SCAN_KEY, now.toISOString()]);
  const since = row?.value ? new Date(row.value) : null;
  if (!since || Number.isNaN(since.getTime())) return;
  const fresh = await db.all<{ id: string }>("SELECT id FROM public_properties WHERE approved_at > ? AND approved_at <= ? ORDER BY approved_at LIMIT 50", [since, now]);
  for (const p of fresh) await listingWentLive(p.id).catch((e) => console.error("[lead-matches] listing scan failed", e));
}

async function remindWaiting() {
  // Only drafts that wait for a person (not the ones that go out by themselves).
  const { modes } = await leadMatchSettings();
  const kinds = [
    ...(["review", "auto"].includes(modes.new_lead.mode) ? ["new_lead", "more"] : []),
    ...(["review", "auto"].includes(modes.new_listing.mode) ? ["new_listing"] : []),
  ];
  if (!kinds.length) return;
  const due = await db.all<{ id: string; client_id: string; property_ids: string; name: string; assigned_to: string | null }>(
    `SELECT d.id, d.client_id, d.property_ids, c.name, c.assigned_to FROM lead_match_drafts d JOIN clients c ON c.id = d.client_id
      WHERE d.status = 'pending' AND d.kind IN (?) AND d.reminded_at IS NULL AND d.created_at < UTC_TIMESTAMP(3) - INTERVAL ${REMIND_AFTER_HOURS} HOUR
      LIMIT 50`,
    [kinds],
  );
  for (const d of due) {
    const claimed = await db.run("UPDATE lead_match_drafts SET reminded_at = UTC_TIMESTAMP(3) WHERE id = ? AND reminded_at IS NULL", [d.id]);
    if (!claimed.affectedRows) continue;
    const owner = await leadOwner(d);
    const n = parseIds(d.property_ids).length;
    await alertStaff(owner?.phone ? [owner] : await activeAdmins(), `still waiting, ${n} match${n === 1 ? "" : "es"} for ${d.name}`);
  }
}

function isDaytimeIST(now = new Date()) {
  const h = Math.floor(((now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440) / 60);
  return h >= DAY_START_IST && h < DAY_END_IST;
}

/** India time "HH:MM" and date "YYYY-MM-DD". */
function istNow(now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60_000).toISOString();
  return { day: ist.slice(0, 10), hm: ist.slice(11, 16) };
}

/** Drafts that go out by themselves: per message, now / after N hours (daytime) or at the daily time. */
async function autoSendDue() {
  const { modes } = await leadMatchSettings();
  const { day, hm } = istNow();
  const sentOn = JSON.parse((await db.one<{ value: string }>("SELECT value FROM app_config WHERE name = ?", [SCHED_KEY]))?.value ?? "{}") as Partial<Record<DraftKind, string>>;
  for (const kind of ["new_lead", "new_listing"] as DraftKind[]) {
    const m = modes[kind];
    // "Show more options" drafts follow the new-lead setting.
    const kinds = kind === "new_lead" ? ["new_lead", "more"] : ["new_listing"];
    let after = -1;
    if ((m.mode === "now" || m.mode === "auto") && isDaytimeIST()) after = m.mode === "now" ? 0 : m.hours;
    if (m.mode === "schedule" && hm >= m.at && sentOn[kind] !== day) {
      sentOn[kind] = day;
      await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [SCHED_KEY, JSON.stringify(sentOn)]);
      after = 0;
    }
    if (after < 0) continue;
    const due = await db.all<{ id: string }>(
      `SELECT id FROM lead_match_drafts WHERE status = 'pending' AND kind IN (?) AND created_at <= UTC_TIMESTAMP(3) - INTERVAL ${after} HOUR ORDER BY created_at LIMIT ${m.mode === "schedule" ? 200 : 20}`,
      [kinds],
    );
    for (const d of due) await sendDraft(d.id, null);
  }
}

let running = false;
/** Cron (every minute with the broadcasts): new listings, reminders, automatic sends. */
export async function processLeadMatches() {
  if (running) return;
  running = true;
  try {
    await scanNewListings();
    await remindWaiting();
    await autoSendDue();
  } catch (e) {
    console.error("[lead-matches] cron failed", e);
  } finally {
    running = false;
  }
}

// ---------------------------------------------------------------------------
// Review: list, send, dismiss
// ---------------------------------------------------------------------------

export type DraftListing = { id: string; reference_no: string; title: string; price: number; listing_type: "sale" | "rent"; locality: string; bedrooms: number | null; cover_path: string | null };

export type MatchDraft = {
  id: string;
  kind: "new_lead" | "new_listing" | "more";
  created_at: string;
  reminded_at: string | null;
  client: { id: string; name: string; phone: string; assigned_to: string | null; owner_name: string | null; requirement: string | null };
  listings: DraftListing[];
};

/** Pending drafts this staff member may act on, oldest first, with their live listings. */
export async function pendingDrafts(staff: Staff, limit = 100): Promise<MatchDraft[]> {
  const scope = clientScope(staff);
  const rows = await db.all<{
    id: string;
    kind: MatchDraft["kind"];
    property_ids: string;
    created_at: string;
    reminded_at: string | null;
    client_id: string;
    owner_name: string | null;
  } & Client>(
    `SELECT d.id, d.kind, d.property_ids, d.created_at, d.reminded_at, d.client_id, c.name, c.phone, c.assigned_to,
            c.bedrooms, c.property_types, c.localities, c.budget_max, c.listing_type, u.name AS owner_name
       FROM lead_match_drafts d JOIN clients c ON c.id = d.client_id LEFT JOIN users u ON u.id = c.assigned_to
      WHERE d.status = 'pending' AND ${scope.sql}
      ORDER BY d.created_at LIMIT ${Math.max(1, Math.min(limit, 500))}`,
    scope.values,
  );
  const allIds = [...new Set(rows.flatMap((r) => parseIds(r.property_ids)))];
  const live = allIds.length
    ? await db.all<DraftListing>("SELECT id, reference_no, title, price, listing_type, locality, bedrooms, cover_path FROM public_properties WHERE id IN (?)", [allIds])
    : [];
  const byId = new Map(live.map((l) => [l.id, { ...l, price: Number(l.price) }]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    created_at: r.created_at,
    reminded_at: r.reminded_at,
    client: { id: r.client_id, name: r.name, phone: r.phone, assigned_to: r.assigned_to, owner_name: r.owner_name, requirement: requirementText(r) },
    listings: parseIds(r.property_ids).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
  }));
}

export async function pendingDraftCount(staff: Staff) {
  const scope = clientScope(staff);
  return db.count(`SELECT COUNT(*) FROM lead_match_drafts d JOIN clients c ON c.id = d.client_id WHERE d.status = 'pending' AND ${scope.sql}`, scope.values);
}

export type SendDraftResult =
  | { ok: true; sent: "whatsapp"; message: string }
  /** The template isn't set up yet: send this link yourself. */
  | { ok: true; sent: "manual"; message: string; waLink: string }
  | { ok: false; error: string };

/**
 * Sends a pending draft: a private shortlist link of the chosen listings (default: all of
 * them), messaged to the client with the matches template. `actorId` null = automatic.
 * The caller checks the staff member may see the lead.
 */
export async function sendDraft(draftId: string, actorId: string | null, chosen?: string[]): Promise<SendDraftResult> {
  const d = await db.one<{ id: string; client_id: string; kind: MatchDraft["kind"]; property_ids: string }>(
    "SELECT id, client_id, kind, property_ids FROM lead_match_drafts WHERE id = ? AND status = 'pending'",
    [draftId],
  );
  if (!d) return { ok: false, error: "This draft was already sent or dismissed." };
  const client = await db.one<Client>("SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL", [d.client_id]);
  if (!client) return { ok: false, error: "This lead is in Trash." };
  const phone = normalizePhone(client.phone ?? "");
  if (!phone) return { ok: false, error: "This lead has no phone number." };
  if (await optedOut(phone)) return { ok: false, error: `${client.name} replied STOP to our WhatsApp messages, so nothing can be sent.` };

  const offered = parseIds(d.property_ids);
  const wanted = chosen ? offered.filter((id) => chosen.includes(id)) : offered;
  if (!wanted.length) return { ok: false, error: "Keep at least one listing, or dismiss the draft." };
  const live = await db.all<DraftListing>("SELECT id, reference_no, title, price, listing_type, locality, bedrooms, cover_path FROM public_properties WHERE id IN (?)", [wanted]);
  const ids = wanted.filter((id) => live.some((l) => l.id === id));
  if (!ids.length) return { ok: false, error: "None of these listings is live any more. Dismiss this draft." };

  // Claim it first, so two people (or the cron) can't send it twice.
  const claim = await db.run("UPDATE lead_match_drafts SET status = 'sent', decided_by = ?, decided_at = UTC_TIMESTAMP(3), send_error = NULL WHERE id = ? AND status = 'pending'", [actorId, d.id]);
  if (!claim.affectedRows) return { ok: false, error: "This draft was already sent or dismissed." };

  const shortlistId = uuid();
  const token = randomToken();
  const single = ids.length === 1 && d.kind === "new_listing";
  const title = single ? "New listing for you" : `Picked for ${firstName(client.name)}`;
  try {
    await transaction(async (tx) => {
      await tx.run(
        `INSERT INTO lead_shortlists (id, token, client_id, created_by, title, note, sent_at, expires_at)
         VALUES (?, ?, ?, ?, ?, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3) + INTERVAL ${LINK_DAYS} DAY)`,
        [shortlistId, token, client.id, actorId, title],
      );
      for (const [i, propertyId] of ids.entries()) await tx.insert("lead_shortlist_items", { shortlist_id: shortlistId, property_id: propertyId, sort_order: i });
      await tx.run("UPDATE lead_match_drafts SET shortlist_id = ?, property_ids = ? WHERE id = ?", [shortlistId, JSON.stringify(ids), d.id]);
    });
  } catch (e) {
    console.error("[lead-matches] shortlist failed", e);
    await reopenDraft(d.id, "Couldn't make the link.");
    return { ok: false, error: "Couldn't make the shortlist link. Please try again." };
  }

  const url = shortlistUrl(token);
  const name = firstName(client.name);
  const template = single ? "new_listing_for_you" : "matches_ready";
  const how = actorId ? "" : " (automatic)";
  const settings = await templateSettings();

  if (!settings[template].added) {
    // No template yet: the agent sends it from their own WhatsApp.
    const text = shortlistMessage(client.name, (await getSite()).name, url, ids.length);
    await logClientActivity({ clientId: client.id, type: "shortlist", body: `Matches approved: ${title} (${ids.length} listing${ids.length === 1 ? "" : "s"}), link ready to send.`, actorId });
    return { ok: true, sent: "manual", message: "Link ready. Send it from your WhatsApp.", waLink: `https://wa.me/${phone}?text=${encodeURIComponent(text)}` };
  }

  const l = live.find((x) => x.id === ids[0])!;
  const params = single
    ? [name, l.title, l.locality, formatPrice(Number(l.price), l.listing_type), url]
    : [name, requirementText(client) ?? "a property", String(ids.length), url];
  const res = await notify(phone, template, params);
  if (!res.ok) {
    // Put it back so someone can try again; the link is kept off the lead's list.
    await db.run("DELETE FROM lead_shortlists WHERE id = ?", [shortlistId]);
    await reopenDraft(d.id, res.error ?? "Send failed");
    return { ok: false, error: `WhatsApp didn't send it: ${res.error ?? "unknown error"}` };
  }
  await logClientActivity({ clientId: client.id, type: "shortlist", body: `Sent on WhatsApp${how}: ${title} (${ids.length} listing${ids.length === 1 ? "" : "s"})`, actorId });
  await db.update("clients", { last_contact_at: new Date() }, "id = ?", [client.id]);
  return { ok: true, sent: "whatsapp", message: `Sent to ${client.name} on WhatsApp.` };
}

export async function dismissDraft(draftId: string, actorId: string) {
  const r = await db.run("UPDATE lead_match_drafts SET status = 'dismissed', decided_by = ?, decided_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'pending'", [actorId, draftId]);
  return r.affectedRows > 0;
}

/** The client id of a pending draft, for the permission check. */
export async function draftClientId(draftId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(draftId)) return null;
  return (await db.one<{ client_id: string }>("SELECT client_id FROM lead_match_drafts WHERE id = ?", [draftId]))?.client_id ?? null;
}

// ---------------------------------------------------------------------------
// Reply buttons
// ---------------------------------------------------------------------------

/** Buttons that mean "get back to me": a reminder for the lead owner now. */
const CALL_BACK = ["BOOK A VISIT", "RESERVE A SLOT", "INTERESTED", "CONFIRM", "RESCHEDULE", "SEND BROCHURE", "YES, STILL LOOKING"];
/** Buttons that make the lead hot. */
const HOT = ["BOOK A VISIT", "RESERVE A SLOT", "INTERESTED"];
/** Buttons that ask for more listings. */
const MORE = ["SHOW MORE OPTIONS", "SHOW ME OTHERS", "SEND SHORTLIST"];
const NOT_INTERESTED = ["NOT INTERESTED"];
const QUIET = ["NOT NOW", "NOT FOR ME"];

/** A quick-reply button tapped by a lead on one of our templates. Never throws. */
export async function onButtonReply(phoneRaw: string, label: string) {
  try {
    const text = label.trim().toUpperCase();
    if (![...CALL_BACK, ...MORE, ...NOT_INTERESTED, ...QUIET].includes(text)) return;
    const phone = normalizePhone(phoneRaw);
    const client = await db.one<Client>("SELECT * FROM clients WHERE phone = ? AND deleted_at IS NULL", [phone]);
    if (!client) return;
    await logClientActivity({ clientId: client.id, type: "whatsapp", body: `Tapped "${label.trim()}" on WhatsApp.` });
    await db.update("clients", { last_contact_at: new Date() }, "id = ?", [client.id]);
    const remind = async (message: string) =>
      db.insert("lead_reminders", { id: uuid(), client_id: client.id, user_id: client.assigned_to, remind_at: new Date(), message: message.slice(0, 500), created_by: null });

    if (CALL_BACK.includes(text)) {
      await remind(`${client.name} tapped "${label.trim()}" on WhatsApp. Call them back.`);
      if (HOT.includes(text) && client.temperature !== "hot") await db.update("clients", { temperature: "hot" }, "id = ?", [client.id]);
    } else if (MORE.includes(text)) {
      const draft = await draftMatches(client, "more");
      if (draft) {
        await alertStaff([await leadOwner(client), ...(await activeAdmins())], `${client.name} asked for more options, ${draft.count} new match${draft.count === 1 ? "" : "es"} ready`);
      } else {
        await remind(`${client.name} asked for more options on WhatsApp, but no new matches were found. Call them.`);
      }
    } else if (NOT_INTERESTED.includes(text)) {
      const last = await db.one<{ property_ids: string }>(
        "SELECT property_ids FROM lead_match_drafts WHERE client_id = ? AND status = 'sent' AND kind = 'new_listing' AND decided_at > UTC_TIMESTAMP(3) - INTERVAL 14 DAY ORDER BY decided_at DESC LIMIT 1",
        [client.id],
      );
      for (const id of parseIds(last?.property_ids)) {
        await db.run("INSERT IGNORE INTO lead_match_dismissed (client_id, property_id) VALUES (?, ?)", [client.id, id]);
      }
    }
  } catch (e) {
    console.error("[lead-matches] button reply failed", e);
  }
}
