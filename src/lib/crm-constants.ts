// CRM labels and colours, shared by server and client components.
import type { AgentType, ClientActivityType, ClientSource, ClientStatus, ClientType } from "./types";

/**
 * The six default stages (each desk's seed in migration 014). Stages are per desk and
 * editable now: read them with stagesFor(desk) / stagesForView() from lead-stages.ts, not
 * from this list. Kept for the partner portal's plain-words mapping and as a fallback.
 */
export const CLIENT_STATUSES: { value: ClientStatus; label: string; color: string }[] = [
  { value: "new", label: "New", color: "bg-sky-100 text-sky-800" },
  { value: "contacted", label: "Contacted", color: "bg-indigo-100 text-indigo-800" },
  { value: "site_visit", label: "Site visit", color: "bg-violet-100 text-violet-800" },
  { value: "negotiation", label: "Negotiation", color: "bg-amber-100 text-amber-800" },
  { value: "won", label: "Won", color: "bg-emerald-100 text-emerald-800" },
  { value: "lost", label: "Lost", color: "bg-zinc-200 text-zinc-700" },
];

/**
 * SQL LIKE pattern for a "won" status entry on a client's timeline. Those entries read
 * "<from> → <to>" using the labels above, so the pattern is built from the same label
 * and a renamed status keeps being counted.
 */
export const WON_BODY_LIKE = `%→ ${CLIENT_STATUSES.find((s) => s.value === "won")?.label ?? "Won"}`;

export const CLIENT_TYPES: { value: ClientType; label: string }[] = [
  { value: "buyer", label: "Buyer" },
  { value: "tenant", label: "Tenant" },
  { value: "seller", label: "Seller" },
  { value: "landlord", label: "Landlord" },
  { value: "investor", label: "Investor" },
];

/**
 * The original eight sources. Sources are a table now (lead_sources): read them with
 * allSources() / sourceOptions() from lead-sources.ts. Kept as the client form's fallback.
 */
export const CLIENT_SOURCES: { value: ClientSource; label: string }[] = [
  { value: "website", label: "Website enquiry" },
  { value: "walk_in", label: "Walk-in" },
  { value: "phone", label: "Phone call" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "referral", label: "Referral" },
  { value: "broker", label: "Broker" },
  { value: "social", label: "Social media" },
  { value: "other", label: "Other" },
];

export const ACTIVITY_TYPES: { value: ClientActivityType; label: string; loggable: boolean }[] = [
  { value: "note", label: "Note", loggable: true },
  { value: "call", label: "Call", loggable: true },
  { value: "whatsapp", label: "WhatsApp", loggable: true },
  { value: "email", label: "Email", loggable: true },
  { value: "meeting", label: "Meeting", loggable: true },
  { value: "site_visit", label: "Site visit", loggable: true },
  { value: "status", label: "Status change", loggable: false },
  { value: "assigned", label: "Assignment", loggable: false },
  { value: "enquiry", label: "Website enquiry", loggable: false },
  { value: "shortlist", label: "Shortlist", loggable: false },
  { value: "deal", label: "Deal", loggable: false },
  // CRM pipelines (migration 014)
  { value: "reminder", label: "Reminder", loggable: false },
  { value: "file", label: "File", loggable: false },
  { value: "tag", label: "Tags", loggable: false },
  { value: "temperature", label: "Temperature", loggable: false },
  { value: "field", label: "Details", loggable: false },
  { value: "trash", label: "Moved to Trash", loggable: false },
  { value: "restore", label: "Restored", loggable: false },
  { value: "import", label: "Imported", loggable: false },
  { value: "integration", label: "Lead integration", loggable: false },
];

export const AGENT_TYPES: { value: AgentType; label: string }[] = [
  { value: "agent", label: "In-house agent" },
  { value: "broker", label: "Partner broker" },
  { value: "auditor", label: "Field auditor (site visits)" },
];

export const label = <T extends string>(list: { value: T; label: string }[], v: T | null | undefined) =>
  list.find((x) => x.value === v)?.label ?? (v ? String(v) : "—");
