// Automations (Make.com / Zapier style journeys): the part both the builder (client) and the
// engine (src/lib/automations.ts, server) use. No database here.
//
// A journey is one trigger and a tree of steps. "If / else" steps hold two branches (yes /
// no); every other step runs in order. A run remembers the id of the next step to run, so
// the tree can be walked again after a wait (findStep / nextAfter).

export type TriggerType = "lead_created" | "stage_changed" | "whatsapp_received" | "tag_added";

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
  | "stop";

/** Step settings. Every value is a string or a string list, so forms stay simple. */
export type StepConfig = Record<string, string | string[] | undefined>;

export type Step = { id: string; type: StepType; config: StepConfig; yes?: Step[]; no?: Step[] };
export type Trigger = { type: TriggerType; config: StepConfig };

export type ConditionField = "replied" | "stage" | "source" | "tag" | "owner" | "desk" | "hours" | "window";

export const TRIGGERS: { type: TriggerType; label: string; hint: string; icon: string }[] = [
  { type: "lead_created", label: "New lead arrives", hint: "Any new lead: website, WhatsApp, Facebook, portals, added by the team", icon: "✨" },
  { type: "stage_changed", label: "Lead moves stage", hint: "A lead is moved to a stage (by anyone, or by another automation)", icon: "🔀" },
  { type: "whatsapp_received", label: "WhatsApp message received", hint: "A customer writes to your WhatsApp number (optionally containing a word)", icon: "💬" },
  { type: "tag_added", label: "Tag added to a lead", hint: "Someone tags a lead, e.g. Hot or NRI", icon: "🏷️" },
];

export type StepGroup = "WhatsApp" | "Timing" | "Logic" | "Lead";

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
];

export const STEP_GROUPS: StepGroup[] = ["WhatsApp", "Timing", "Logic", "Lead"];

export const CONDITIONS: { field: ConditionField; label: string; ops: { value: string; label: string }[]; needsValue: boolean }[] = [
  { field: "replied", label: "Customer replied on WhatsApp (since this journey started)", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  { field: "stage", label: "Lead's stage", ops: [{ value: "is", label: "is" }, { value: "not", label: "is not" }], needsValue: true },
  { field: "source", label: "Lead's source", ops: [{ value: "is", label: "is" }, { value: "not", label: "is not" }], needsValue: true },
  { field: "tag", label: "Lead's tags", ops: [{ value: "has", label: "include" }, { value: "lacks", label: "don't include" }], needsValue: true },
  { field: "owner", label: "Lead has an owner", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  { field: "desk", label: "Lead's desk", ops: [{ value: "is", label: "is" }, { value: "not", label: "is not" }], needsValue: true },
  { field: "hours", label: "Inside business hours (Live chat settings)", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
  { field: "window", label: "24-hour WhatsApp window is open", ops: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], needsValue: false },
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
  { token: "{property}", label: "Enquired property" },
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
  };
  return { id: newStepId(), type, config: { ...(defaults[type] ?? {}) }, ...(type === "condition" ? { yes: [], no: [] } : {}) };
}

// ---------------------------------------------------------------------------
// Checks before saving (the server checks again)
// ---------------------------------------------------------------------------

export function stepProblem(s: Step): string | null {
  const c = s.config;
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
    default:
      return null;
  }
}

export function triggerProblem(t: Trigger): string | null {
  if (t.type === "stage_changed" && !str(t.config.to)) return "Pick the stage that starts this journey.";
  if (t.type === "tag_added" && !str(t.config.tag)) return "Pick the tag that starts this journey.";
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
