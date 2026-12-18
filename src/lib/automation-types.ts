// Automations (Make.com / Zapier style journeys): the part both the builder (client) and the
// engine (src/lib/automations.ts, server) use. No database here.
//
// A journey is one trigger and a tree of steps. "If / else" steps hold two branches (yes /
// no); every other step runs in order. A run remembers the id of the next step to run, so
// the tree can be walked again after a wait (findStep / nextAfter).

export type TriggerType =
  | "lead_created"
  | "stage_changed"
  | "whatsapp_received"
  | "tag_added"
  | "lead_assigned"
  | "visit_booked"
  | "visit_updated"
  | "lead_quiet"
  | "follow_up_due"
  | "reminder_overdue"
  | "enquiry_received"
  | "schedule"
  | "wa_opted_out"
  | "broadcast_replied"
  | "wa_failed"
  | "visit_upcoming"
  | "listing_event"
  | "listing_expiring"
  | "deal_event";

export type StepType =
  | "send_template"
  | "send_text"
  | "wait"
  | "wait_reply"
  | "condition"
  | "change_stage"
  | "assign"
  | "add_tag"
  | "remove_tag"
  | "reminder"
  | "note"
  | "chat_status"
  | "stop"
  | "wait_hours"
  | "set_temperature"
  | "set_follow_up"
  | "prepare_matches"
  | "send_email"
  | "email_staff"
  | "webhook"
  | "offer_listing";

/** Step settings. Every value is a string or a string list, so forms stay simple. */
export type StepConfig = Record<string, string | string[] | undefined>;

export type Step = { id: string; type: StepType; config: StepConfig; yes?: Step[]; no?: Step[] };
export type Trigger = { type: TriggerType; config: StepConfig };

export type ConditionField = "replied" | "stage" | "source" | "tag" | "owner" | "desk" | "hours" | "window" | "temperature" | "email" | "visit" | "random";

export type TriggerGroup = "Leads" | "WhatsApp" | "Site visits" | "Listings & owners" | "Deals" | "Schedule";
export const TRIGGER_GROUPS: TriggerGroup[] = ["Leads", "WhatsApp", "Site visits", "Listings & owners", "Deals", "Schedule"];

export const TRIGGERS: { type: TriggerType; label: string; hint: string; icon: string; group: TriggerGroup }[] = [
  { type: "lead_created", label: "New lead arrives", hint: "Website, WhatsApp, Facebook, portals, partners, imports, added by the team", icon: "✨", group: "Leads" },
  { type: "stage_changed", label: "Lead moves stage", hint: "Moved to a stage by anyone, or by another automation", icon: "🔀", group: "Leads" },
  { type: "lead_assigned", label: "Lead assigned", hint: "A lead gets an owner (automatically or by hand)", icon: "👤", group: "Leads" },
  { type: "tag_added", label: "Tag added to a lead", hint: "Someone tags a lead, e.g. Hot or NRI", icon: "🏷️", group: "Leads" },
  { type: "enquiry_received", label: "Lead enquires about a property", hint: "A lead (new or existing) sends an enquiry on a listing", icon: "🏠", group: "Leads" },
  { type: "lead_quiet", label: "Lead goes quiet", hint: "An open lead nobody has contacted for some days", icon: "🌙", group: "Leads" },
  { type: "follow_up_due", label: "Follow-up date reached", hint: "The lead's next follow-up date and time arrives", icon: "📌", group: "Leads" },
  { type: "reminder_overdue", label: "Reminder overdue", hint: "A reminder on a lead is still not done some hours after it was due", icon: "⏰", group: "Leads" },
  { type: "whatsapp_received", label: "WhatsApp message received", hint: "A customer writes to your number (any, a word, a button, a photo…)", icon: "💬", group: "WhatsApp" },
  { type: "broadcast_replied", label: "Replied to a broadcast", hint: "Someone answers one of your broadcasts (any, or a particular one)", icon: "📢", group: "WhatsApp" },
  { type: "wa_opted_out", label: "Opted out (STOP)", hint: "A number replies STOP or is opted out by the team", icon: "🚫", group: "WhatsApp" },
  { type: "wa_failed", label: "WhatsApp message failed", hint: "A message from the chat or a journey couldn't be delivered", icon: "⚠️", group: "WhatsApp" },
  { type: "visit_booked", label: "Site visit booked", hint: "A visit is requested on the website or scheduled by the team", icon: "📅", group: "Site visits" },
  { type: "visit_upcoming", label: "Site visit coming up", hint: "Some hours before a booked visit (reminders, directions)", icon: "🕑", group: "Site visits" },
  { type: "visit_updated", label: "Site visit done / missed / cancelled", hint: "A visit is marked done, no-show or cancelled", icon: "🏠", group: "Site visits" },
  { type: "listing_event", label: "Something happens to a listing", hint: "Submitted, approved, rejected, sold, expired, change requests, enquiries, site audit… (runs for the owner)", icon: "🏢", group: "Listings & owners" },
  { type: "listing_expiring", label: "Listing about to expire", hint: "Some days before a live listing expires (runs for the owner)", icon: "⌛", group: "Listings & owners" },
  { type: "deal_event", label: "Deal created / closed / paid", hint: "A deal is created, closed, cancelled or its commission is paid (runs for the deal's lead)", icon: "🤝", group: "Deals" },
  { type: "schedule", label: "On a schedule", hint: "Every day or chosen weekdays at a time, for all leads matching your filters", icon: "🗓️", group: "Schedule" },
];

/** Triggers whose journey is about a lead (the "Only for leads where…" filters apply). */
export const OWNER_TRIGGERS: TriggerType[] = ["listing_event", "listing_expiring"];
export const isLeadTrigger = (t: TriggerType) => !OWNER_TRIGGERS.includes(t);

export const LISTING_EVENTS = [
  { value: "submitted", label: "Submitted by the owner" },
  { value: "review_started", label: "Review started" },
  { value: "approved", label: "Approved (live)" },
  { value: "rejected", label: "Rejected" },
  { value: "sold", label: "Sold / rented out" },
  { value: "withdrawn_by_owner", label: "Withdrawn by the owner" },
  { value: "expired", label: "Expired" },
  { value: "expiry_extended", label: "Expiry extended" },
  { value: "change_requested", label: "Owner asked for a change" },
  { value: "change_approved", label: "Change approved" },
  { value: "change_rejected", label: "Change rejected" },
  { value: "enquiry_received", label: "Got an enquiry" },
  { value: "verification_scheduled", label: "Site audit scheduled" },
  { value: "verified_on_site", label: "Verified on site" },
  { value: "verification_issues", label: "Site audit found issues" },
  { value: "edited", label: "Edited by the team" },
];

export const DEAL_EVENTS = [
  { value: "created", label: "Deal created" },
  { value: "closed", label: "Deal closed" },
  { value: "cancelled", label: "Deal cancelled" },
  { value: "paid", label: "Commission fully received" },
];

export const WA_KINDS = [
  { value: "any", label: "Any kind" },
  { value: "text", label: "Text" },
  { value: "button", label: "Button tap (template quick reply)" },
  { value: "media", label: "Photo, video, voice note or document" },
  { value: "location", label: "Location" },
];

export const LISTING_TYPES = [
  { value: "sale", label: "For sale" },
  { value: "rent", label: "For rent" },
];

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export type StepGroup = "WhatsApp" | "Messages" | "Timing" | "Logic" | "Lead";

export const STEPS: { type: StepType; label: string; hint: string; icon: string; group: StepGroup; color: string }[] = [
  { type: "send_template", label: "Send WhatsApp template", hint: "An approved template: works any time", icon: "📨", group: "WhatsApp", color: "#10b981" },
  { type: "send_text", label: "Send WhatsApp message", hint: "Free text: only within 24 h of their last message", icon: "💬", group: "WhatsApp", color: "#10b981" },
  { type: "chat_status", label: "Set chat status", hint: "Open, pending or resolved in Live chat", icon: "📥", group: "WhatsApp", color: "#10b981" },
  { type: "wait", label: "Wait", hint: "Pause for minutes, hours or days", icon: "⏳", group: "Timing", color: "#f59e0b" },
  { type: "wait_reply", label: "Wait for reply", hint: "Continue when they reply, or after a time limit", icon: "⌛", group: "Timing", color: "#f59e0b" },
  { type: "condition", label: "If / else", hint: "Split the journey on a check", icon: "🔀", group: "Logic", color: "#8b5cf6" },
  { type: "stop", label: "End journey", hint: "Stop here", icon: "⏹️", group: "Logic", color: "#64748b" },
  { type: "change_stage", label: "Change stage", hint: "Move the lead in the pipeline", icon: "📊", group: "Lead", color: "#3b82f6" },
  { type: "assign", label: "Assign lead", hint: "To a person, or the next on the desk", icon: "👤", group: "Lead", color: "#3b82f6" },
  { type: "add_tag", label: "Add tag", hint: "Tag the lead", icon: "🏷️", group: "Lead", color: "#3b82f6" },
  { type: "remove_tag", label: "Remove tag", hint: "Untag the lead", icon: "🏷️", group: "Lead", color: "#3b82f6" },
  { type: "reminder", label: "Create reminder", hint: "Remind the owner (or someone) to follow up", icon: "⏰", group: "Lead", color: "#3b82f6" },
  { type: "note", label: "Add note", hint: "Write on the lead's timeline", icon: "📝", group: "Lead", color: "#3b82f6" },
  { type: "wait_hours", label: "Wait for business hours", hint: "Pause until you're open (Live chat business hours)", icon: "🕘", group: "Timing", color: "#f59e0b" },
  { type: "set_temperature", label: "Set temperature", hint: "Hot, warm or cold", icon: "🌡️", group: "Lead", color: "#3b82f6" },
  { type: "set_follow_up", label: "Set follow-up date", hint: "Next follow-up in hours or days", icon: "📌", group: "Lead", color: "#3b82f6" },
  { type: "prepare_matches", label: "Prepare property matches", hint: "Pick the best listings for the lead, to approve and send", icon: "🏘️", group: "Lead", color: "#3b82f6" },
  { type: "send_email", label: "Email the lead", hint: "Only leads with an email address", icon: "✉️", group: "Messages", color: "#0ea5e9" },
  { type: "email_staff", label: "Email the team", hint: "Tell the owner or a colleague by email", icon: "📣", group: "Messages", color: "#0ea5e9" },
  { type: "webhook", label: "Send to another app (webhook)", hint: "POST the lead's details to a URL (Zapier, Make, Sheets…)", icon: "🔗", group: "Messages", color: "#0ea5e9" },
  { type: "offer_listing", label: "Offer the listing to matching leads", hint: "Listing journeys: prepare it for every lead it suits, to approve and send", icon: "🏘️", group: "Lead", color: "#3b82f6" },
];

export const STEP_GROUPS: StepGroup[] = ["WhatsApp", "Messages", "Timing", "Logic", "Lead"];

// ---------------------------------------------------------------------------
// Channels (the icons on the Journeys list) and when a message is sent
// ---------------------------------------------------------------------------

export type Channel = "whatsapp" | "email" | "webhook" | "crm";
export const CHANNELS: { key: Channel; label: string }[] = [
  { key: "whatsapp", label: "WhatsApp" },
  { key: "email", label: "Email" },
  { key: "webhook", label: "Another app (webhook)" },
  { key: "crm", label: "Leads / CRM" },
];
const STEP_CHANNEL: Partial<Record<StepType, Channel>> = {
  send_template: "whatsapp",
  send_text: "whatsapp",
  chat_status: "whatsapp",
  send_email: "email",
  email_staff: "email",
  webhook: "webhook",
  change_stage: "crm",
  assign: "crm",
  add_tag: "crm",
  remove_tag: "crm",
  reminder: "crm",
  note: "crm",
  set_temperature: "crm",
  set_follow_up: "crm",
  prepare_matches: "crm",
  offer_listing: "crm",
};
/** Every channel a journey uses (branches included), in the order of CHANNELS. */
export function journeyChannels(steps: Step[]): Channel[] {
  const used = new Set(flatten(steps).map((s) => STEP_CHANNEL[s.type]).filter(Boolean));
  return CHANNELS.map((c) => c.key).filter((k) => used.has(k));
}

/** Steps that send a message to the lead: they can go out now, wait for review, or be scheduled. */
export const MESSAGE_STEPS: StepType[] = ["send_template", "send_text", "send_email"];
export type SendMode = "now" | "review" | "schedule";
export const SEND_MODES: { value: SendMode; label: string; hint: string }[] = [
  { value: "now", label: "Send immediately", hint: "Goes out as soon as the journey reaches it" },
  { value: "review", label: "Review first", hint: "Waits in Messages to approve; the journey goes on once someone sends or skips it" },
  { value: "schedule", label: "Schedule", hint: "Goes out at a set time of day, or when you're open" },
];
export const sendMode = (c: StepConfig): SendMode => (str(c.send) === "review" || str(c.send) === "schedule" ? (str(c.send) as SendMode) : "now");
/** Schedule: "business" (next business hours) or a time of day "HH:MM" (India time). */
export const isSendAt = (v: string) => v === "business" || /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export function describeSend(c: StepConfig) {
  const m = sendMode(c);
  if (m === "review") return "after review";
  if (m === "schedule") return str(c.sendAt) === "business" ? "in business hours" : `at ${timeLabel(str(c.sendAt))}`;
  return "";
}
/** "09:30" → "9:30 am". */
export function timeLabel(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hm;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

export const CONDITIONS: { field: ConditionField; label: string; ops: { value: string; label: string }[]; needsValue: boolean }[] = [
  { field: "replied", label: "Customer replied on WhatsApp (since this journey started)", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  { field: "stage", label: "Lead's stage", ops: [{ value: "is", label: "is" }, { value: "not", label: "is not" }], needsValue: true },
  { field: "source", label: "Lead's source", ops: [{ value: "is", label: "is" }, { value: "not", label: "is not" }], needsValue: true },
  { field: "tag", label: "Lead's tags", ops: [{ value: "has", label: "include" }, { value: "lacks", label: "don't include" }], needsValue: true },
  { field: "owner", label: "Lead has an owner", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  { field: "desk", label: "Lead's desk", ops: [{ value: "is", label: "is" }, { value: "not", label: "is not" }], needsValue: true },
  { field: "hours", label: "Inside business hours (Live chat settings)", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  { field: "window", label: "24-hour WhatsApp window is open", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  { field: "temperature", label: "Lead's temperature", ops: [{ value: "is", label: "is" }, { value: "not", label: "is not" }], needsValue: true },
  { field: "email", label: "Lead has an email address", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  { field: "visit", label: "Lead has an upcoming site visit", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  {
    field: "random",
    label: "Random split (A/B test): share going to Yes",
    ops: [
      { value: "50", label: "50%" },
      { value: "25", label: "25%" },
      { value: "75", label: "75%" },
      { value: "10", label: "10%" },
    ],
    needsValue: false,
  },
];

export const TEMPERATURES = [
  { value: "hot", label: "🔥 Hot" },
  { value: "warm", label: "Warm" },
  { value: "cold", label: "🧊 Cold" },
];

export const VISIT_OUTCOMES = [
  { value: "done", label: "Done" },
  { value: "no_show", label: "No-show" },
  { value: "cancelled", label: "Cancelled" },
];

/** Words a message can contain; replaced with the lead's details when sent. */
export const VARIABLES: { token: string; label: string }[] = [
  { token: "{first_name}", label: "First name" },
  { token: "{name}", label: "Full name" },
  { token: "{phone}", label: "Phone" },
  { token: "{agent_name}", label: "Owner's name" },
  { token: "{agent_phone}", label: "Owner's phone" },
  { token: "{stage}", label: "Stage" },
  { token: "{locality}", label: "Areas wanted" },
  { token: "{budget}", label: "Budget" },
  { token: "{property}", label: "Property" },
  { token: "{property_ref}", label: "Property ref" },
  { token: "{property_link}", label: "Property link" },
  { token: "{price}", label: "Price" },
  { token: "{visit_time}", label: "Visit time" },
  { token: "{deal_value}", label: "Deal value" },
];

export const UNITS = [
  { value: "minutes", label: "minutes" },
  { value: "hours", label: "hours" },
  { value: "days", label: "days" },
];

export const UNIT_MS: Record<string, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };

export const MAX_STEPS = 60;
/** Longest wait one step may ask for: 90 days. */
export const MAX_WAIT_MS = 90 * 86_400_000;

export const stepMeta = (t: StepType) => STEPS.find((s) => s.type === t) ?? STEPS[0];
export const triggerMeta = (t: TriggerType) => TRIGGERS.find((s) => s.type === t) ?? TRIGGERS[0];
export const isTriggerType = (v: unknown): v is TriggerType => TRIGGERS.some((t) => t.type === v);
export const isStepType = (v: unknown): v is StepType => STEPS.some((t) => t.type === v);

export const str = (v: string | string[] | undefined) => (Array.isArray(v) ? (v[0] ?? "") : (v ?? ""));
export const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

export function waitMs(config: StepConfig) {
  const n = Number(str(config.amount));
  const unit = UNIT_MS[str(config.unit)] ?? 0;
  return Number.isFinite(n) && n > 0 ? Math.min(n * unit, MAX_WAIT_MS) : 0;
}

// ---------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------

export function newStepId() {
  return `s${Math.random().toString(36).slice(2, 10)}`;
}

/** Every step in order (depth first: yes branch, then no branch). */
export function flatten(steps: Step[]): Step[] {
  return steps.flatMap((s) => [s, ...flatten(s.yes ?? []), ...flatten(s.no ?? [])]);
}

export function findStep(steps: Step[], id: string | null | undefined): Step | null {
  if (!id) return null;
  return flatten(steps).find((s) => s.id === id) ?? null;
}

/** The list a step sits in and its index there. */
function locate(steps: Step[], id: string): { list: Step[]; index: number; parent: Step | null } | null {
  const walk = (list: Step[], parent: Step | null): ReturnType<typeof locate> => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return { list, index: i, parent };
      for (const b of [list[i].yes, list[i].no]) {
        const hit = b ? walk(b, list[i]) : null;
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(steps, null);
}

/** The step that runs after `id` finishes: its next sibling, else the step after its if / else. */
export function nextAfter(steps: Step[], id: string): string | null {
  const at = locate(steps, id);
  if (!at) return null;
  if (at.index + 1 < at.list.length) return at.list[at.index + 1].id;
  return at.parent ? nextAfter(steps, at.parent.id) : null;
}

/** The first step of an if / else branch, or what follows the if / else when it's empty. */
export function branchStart(steps: Step[], cond: Step, yes: boolean): string | null {
  const b = yes ? cond.yes : cond.no;
  return b?.length ? b[0].id : nextAfter(steps, cond.id);
}

/** Where a new or moved step goes: list of `parent`'s branch (or the top), at `index`. */
export type Slot = { parent: string | null; branch: "yes" | "no" | null; index: number };

function mapLists(steps: Step[], fn: (list: Step[], parent: string | null, branch: "yes" | "no" | null) => Step[], parent: string | null = null, branch: "yes" | "no" | null = null): Step[] {
  const mapped = steps.map((s) => ({
    ...s,
    ...(s.type === "condition" ? { yes: mapLists(s.yes ?? [], fn, s.id, "yes"), no: mapLists(s.no ?? [], fn, s.id, "no") } : {}),
  }));
  return fn(mapped, parent, branch);
}

export function insertStep(steps: Step[], slot: Slot, step: Step): Step[] {
  return mapLists(steps, (list, parent, branch) => {
    if (parent !== slot.parent || branch !== slot.branch) return list;
    const copy = [...list];
    copy.splice(Math.max(0, Math.min(slot.index, copy.length)), 0, step);
    return copy;
  });
}

export function removeStep(steps: Step[], id: string): Step[] {
  return mapLists(steps, (list) => list.filter((s) => s.id !== id));
}

export function updateStep(steps: Step[], id: string, patch: Partial<Step>): Step[] {
  return mapLists(steps, (list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
}

/** True when `id` is `ancestor` or inside one of its branches (a step can't move into itself). */
export function isInside(steps: Step[], ancestor: string, id: string) {
  const a = findStep(steps, ancestor);
  return Boolean(a && flatten([a]).some((s) => s.id === id));
}

/** Moves a step (with its branches) to a slot. Slots in the same list shift by one when moving down. */
export function moveStep(steps: Step[], id: string, slot: Slot): Step[] {
  const step = findStep(steps, id);
  if (!step || (slot.parent && isInside(steps, id, slot.parent))) return steps;
  const at = locate(steps, id);
  let index = slot.index;
  const fromBranch = at?.parent ? (at.parent.yes === at.list ? "yes" : "no") : null;
  const sameList = at && (at.parent?.id ?? null) === slot.parent && fromBranch === slot.branch;
  if (sameList && at && at.index < index) index -= 1;
  return insertStep(removeStep(steps, id), { ...slot, index }, step);
}

/** A copy with new ids (Duplicate). */
export function cloneStep(s: Step): Step {
  return { ...s, id: newStepId(), config: { ...s.config }, ...(s.type === "condition" ? { yes: (s.yes ?? []).map(cloneStep), no: (s.no ?? []).map(cloneStep) } : {}) };
}

export function blankStep(type: StepType): Step {
  const defaults: Partial<Record<StepType, StepConfig>> = {
    wait: { amount: "1", unit: "days" },
    wait_reply: { amount: "1", unit: "days" },
    condition: { field: "replied", op: "yes" },
    assign: { to: "auto" },
    reminder: { inHours: "2", who: "owner", message: "Follow up with {first_name}" },
    chat_status: { status: "pending" },
    set_temperature: { temperature: "hot" },
    set_follow_up: { amount: "1", unit: "days" },
    email_staff: { who: "owner", subject: "{name} needs attention", text: "{name} ({phone}) — stage {stage}." },
    send_email: { subject: "Your property search with us" },
  };
  return { id: newStepId(), type, config: { ...(defaults[type] ?? {}) }, ...(type === "condition" ? { yes: [], no: [] } : {}) };
}

// ---------------------------------------------------------------------------
// Checks before saving (the server checks again)
// ---------------------------------------------------------------------------

export function stepProblem(s: Step): string | null {
  const c = s.config;
  if (MESSAGE_STEPS.includes(s.type) && sendMode(c) === "schedule" && !isSendAt(str(c.sendAt))) return "Pick when to send it.";
  switch (s.type) {
    case "send_template":
      return str(c.name) ? null : "Pick a template.";
    case "send_text":
    case "note":
      return str(c.text).trim() ? null : "Write the message.";
    case "wait":
    case "wait_reply":
      return waitMs(c) > 0 ? null : "Set how long (up to 90 days).";
    case "condition": {
      const def = CONDITIONS.find((d) => d.field === str(c.field));
      if (!def) return "Pick what to check.";
      if (!def.ops.some((o) => o.value === str(c.op))) return "Pick the comparison.";
      return def.needsValue && !str(c.value) ? "Pick the value to compare with." : null;
    }
    case "change_stage":
      return str(c.stage) ? null : "Pick the stage.";
    case "assign":
      return str(c.to) ? null : "Pick who gets the lead.";
    case "add_tag":
    case "remove_tag":
      return str(c.tag) ? null : "Pick the tag.";
    case "reminder":
      return str(c.message).trim() && Number(str(c.inHours)) >= 0 ? null : "Write the reminder.";
    case "chat_status":
      return ["open", "pending", "resolved"].includes(str(c.status)) ? null : "Pick the status.";
    case "set_temperature":
      return ["hot", "warm", "cold"].includes(str(c.temperature)) ? null : "Pick the temperature.";
    case "set_follow_up":
      return waitMs(c) > 0 ? null : "Set when (up to 90 days).";
    case "send_email":
    case "email_staff":
      return str(c.subject).trim() && str(c.text).trim() ? null : "Write the subject and the message.";
    case "offer_listing":
      return null;
    case "webhook":
      return /^https:\/\/[^\s/]+\.[^\s]+$/i.test(str(c.url).trim()) ? null : "Paste the https:// address to send to.";
    default:
      return null;
  }
}

export function triggerProblem(t: Trigger): string | null {
  if (t.type === "stage_changed" && !str(t.config.to)) return "Pick the stage that starts this journey.";
  if (t.type === "tag_added" && !str(t.config.tag)) return "Pick the tag that starts this journey.";
  if (t.type === "lead_quiet" && !(Number(str(t.config.days)) >= 1 && Number(str(t.config.days)) <= 90)) return "Set after how many days (1–90).";
  if (t.type === "visit_updated" && !list(t.config.statuses).length) return "Tick at least one: done, no-show or cancelled.";
  if (t.type === "listing_event" && !list(t.config.events).length) return "Tick at least one listing event.";
  if (t.type === "deal_event" && !list(t.config.events).length) return "Tick at least one deal event.";
  const num = (k: string, lo: number, hi: number) => Number(str(t.config[k])) >= lo && Number(str(t.config[k])) <= hi;
  if (t.type === "visit_upcoming" && !num("hours", 1, 168)) return "Set how many hours before the visit (1–168).";
  if (t.type === "reminder_overdue" && !num("hours", 1, 720)) return "Set how many hours overdue (1–720).";
  if (t.type === "listing_expiring" && !num("days", 1, 60)) return "Set how many days before expiry (1–60).";
  if (t.type === "schedule") {
    if (!list(t.config.days).length) return "Tick at least one day.";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(str(t.config.time))) return "Pick the time.";
  }
  if (t.type === "whatsapp_received" && str(t.config.match) && str(t.config.match) !== "any" && !str(t.config.keyword).trim()) return "Type the word to look for, or choose Any message.";
  return null;
}

// ---------------------------------------------------------------------------
// Ready-made journeys ("Start from a recipe")
// ---------------------------------------------------------------------------

export type Recipe = { key: string; name: string; description: string; trigger: Trigger; steps: () => Step[] };

const s = (type: StepType, config: StepConfig = {}, branches?: { yes?: Step[]; no?: Step[] }): Step => ({ ...blankStep(type), config: { ...blankStep(type).config, ...config }, ...(branches ?? {}) });

export const RECIPES: Recipe[] = [
  {
    key: "visit_tomorrow",
    name: "Site visit tomorrow: send a reminder",
    description: "24 hours before a booked visit, send the lead a WhatsApp reminder with the time ({visit_time}) and the property, and remind the owner.",
    trigger: { type: "visit_upcoming", config: { hours: "24" } },
    steps: () => [s("send_template"), s("reminder", { inHours: "0", who: "owner", message: "{first_name}'s visit is tomorrow at {visit_time}: confirm with the owner of {property}." })],
  },
  {
    key: "listing_live",
    name: "Listing approved: tell the owner, offer to leads",
    description: "When a listing goes live, send the owner a template with the link and prepare it for every lead it suits.",
    trigger: { type: "listing_event", config: { events: ["approved"] } },
    steps: () => [s("send_template"), s("offer_listing")],
  },
  {
    key: "listing_expiring",
    name: "Listing expiring in 7 days: ask the owner",
    description: "A week before a live listing expires, ask the owner on WhatsApp if it's still available.",
    trigger: { type: "listing_expiring", config: { days: "7" } },
    steps: () => [s("send_template")],
  },
  {
    key: "listing_rejected",
    name: "Listing rejected: help the owner fix it",
    description: "When a listing is rejected, email the team and send the owner a template explaining what to change.",
    trigger: { type: "listing_event", config: { events: ["rejected"] } },
    steps: () => [s("send_template"), s("email_staff", { who: "owner", subject: "{property_ref} was rejected", text: "Help the owner fix {property} ({property_ref})." })],
  },
  {
    key: "deal_closed",
    name: "Deal closed: thank you and review",
    description: "When a deal closes, mark the lead, wait 3 days and send a thank-you template asking for a review.",
    trigger: { type: "deal_event", config: { events: ["closed"] } },
    steps: () => [s("note", { text: "Deal closed ({deal_value})." }), s("wait", { amount: "3", unit: "days" }), s("send_template")],
  },
  {
    key: "reminder_overdue",
    name: "Overdue reminders: escalate to a manager",
    description: "A reminder still not done 4 hours after it was due is emailed to a manager.",
    trigger: { type: "reminder_overdue", config: { hours: "4" } },
    steps: () => [s("email_staff", { who: "", subject: "Overdue: {name}", text: "A reminder on {name} ({phone}) is 4 hours overdue. Owner: {agent_name}." })],
  },
  {
    key: "weekly_cold",
    name: "Every Monday: re-engage cold leads",
    description: "Each Monday at 11 AM, cold open leads get a WhatsApp template with new options.",
    trigger: { type: "schedule", config: { days: ["1"], time: "11:00", fOpen: "1", fTemp: "cold" } },
    steps: () => [s("send_template"), s("wait_reply", { amount: "2", unit: "days" }), s("condition", { field: "replied", op: "yes" }, { yes: [s("set_temperature", { temperature: "warm" }), s("reminder", { inHours: "0", who: "owner", message: "{first_name} replied to the Monday message." })] })],
  },
  {
    key: "failed_call",
    name: "WhatsApp failed: call instead",
    description: "When a WhatsApp message can't be delivered, remind the owner to call.",
    trigger: { type: "wa_failed", config: {} },
    steps: () => [s("reminder", { inHours: "0", who: "owner", message: "WhatsApp to {first_name} didn't go through: call {phone}." })],
  },
  {
    key: "opted_out",
    name: "Opted out: tag and tell the owner",
    description: "When someone replies STOP, mark them cold, add a note and remind the owner to call instead of messaging.",
    trigger: { type: "wa_opted_out", config: {} },
    steps: () => [s("set_temperature", { temperature: "cold" }), s("note", { text: "Opted out of WhatsApp messages." })],
  },
  {
    key: "broadcast_reply",
    name: "Broadcast reply: hand to the owner",
    description: "When someone replies to a broadcast, open their chat, mark them warm and remind the owner.",
    trigger: { type: "broadcast_replied", config: {} },
    steps: () => [s("chat_status", { status: "open" }), s("set_temperature", { temperature: "warm" }), s("reminder", { inHours: "0", who: "owner", message: "{first_name} replied to a broadcast: follow up." })],
  },
  {
    key: "visit_booked",
    name: "Site visit booked: confirm and remind",
    description: "When a visit is booked, set the lead hot, remind the owner to confirm, and follow up the day after.",
    trigger: { type: "visit_booked", config: {} },
    steps: () => [
      s("set_temperature", { temperature: "hot" }),
      s("reminder", { inHours: "0", who: "owner", message: "Confirm {first_name}'s site visit: time, address and who meets them." }),
      s("set_follow_up", { amount: "1", unit: "days" }),
    ],
  },
  {
    key: "visit_done",
    name: "After a site visit: feedback and more options",
    description: "Two hours after a visit is marked done, prepare fresh matches and remind the owner to ask how it went.",
    trigger: { type: "visit_updated", config: { statuses: ["done"] } },
    steps: () => [
      s("wait", { amount: "2", unit: "hours" }),
      s("prepare_matches"),
      s("reminder", { inHours: "0", who: "owner", message: "Ask {first_name} how the visit went; new matches are ready to approve." }),
    ],
  },
  {
    key: "no_show",
    name: "Missed site visit: rebook",
    description: "When a visit is a no-show or cancelled, remind the owner to rebook and mark the lead warm.",
    trigger: { type: "visit_updated", config: { statuses: ["no_show", "cancelled"] } },
    steps: () => [s("set_temperature", { temperature: "warm" }), s("reminder", { inHours: "1", who: "owner", message: "{first_name} missed the visit: call to rebook." })],
  },
  {
    key: "quiet",
    name: "Quiet leads: nudge after 7 days",
    description: "An open lead nobody has contacted for 7 days gets a WhatsApp template and the owner gets a reminder; still quiet 3 days later, it's marked cold.",
    trigger: { type: "lead_quiet", config: { days: "7" } },
    steps: () => [
      s("send_template"),
      s("reminder", { inHours: "0", who: "owner", message: "{first_name} has been quiet for a week: we sent a nudge, give them a call." }),
      s("wait_reply", { amount: "3", unit: "days" }),
      s("condition", { field: "replied", op: "no" }, { yes: [s("set_temperature", { temperature: "cold" })] }),
    ],
  },
  {
    key: "follow_up",
    name: "Follow-up due: alert the owner",
    description: "When a lead's follow-up time arrives, email the owner and add a reminder.",
    trigger: { type: "follow_up_due", config: {} },
    steps: () => [s("email_staff", { who: "owner", subject: "Follow up with {name} now", text: "{name} ({phone}) is due for a follow-up. Stage: {stage}." }), s("reminder", { inHours: "0", who: "owner", message: "Follow-up due: {first_name}" })],
  },
  {
    key: "hot_tag",
    name: "Hot tag: alert and send to Google Sheets",
    description: "When a lead is tagged, email the owner and send the lead's details to another app through a webhook (Zapier, Make, Google Sheets…).",
    trigger: { type: "tag_added", config: {} },
    steps: () => [s("set_temperature", { temperature: "hot" }), s("email_staff", { who: "owner" }), s("webhook")],
  },
  {
    key: "assigned",
    name: "New owner: introduce the agent",
    description: "When a lead is assigned, wait for business hours and send a template introducing the agent ({agent_name}, {agent_phone}).",
    trigger: { type: "lead_assigned", config: {} },
    steps: () => [s("wait_hours"), s("send_template")],
  },
  {
    key: "ab_test",
    name: "A/B test two templates",
    description: "Half of new leads get one template, half another; check later in the history which got more replies.",
    trigger: { type: "lead_created", config: {} },
    steps: () => [s("condition", { field: "random", op: "50" }, { yes: [s("send_template")], no: [s("send_template")] })],
  },
  {
    key: "follow_up",
    name: "Follow up new leads who don't reply",
    description: "Wait a day after a new lead arrives; if they haven't replied, remind the owner to call, then move the lead on after 3 more days of silence.",
    trigger: { type: "lead_created", config: {} },
    steps: () => [
      s("wait_reply", { amount: "1", unit: "days" }),
      s("condition", { field: "replied", op: "yes" }, {
        yes: [s("note", { text: "Replied on WhatsApp within a day." })],
        no: [
          s("reminder", { inHours: "0", who: "owner", message: "{first_name} hasn't replied in a day: give them a call." }),
          s("wait_reply", { amount: "3", unit: "days" }),
          s("condition", { field: "replied", op: "no" }, { yes: [s("add_tag", {})] }),
        ],
      }),
    ],
  },
  {
    key: "site_visit",
    name: "Site visit stage: remind and follow up",
    description: "When a lead moves to Site visit, remind the owner to confirm, then check in the next day.",
    trigger: { type: "stage_changed", config: { to: "site_visit" } },
    steps: () => [
      s("reminder", { inHours: "1", who: "owner", message: "Confirm {first_name}'s site visit (time and location)." }),
      s("wait", { amount: "1", unit: "days" }),
      s("reminder", { inHours: "0", who: "owner", message: "Ask {first_name} how the site visit went." }),
    ],
  },
  {
    key: "keyword",
    name: "\"Price list\" keyword: tag and hand over",
    description: "A customer who asks for the price list gets tagged, the chat is opened for the team, and the owner is reminded.",
    trigger: { type: "whatsapp_received", config: { match: "contains", keyword: "price" } },
    steps: () => [
      s("chat_status", { status: "open" }),
      s("reminder", { inHours: "0", who: "owner", message: "{first_name} asked about price on WhatsApp." }),
    ],
  },
  {
    key: "lost",
    name: "Re-engage lost leads after 30 days",
    description: "30 days after a lead is marked Lost, send them a template with new listings and reopen if they reply.",
    trigger: { type: "stage_changed", config: { to: "lost" } },
    steps: () => [
      s("wait", { amount: "30", unit: "days" }),
      s("send_template", {}),
      s("wait_reply", { amount: "3", unit: "days" }),
      s("condition", { field: "replied", op: "yes" }, { yes: [s("change_stage", { stage: "new" }), s("assign", { to: "auto" })] }),
    ],
  },
  {
    key: "after_hours",
    name: "After-hours leads: reply now, call in the morning",
    description: "A new lead outside business hours gets a template straight away and a morning reminder for the owner.",
    trigger: { type: "lead_created", config: {} },
    steps: () => [
      s("condition", { field: "hours", op: "no" }, {
        yes: [s("send_template", {}), s("reminder", { inHours: "12", who: "owner", message: "Call {first_name} first thing (came in after hours)." })],
      }),
    ],
  },
];
