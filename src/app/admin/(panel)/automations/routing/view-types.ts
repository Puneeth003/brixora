// Automations → Lead routing: the shapes the page (server) hands to its client components.
// Plain module: no server imports.

import type { Desk } from "@/lib/desks";
import type { ClaimFallback, ConditionField, Distribution, ReassignTo, RuleCondition } from "@/lib/routing-types";
import type { AssignmentStrategy } from "@/lib/types";

export type Option = { value: string; label: string; hint?: string; group?: string };

export type TargetView = {
  type: "user" | "team" | "everyone";
  userId: string | null;
  teamId: number | null;
  label: string;
  /** "team" targets: a department or a team. */
  unitKind: "department" | "team" | null;
  weight: number;
  teamMode: "round_robin" | "manager";
  /** Why this target is skipped right now, if it is. */
  note: string | null;
};

export type RuleView = {
  id: number;
  name: string;
  desk: Desk | null;
  isActive: boolean;
  conditions: RuleCondition[];
  strategy: AssignmentStrategy;
  distribution: Distribution;
  claimMinutes: number;
  claimFallback: ClaimFallback;
  claimFallbackUserId: string | null;
  onlyOnDuty: boolean;
  respectCaps: boolean;
  reassignMinutes: number | null;
  reassignTo: ReassignTo;
  reassignUserId: string | null;
  reassignMax: number;
  targets: TargetView[];
};

export type StaffPick = { id: string; label: string; desk: Desk | null };
export type UnitPick = { id: number; label: string; kind: "department" | "team"; parentLabel: string | null; desk: Desk | null; isActive: boolean; size: number };
export type CustomFieldPick = { key: string; label: string; options: string[] };

/** Everything the rule editor offers in its condition pickers. */
export type ConditionChoices = {
  options: Partial<Record<ConditionField, Option[]>>;
  customFields: CustomFieldPick[];
};

export type AvailabilityView = {
  userId: string;
  name: string;
  desk: Desk | null;
  role: "admin" | "agent";
  /** Saved settings; null = never set (always available, no caps). */
  saved: {
    acceptsLeads: boolean;
    workDays: string[];
    workStart: string | null;
    workEnd: string | null;
    awayFrom: string | null;
    awayUntil: string | null;
    awayNote: string | null;
    dailyCap: number | null;
    openCap: number | null;
  } | null;
  /** Right now. */
  status: "available" | "off_duty" | "away" | "paused" | "capped";
  today: number;
  open: number;
};

export type FormProfileView = {
  id: number;
  formId: string;
  formName: string | null;
  integration: string;
  category: string;
  listingType: string;
  clientType: string;
  leads: number;
  lastSeen: string | null;
};

export type LeadPick = { value: string; label: string; hint?: string };
