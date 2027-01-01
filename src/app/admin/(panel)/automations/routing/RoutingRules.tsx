"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { binOptions, useConfirm } from "@/components/ConfirmDialog";
import { deleteRule, moveRule, setRuleActive } from "@/app/admin/team-actions";
import { saveRoutingRule } from "@/app/admin/routing-actions";
import { DESKS } from "@/lib/desks";
import {
  CLAIM_FALLBACKS,
  CONDITION_FIELDS,
  DISTRIBUTIONS,
  FIELD_KIND,
  MAX_CONDITIONS,
  REASSIGN_TO,
  type ClaimFallback,
  type ConditionField,
  type ConditionOp,
  type Distribution,
  type ReassignTo,
  type RuleCondition,
} from "@/lib/routing-types";
import type { ActionState, AssignmentStrategy } from "@/lib/types";
import type { ConditionChoices, Option, RuleView, StaffPick, TargetView, UnitPick } from "./view-types";

// Automations → Lead routing → Rules: the rule list and the rule editor (conditions, who gets
// the lead, how it is handed out, availability checks and the not-contacted timer).

const STRATEGIES: { value: AssignmentStrategy; label: string; hint: string }[] = [
  { value: "round_robin", label: "Take turns", hint: "Each person or team in turn" },
  { value: "weighted", label: "Take turns by share", hint: "In turn, more often for a bigger share" },
  { value: "first", label: "First available", hint: "The first in the list who can take it; the rest are backups" },
  { value: "random", label: "Random", hint: "Anyone in the list at random" },
];
const STRATEGY_LABEL = Object.fromEntries(STRATEGIES.map((s) => [s.value, s.label])) as Record<AssignmentStrategy, string>;
const DISTRIBUTION_LABEL = Object.fromEntries(DISTRIBUTIONS.map((d) => [d.value, d.label])) as Record<Distribution, string>;
const FIELD_LABEL = Object.fromEntries(CONDITION_FIELDS.map((f) => [f.value, f.label])) as Record<ConditionField, string>;
const DESK_OPTIONS = [{ value: "", label: "Any desk" }, ...DESKS.map((d) => ({ value: d.value, label: d.label }))];
const TEAM_MODES = [
  { value: "round_robin", label: "Members take turns" },
  { value: "manager", label: "To the manager" },
];

/** Half-hour slots for the time-of-day condition (India time). */
const TIME_SLOTS: Option[] = Array.from({ length: 48 }, (_, i) => {
  const v = `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
  return { value: v, label: clock(v) };
});

function clock(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 || 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${suffix}`;
}

export function minutesLabel(m: number) {
  if (m < 60) return `${m} min`;
  if (m % 1440 === 0) return `${m / 1440} ${m === 1440 ? "day" : "days"}`;
  if (m % 60 === 0) return `${m / 60} ${m === 60 ? "hour" : "hours"}`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

function opLabel(field: ConditionField, op: ConditionOp) {
  const kind = FIELD_KIND[field];
  if (kind === "text") return op === "not_contains" ? "doesn't contain" : "contains";
  if (op === "contains") return "contains";
  return op === "not_in" ? "is not" : "is";
}

/** One line per condition, e.g. "Buy / sell or rent is Rent". */
function describe(c: RuleCondition, choices: ConditionChoices) {
  const label = c.field === "custom" ? (choices.customFields.find((f) => f.key === c.key)?.label ?? c.key ?? "Custom field") : FIELD_LABEL[c.field];
  const kind = FIELD_KIND[c.field];
  if (kind === "range") {
    if (c.min != null && c.max != null) return `${label} between ${rupees(c.min)} and ${rupees(c.max)}`;
    return c.min != null ? `${label} at least ${rupees(c.min)}` : `${label} up to ${rupees(c.max ?? 0)}`;
  }
  if (kind === "time") return `${label} ${clock(c.values[0])} – ${clock(c.values[1])}`;
  const opts = choices.options[c.field] ?? [];
  const names = c.values.map((v) => opts.find((o) => o.value === v)?.label ?? (kind === "text" || kind === "custom" ? `“${v}”` : v));
  const joined = names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(kind === "text" ? " or " : ", ");
  return `${label} ${opLabel(c.field, c.op)} ${joined}`;
}

export function Switch({ on, label, onChange, disabled = false }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${on ? "bg-[var(--brand)]" : "bg-zinc-300"}`}
    >
      <span className={`absolute top-1 left-1 size-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`} />
    </button>
  );
}

export function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role="status" className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
      {state.ok ? state.message : state.error}
    </p>
  );
}

type Props = { rules: RuleView[]; staff: StaffPick[]; units: UnitPick[]; choices: ConditionChoices };

export function RoutingRules({ rules, staff, units, choices }: Props) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const editorProps = { staff, units, choices };
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-[var(--s-text)]">Routing rules</h2>
          <p className="text-sm text-[var(--s-muted)]">Checked from the top for every new lead. The first rule whose conditions all fit, and that has someone available, decides.</p>
        </div>
        {!adding && (
          <button type="button" className="btn-primary" onClick={() => setAdding(true)}>
            Add rule
          </button>
        )}
      </div>

      {adding && (
        <div className="card p-5 sm:p-6">
          <h3 className="mb-4 font-extrabold text-[var(--s-text)]">New rule</h3>
          <RuleEditor {...editorProps} onDone={() => setAdding(false)} />
        </div>
      )}

      {rules.length ? (
        <ol className="space-y-3">
          {rules.map((r, i) =>
            editing === r.id ? (
              <li key={r.id} className="card p-5 sm:p-6">
                <h3 className="mb-4 font-extrabold text-[var(--s-text)]">Edit rule</h3>
                <RuleEditor {...editorProps} rule={r} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <RuleRow key={r.id} rule={r} index={i} last={i === rules.length - 1} choices={choices} onEdit={() => setEditing(r.id)} />
            ),
          )}
        </ol>
      ) : (
        !adding && (
          <div className="card p-6 text-sm text-[var(--s-muted)]">
            No rules yet, so every new lead goes round-robin to the agents on its desk. Add a rule to send, say, Facebook rental leads to the Rentals department, or
            commercial enquiries to your senior agents.
          </div>
        )
      )}
    </section>
  );
}

function targetName(t: Pick<TargetView, "type" | "label" | "unitKind">) {
  if (t.type === "everyone") return "Everyone on the desk";
  if (t.type === "team") return `${t.unitKind === "department" ? "Department" : "Team"} ${t.label}`;
  return t.label;
}

function RuleRow({ rule, index, last, choices, onEdit }: { rule: RuleView; index: number; last: boolean; choices: ConditionChoices; onEdit: () => void }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionState>(null);

  function run(fn: () => Promise<ActionState>) {
    start(async () => {
      const res = await fn();
      if (res && (!res.ok || res.message)) setResult(res);
      router.refresh();
    });
  }

  async function onDelete() {
    const ok = await confirm(binOptions(rule.name, "Leads it would have routed fall through to the next rule."));
    if (ok) run(() => deleteRule(rule.id));
  }

  const deskName = DESKS.find((d) => d.value === rule.desk)?.label ?? "Any desk";
  const usable = rule.targets.filter((t) => !t.note).length;

  return (
    <li className={`card p-4 sm:p-5 ${rule.isActive ? "" : "opacity-70"} ${pending ? "pointer-events-none opacity-60" : ""}`}>
      <div className="flex gap-3">
        <div className="flex flex-col items-center gap-1">
          <button type="button" className="btn-ghost size-7 p-0 text-sm" disabled={index === 0} onClick={() => run(() => moveRule(rule.id, "up"))} aria-label={`Move ${rule.name} up`}>
            ↑
          </button>
          <span className="text-xs font-extrabold text-[var(--s-muted)] tabular-nums">{index + 1}</span>
          <button type="button" className="btn-ghost size-7 p-0 text-sm" disabled={last} onClick={() => run(() => moveRule(rule.id, "down"))} aria-label={`Move ${rule.name} down`}>
            ↓
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-extrabold text-[var(--s-text)]">{rule.name}</h3>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">{deskName}</span>
                <span className="badge bg-[var(--s-brand-soft)] text-[var(--brand)]">{DISTRIBUTION_LABEL[rule.distribution]}</span>
                {rule.distribution === "claim" ? (
                  <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">Open {minutesLabel(rule.claimMinutes)}</span>
                ) : (
                  <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">{STRATEGY_LABEL[rule.strategy]}</span>
                )}
                {rule.reassignMinutes && (
                  <span className="badge bg-sky-100 text-sky-800">Moves on after {minutesLabel(rule.reassignMinutes)} if not contacted</span>
                )}
                {!rule.onlyOnDuty && <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">Ignores working hours</span>}
                {!rule.respectCaps && <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">Ignores caps</span>}
                {!rule.isActive && <span className="badge bg-amber-100 text-amber-800">Off</span>}
                {rule.isActive && !usable && <span className="badge bg-red-100 text-red-800">Nobody available: skipped</span>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch on={rule.isActive} label={`Rule ${rule.name} on`} onChange={(on) => run(() => setRuleActive(rule.id, on))} />
              <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={onEdit}>
                Edit
              </button>
              <button type="button" className="btn-danger px-3 py-1.5 text-sm" onClick={onDelete}>
                Move to bin
              </button>
            </div>
          </div>

          <p className="mt-3 text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">When</p>
          {rule.conditions.length ? (
            <ul className="mt-1 space-y-0.5 text-sm text-[var(--s-text-2)]">
              {rule.conditions.map((c, i) => (
                <li key={i}>
                  {i > 0 && <span className="mr-1 text-xs font-bold text-[var(--s-muted)]">and</span>}
                  {describe(c, choices)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-[var(--s-text-2)]">Every lead{rule.desk ? ` on the ${deskName}` : ""}</p>
          )}

          <p className="mt-3 text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">Gives leads to</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {rule.targets.map((t, i) => (
              <li
                key={`${t.type}-${t.userId ?? t.teamId}-${i}`}
                className={`rounded-xl border px-2.5 py-1 text-sm ${t.note ? "border-dashed border-[var(--s-border-strong)] text-[var(--s-muted)]" : "border-[var(--s-border)] text-[var(--s-text)]"}`}
              >
                <span className="font-semibold">{targetName(t)}</span>
                {t.type === "team" && rule.distribution !== "claim" && <span className="text-[var(--s-muted)]"> · {t.teamMode === "manager" ? "manager" : "in turn"}</span>}
                {rule.strategy === "weighted" && rule.distribution !== "claim" && <span className="text-[var(--s-muted)]"> · share {t.weight}</span>}
                {t.note && <span className="text-[var(--s-late)]"> · {t.note}</span>}
              </li>
            ))}
          </ul>
          {result && (
            <div className="mt-2">
              <Status state={result} />
            </div>
          )}
        </div>
      </div>
      {dialog}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

type DraftTarget = Omit<TargetView, "note"> & { uid: string };
type DraftCondition = RuleCondition & { uid: string };

let uidCounter = 0;
const uid = () => `c${++uidCounter}`;

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-[var(--s-border)] pt-5 sm:col-span-2">
      <legend className="sr-only">{title}</legend>
      <div>
        <p className="font-extrabold text-[var(--s-text)]">{title}</p>
        {hint && <p className="text-sm text-[var(--s-muted)]">{hint}</p>}
      </div>
      {children}
    </fieldset>
  );
}

function ToggleRow({ title, hint, on, onChange }: { title: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--s-seg)]/60 px-4 py-3">
      <div>
        <p className="text-sm font-bold text-[var(--s-text)]">{title}</p>
        <p className="text-xs text-[var(--s-muted)]">{hint}</p>
      </div>
      <Switch on={on} label={title} onChange={onChange} />
    </div>
  );
}

const digits = (v: string, max: number) => {
  const d = v.replace(/\D/g, "").slice(0, 7);
  return d ? String(Math.min(max, Number(d))) : "";
};

function RuleEditor({ rule, staff, units, choices, onDone }: { rule?: RuleView; staff: StaffPick[]; units: UnitPick[]; choices: ConditionChoices; onDone: () => void }) {
  const id = useId();
  const [state, action, pending] = useActionState(saveRoutingRule, null);
  const [desk, setDesk] = useState<string>(rule?.desk ?? "");
  const [conditions, setConditions] = useState<DraftCondition[]>(() => (rule?.conditions ?? []).map((c) => ({ ...c, uid: uid() })));
  const [distribution, setDistribution] = useState<Distribution>(rule?.distribution ?? "single");
  const [strategy, setStrategy] = useState<AssignmentStrategy>(rule?.strategy ?? "round_robin");
  const [claimMinutes, setClaimMinutes] = useState(String(rule?.claimMinutes ?? 10));
  const [claimFallback, setClaimFallback] = useState<ClaimFallback>(rule?.claimFallback ?? "in_turn");
  const [claimUser, setClaimUser] = useState(rule?.claimFallbackUserId ?? "");
  const [onDuty, setOnDuty] = useState(rule?.onlyOnDuty ?? true);
  const [caps, setCaps] = useState(rule?.respectCaps ?? true);
  const [reassignOn, setReassignOn] = useState(Boolean(rule?.reassignMinutes));
  const [reassignMinutes, setReassignMinutes] = useState(String(rule?.reassignMinutes ?? 30));
  const [reassignTo, setReassignTo] = useState<ReassignTo>(rule?.reassignTo ?? "next");
  const [reassignUser, setReassignUser] = useState(rule?.reassignUserId ?? "");
  const [reassignMax, setReassignMax] = useState(String(rule?.reassignMax ?? 2));
  const [active, setActive] = useState(rule?.isActive ?? true);
  const [targets, setTargets] = useState<DraftTarget[]>(() => (rule?.targets ?? []).map((t) => ({ ...t, uid: uid() })));

  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);

  const staffOptions = staff.map((s) => ({ value: s.id, label: s.label, hint: DESKS.find((d) => d.value === s.desk)?.label }));
  const usedUsers = new Set(targets.filter((t) => t.type === "user").map((t) => t.userId));
  const usedUnits = new Set(targets.filter((t) => t.type === "team").map((t) => t.teamId));
  const freeStaff = staffOptions.filter((s) => !usedUsers.has(s.value));
  const freeUnits = units.filter((u) => !usedUnits.has(u.id));
  const hasEveryone = targets.some((t) => t.type === "everyone");
  const totalWeight = targets.reduce((n, t) => n + t.weight, 0);
  const showStrategy = distribution !== "claim" || claimFallback === "in_turn";

  function addUser(userId: string) {
    const s = staff.find((x) => x.id === userId);
    if (s) setTargets((ts) => [...ts, { uid: uid(), type: "user", userId: s.id, teamId: null, label: s.label, unitKind: null, weight: 1, teamMode: "round_robin" }]);
  }
  function addUnit(teamId: string) {
    const u = units.find((x) => String(x.id) === teamId);
    if (u) setTargets((ts) => [...ts, { uid: uid(), type: "team", userId: null, teamId: u.id, label: u.label, unitKind: u.kind, weight: 1, teamMode: "round_robin" }]);
  }
  const addEveryone = () =>
    setTargets((ts) => [...ts, { uid: uid(), type: "everyone", userId: null, teamId: null, label: "Everyone", unitKind: null, weight: 1, teamMode: "round_robin" }]);
  const patchTarget = (key: string, p: Partial<DraftTarget>) => setTargets((ts) => ts.map((t) => (t.uid === key ? { ...t, ...p } : t)));
  const removeTarget = (key: string) => setTargets((ts) => ts.filter((t) => t.uid !== key));
  const moveTarget = (i: number, d: -1 | 1) =>
    setTargets((ts) => {
      const j = i + d;
      if (j < 0 || j >= ts.length) return ts;
      const next = [...ts];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const targetsJson = JSON.stringify(targets.map((t) => ({ type: t.type, userId: t.userId, teamId: t.teamId, weight: t.weight, teamMode: t.teamMode })));
  const conditionsJson = JSON.stringify(conditions.map(({ uid: _u, ...c }) => c));

  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      {rule && <input type="hidden" name="id" value={rule.id} />}
      <input type="hidden" name="desk" value={desk} />
      <input type="hidden" name="conditions" value={conditionsJson} />
      <input type="hidden" name="targets" value={targetsJson} />
      <input type="hidden" name="distribution" value={distribution} />
      <input type="hidden" name="strategy" value={strategy} />
      <input type="hidden" name="claim_minutes" value={claimMinutes} />
      <input type="hidden" name="claim_fallback" value={claimFallback} />
      <input type="hidden" name="claim_fallback_user_id" value={claimUser} />
      <input type="hidden" name="only_on_duty" value={onDuty ? "1" : "0"} />
      <input type="hidden" name="respect_caps" value={caps ? "1" : "0"} />
      <input type="hidden" name="reassign_on" value={reassignOn ? "1" : "0"} />
      <input type="hidden" name="reassign_minutes" value={reassignMinutes} />
      <input type="hidden" name="reassign_to" value={reassignTo} />
      <input type="hidden" name="reassign_user_id" value={reassignUser} />
      <input type="hidden" name="reassign_max" value={reassignMax} />
      <input type="hidden" name="is_active" value={active ? "1" : "0"} />

      <div>
        <label htmlFor={`${id}-name`} className="label">
          Rule name
        </label>
        <input id={`${id}-name`} name="name" defaultValue={rule?.name} required minLength={2} maxLength={120} className="input" placeholder="e.g. Facebook rentals to the Rentals department" />
      </div>
      <div>
        <label htmlFor={`${id}-desk`} className="label">
          Desk
        </label>
        <Dropdown id={`${id}-desk`} label="Desk" variant="field" options={DESK_OPTIONS} value={desk} onChange={setDesk} />
      </div>

      <Section title="When" hint="All of these must fit the lead. Leave empty for every lead on the desk.">
        <ConditionsEditor conditions={conditions} setConditions={setConditions} choices={choices} />
      </Section>

      <Section title="Give the lead to" hint="People, teams, whole departments, or everyone on the lead's desk.">
        {targets.length ? (
          <ul className="divide-y divide-[var(--s-border)] rounded-2xl border border-[var(--s-border)]">
            {targets.map((t, i) => (
              <li key={t.uid} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <div className="flex flex-col">
                  <button type="button" className="btn-ghost h-5 w-6 p-0 text-xs" disabled={i === 0} onClick={() => moveTarget(i, -1)} aria-label={`Move ${t.label} up`}>
                    ↑
                  </button>
                  <button type="button" className="btn-ghost h-5 w-6 p-0 text-xs" disabled={i === targets.length - 1} onClick={() => moveTarget(i, 1)} aria-label={`Move ${t.label} down`}>
                    ↓
                  </button>
                </div>
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-[var(--s-text)]">
                  {t.type !== "user" && (
                    <span className="badge mr-1.5 bg-[var(--s-seg)] text-[var(--s-text-2)]">{t.type === "everyone" ? "All" : t.unitKind === "department" ? "Department" : "Team"}</span>
                  )}
                  {t.type === "everyone" ? "Everyone on the lead's desk" : t.label}
                </span>
                {t.type === "team" && distribution !== "claim" && (
                  <Dropdown
                    label={`How ${t.label} takes leads`}
                    variant="field"
                    value={t.teamMode}
                    onChange={(v) => patchTarget(t.uid, { teamMode: v === "manager" ? "manager" : "round_robin" })}
                    options={TEAM_MODES}
                    className="w-44"
                    buttonClassName="py-1.5 text-sm"
                  />
                )}
                {strategy === "weighted" && distribution !== "claim" && (
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--s-muted)]">
                    Share
                    <input
                      type="text"
                      inputMode="numeric"
                      value={String(t.weight)}
                      onChange={(e) => patchTarget(t.uid, { weight: Math.min(100, Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1)) })}
                      className="input w-16 py-1.5 text-sm"
                      aria-label={`Share for ${t.label}`}
                    />
                    <span className="w-10 tabular-nums">{totalWeight ? Math.round((t.weight / totalWeight) * 100) : 0}%</span>
                  </label>
                )}
                <button type="button" className="btn-ghost px-2.5 py-1 text-sm text-[var(--s-late)]" onClick={() => removeTarget(t.uid)} aria-label={`Remove ${t.label}`}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-dashed border-[var(--s-border-strong)] px-4 py-4 text-center text-sm text-[var(--s-muted)]">
            Add the people, teams or departments who should get these leads.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {freeStaff.length > 0 && (
            <Dropdown
              key={`u${targets.length}`}
              label="Add a person"
              variant="field"
              placeholder="+ Add a person"
              searchable={freeStaff.length > 8}
              searchPlaceholder="Search staff…"
              value=""
              onChange={addUser}
              options={freeStaff}
              className="min-w-48 flex-1 sm:flex-none"
              buttonClassName="py-1.5 text-sm"
            />
          )}
          {freeUnits.length > 0 && (
            <Dropdown
              key={`t${targets.length}`}
              label="Add a team or department"
              variant="field"
              placeholder="+ Add a team or department"
              value=""
              onChange={addUnit}
              options={freeUnits.map((u) => ({
                value: String(u.id),
                label: u.label,
                group: u.kind === "department" ? "Departments" : "Teams",
                hint: `${u.parentLabel ? `${u.parentLabel} · ` : ""}${DESKS.find((d) => d.value === u.desk)?.label ?? "Any desk"} · ${u.size} ${u.size === 1 ? "person" : "people"}${u.isActive ? "" : " · off"}`,
              }))}
              className="min-w-56 flex-1 sm:flex-none"
              buttonClassName="py-1.5 text-sm"
            />
          )}
          {!hasEveryone && (
            <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={addEveryone}>
              + Everyone on the desk
            </button>
          )}
        </div>
        <p className="text-xs text-[var(--s-muted)]">
          In a team, members and team leads take turns; the manager gets leads only when nobody else is available, unless you choose &ldquo;To the manager&rdquo;. A
          department includes everyone in its teams. &ldquo;Everyone&rdquo; means every in-house agent working the lead&apos;s desk.
        </p>
      </Section>

      <Section title="How it is handed out">
        <div className="grid gap-2 sm:grid-cols-3">
          {DISTRIBUTIONS.map((d) => (
            <button
              key={d.value}
              type="button"
              aria-pressed={distribution === d.value}
              onClick={() => setDistribution(d.value)}
              className={`rounded-2xl border px-4 py-3 text-left transition-colors ${
                distribution === d.value ? "border-[var(--brand)] bg-[var(--s-brand-soft)]" : "border-[var(--s-border)] hover:border-[var(--s-border-strong)]"
              }`}
            >
              <span className="block text-sm font-extrabold text-[var(--s-text)]">{d.label}</span>
              <span className="mt-0.5 block text-xs text-[var(--s-muted)]">{d.hint}</span>
            </button>
          ))}
        </div>

        {distribution === "claim" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-claim-min`} className="label">
                Open for (minutes)
              </label>
              <input
                id={`${id}-claim-min`}
                type="text"
                inputMode="numeric"
                className="input"
                value={claimMinutes}
                onChange={(e) => setClaimMinutes(digits(e.target.value, 1440))}
              />
              <p className="mt-1 text-xs text-[var(--s-muted)]">Everyone gets a WhatsApp alert and sees it under Leads to claim.</p>
            </div>
            <div>
              <label htmlFor={`${id}-claim-fb`} className="label">
                If nobody takes it
              </label>
              <Dropdown id={`${id}-claim-fb`} label="If nobody takes it" variant="field" value={claimFallback} onChange={(v) => setClaimFallback(v as ClaimFallback)} options={CLAIM_FALLBACKS} />
            </div>
            {claimFallback === "user" && (
              <div className="sm:col-span-2">
                <label htmlFor={`${id}-claim-user`} className="label">
                  Give it to
                </label>
                <Dropdown
                  id={`${id}-claim-user`}
                  label="Give it to"
                  variant="field"
                  placeholder="Choose a person"
                  searchable={staffOptions.length > 8}
                  value={claimUser}
                  onChange={setClaimUser}
                  options={staffOptions}
                />
              </div>
            )}
          </div>
        )}

        {showStrategy && (
          <div>
            <label htmlFor={`${id}-strategy`} className="label">
              {distribution === "shared" ? "Main owner picked by" : distribution === "claim" ? "Next in turn picked by" : "Order"}
            </label>
            <Dropdown
              id={`${id}-strategy`}
              label="Order"
              variant="field"
              value={strategy}
              onChange={(v) => setStrategy(v as AssignmentStrategy)}
              options={STRATEGIES.map((s) => ({ value: s.value, label: s.label, hint: s.hint }))}
            />
            {distribution === "shared" && (
              <p className="mt-1 text-xs text-[var(--s-muted)]">Everyone else available in the rule becomes a co-owner: they see the lead and can work it. Reports and commission use the main owner.</p>
            )}
          </div>
        )}
      </Section>

      <Section title="Availability" hint="Working days, hours, leave and caps are set per person in the Availability & caps tab.">
        <div className="grid gap-2 sm:grid-cols-2">
          <ToggleRow title="Only people on duty" hint={onDuty ? "Skip people outside their working hours" : "Working hours are ignored (leave still counts)"} on={onDuty} onChange={setOnDuty} />
          <ToggleRow title="Respect lead caps" hint={caps ? "Skip people at their daily or open-lead cap" : "Caps are ignored for this rule"} on={caps} onChange={setCaps} />
        </div>
      </Section>

      <Section title="If the lead isn't contacted">
        <ToggleRow
          title="Move it on if nobody contacts it"
          hint={reassignOn ? "A call, WhatsApp, email, meeting or site visit logged by the owner stops the timer" : "The lead stays with whoever gets it"}
          on={reassignOn}
          onChange={setReassignOn}
        />
        {reassignOn && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`${id}-re-min`} className="label">
                After (minutes)
              </label>
              <input id={`${id}-re-min`} type="text" inputMode="numeric" className="input" value={reassignMinutes} onChange={(e) => setReassignMinutes(digits(e.target.value, 10080))} />
              {Number(reassignMinutes) >= 5 && <p className="mt-1 text-xs text-[var(--s-muted)]">{minutesLabel(Number(reassignMinutes))}</p>}
            </div>
            <div>
              <label htmlFor={`${id}-re-to`} className="label">
                Move it to
              </label>
              <Dropdown id={`${id}-re-to`} label="Move it to" variant="field" value={reassignTo} onChange={(v) => setReassignTo(v as ReassignTo)} options={REASSIGN_TO} />
            </div>
            <div>
              <label htmlFor={`${id}-re-max`} className="label">
                At most (times)
              </label>
              <input id={`${id}-re-max`} type="text" inputMode="numeric" className="input" value={reassignMax} onChange={(e) => setReassignMax(digits(e.target.value, 10))} />
            </div>
            {reassignTo === "user" && (
              <div className="sm:col-span-3">
                <label htmlFor={`${id}-re-user`} className="label">
                  Person
                </label>
                <Dropdown
                  id={`${id}-re-user`}
                  label="Person"
                  variant="field"
                  placeholder="Choose a person"
                  searchable={staffOptions.length > 8}
                  value={reassignUser}
                  onChange={setReassignUser}
                  options={staffOptions}
                />
              </div>
            )}
          </div>
        )}
      </Section>

      <div className="sm:col-span-2">
        <ToggleRow title="Rule is on" hint={active ? "Used for new leads" : "Kept, but skipped for new leads"} on={active} onChange={setActive} />
      </div>

      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending || !targets.length}>
          {pending ? "Saving…" : rule ? "Save rule" : "Add rule"}
        </button>
        <button type="button" className="btn-secondary" onClick={onDone}>
          Cancel
        </button>
        <Status state={state} />
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

function blankCondition(field: ConditionField, choices: ConditionChoices): DraftCondition {
  const kind = FIELD_KIND[field];
  if (kind === "time") return { uid: uid(), field, op: "between", values: ["09:00", "18:00"] };
  if (kind === "range") return { uid: uid(), field, op: "between", values: [], min: null, max: null };
  if (kind === "text") return { uid: uid(), field, op: "contains", values: [] };
  if (kind === "custom") return { uid: uid(), field, op: "in", values: [], key: choices.customFields[0]?.key ?? null };
  return { uid: uid(), field, op: "in", values: [] };
}

function incomplete(c: RuleCondition) {
  const kind = FIELD_KIND[c.field];
  if (kind === "range") return c.min == null && c.max == null;
  if (kind === "time") return false;
  if (kind === "custom" && !c.key) return true;
  return !c.values.length;
}

function ConditionsEditor({
  conditions,
  setConditions,
  choices,
}: {
  conditions: DraftCondition[];
  setConditions: React.Dispatch<React.SetStateAction<DraftCondition[]>>;
  choices: ConditionChoices;
}) {
  const fieldOptions = CONDITION_FIELDS.filter((f) => f.kind !== "custom" || choices.customFields.length).map((f) => ({ value: f.value, label: f.label, hint: f.hint, group: f.group }));
  const patch = (key: string, p: Partial<DraftCondition>) => setConditions((cs) => cs.map((c) => (c.uid === key ? { ...c, ...p } : c)));
  return (
    <div className="space-y-2">
      {conditions.map((c, i) => (
        <div key={c.uid} className="rounded-2xl border border-[var(--s-border)] p-3">
          <div className="flex flex-wrap items-center gap-2">
            {i > 0 && <span className="text-xs font-extrabold text-[var(--s-muted)] uppercase">and</span>}
            <Dropdown
              label="Condition"
              variant="field"
              value={c.field}
              onChange={(v) => setConditions((cs) => cs.map((x) => (x.uid === c.uid ? blankCondition(v as ConditionField, choices) : x)))}
              options={fieldOptions}
              className="min-w-52 flex-1 sm:flex-none"
              buttonClassName="py-1.5 text-sm"
            />
            <OpPicker condition={c} onChange={(op) => patch(c.uid, { op })} />
            <button
              type="button"
              className="btn-ghost ml-auto px-2.5 py-1 text-sm text-[var(--s-late)]"
              onClick={() => setConditions((cs) => cs.filter((x) => x.uid !== c.uid))}
              aria-label="Remove condition"
            >
              Remove
            </button>
          </div>
          <div className="mt-2">
            <ConditionValues condition={c} choices={choices} onChange={(p) => patch(c.uid, p)} />
          </div>
          {incomplete(c) && <p className="mt-1.5 text-xs font-semibold text-amber-700">Add a value, or this condition is left out when you save.</p>}
        </div>
      ))}
      {conditions.length < MAX_CONDITIONS && (
        <Dropdown
          key={`add${conditions.length}`}
          label="Add a condition"
          variant="field"
          placeholder={conditions.length ? "+ And…" : "+ Add a condition"}
          value=""
          onChange={(v) => setConditions((cs) => [...cs, blankCondition(v as ConditionField, choices)])}
          options={fieldOptions}
          className="max-w-xs"
          buttonClassName="py-1.5 text-sm"
        />
      )}
    </div>
  );
}

function OpPicker({ condition: c, onChange }: { condition: RuleCondition; onChange: (op: ConditionOp) => void }) {
  const kind = FIELD_KIND[c.field];
  if (kind === "range" || kind === "time") return <span className="text-sm font-semibold text-[var(--s-muted)]">{kind === "time" ? "between" : "in the range"}</span>;
  const options =
    kind === "text"
      ? [
          { value: "contains", label: "contains any of" },
          { value: "not_contains", label: "doesn't contain" },
        ]
      : kind === "custom"
        ? [
            { value: "in", label: "is any of" },
            { value: "not_in", label: "is not" },
            { value: "contains", label: "contains" },
          ]
        : [
            { value: "in", label: "is any of" },
            { value: "not_in", label: "is not" },
          ];
  return <Dropdown label="Comparison" variant="field" value={c.op} onChange={(v) => onChange(v as ConditionOp)} options={options} className="w-44" buttonClassName="py-1.5 text-sm" />;
}

function Chips({ values, labelOf, onRemove }: { values: string[]; labelOf: (v: string) => string; onRemove: (v: string) => void }) {
  if (!values.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {values.map((v) => (
        <li key={v} className="inline-flex items-center gap-1 rounded-xl bg-[var(--s-seg)] py-1 pr-1 pl-2.5 text-sm font-semibold text-[var(--s-text)]">
          {labelOf(v)}
          <button type="button" className="grid size-5 place-items-center rounded-lg text-[var(--s-muted)] hover:bg-white hover:text-[var(--s-late)]" onClick={() => onRemove(v)} aria-label={`Remove ${labelOf(v)}`}>
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}

function WordInput({ onAdd, placeholder }: { onAdd: (words: string[]) => void; placeholder: string }) {
  const [text, setText] = useState("");
  function add() {
    const words = text
      .split(",")
      .map((w) => w.trim())
      .filter(Boolean);
    if (words.length) onAdd(words);
    setText("");
  }
  return (
    <div className="flex gap-2">
      <input
        type="text"
        className="input max-w-xs py-1.5 text-sm"
        value={text}
        placeholder={placeholder}
        maxLength={120}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        aria-label={placeholder}
      />
      <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={add} disabled={!text.trim()}>
        Add
      </button>
    </div>
  );
}

function ConditionValues({ condition: c, choices, onChange }: { condition: RuleCondition; choices: ConditionChoices; onChange: (p: Partial<RuleCondition>) => void }) {
  const kind = FIELD_KIND[c.field];
  const addValues = (vs: string[]) => onChange({ values: [...new Set([...c.values, ...vs])].slice(0, 100) });
  const removeValue = (v: string) => onChange({ values: c.values.filter((x) => x !== v) });

  if (kind === "time") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Dropdown label="From" variant="field" value={c.values[0] ?? "09:00"} onChange={(v) => onChange({ values: [v, c.values[1] ?? "18:00"] })} options={TIME_SLOTS} className="w-32" buttonClassName="py-1.5 text-sm" />
        <span className="text-sm text-[var(--s-muted)]">to</span>
        <Dropdown label="To" variant="field" value={c.values[1] ?? "18:00"} onChange={(v) => onChange({ values: [c.values[0] ?? "09:00", v] })} options={TIME_SLOTS} className="w-32" buttonClassName="py-1.5 text-sm" />
        <span className="text-xs text-[var(--s-muted)]">India time. An end before the start runs overnight.</span>
      </div>
    );
  }

  if (kind === "range") {
    const num = (v: string) => {
      const d = v.replace(/\D/g, "").slice(0, 12);
      return d ? Number(d) : null;
    };
    return (
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-sm text-[var(--s-muted)]">
          From ₹
          <input type="text" inputMode="numeric" className="input w-36 py-1.5 text-sm" value={c.min ?? ""} placeholder="any" onChange={(e) => onChange({ min: num(e.target.value) })} aria-label="Budget from" />
        </label>
        <label className="flex items-center gap-1.5 text-sm text-[var(--s-muted)]">
          to ₹
          <input type="text" inputMode="numeric" className="input w-36 py-1.5 text-sm" value={c.max ?? ""} placeholder="any" onChange={(e) => onChange({ max: num(e.target.value) })} aria-label="Budget to" />
        </label>
        <span className="text-xs text-[var(--s-muted)]">
          {c.min != null || c.max != null ? `${c.min != null ? rupees(c.min) : "any"} – ${c.max != null ? rupees(c.max) : "any"}` : "In rupees, e.g. 5000000 for 50 lakh"}
        </span>
      </div>
    );
  }

  if (kind === "text") {
    return (
      <div className="space-y-2">
        <Chips values={c.values} labelOf={(v) => `“${v}”`} onRemove={removeValue} />
        <WordInput onAdd={addValues} placeholder={c.field === "locality" ? "e.g. Kadri, Bejai" : "Word or phrase"} />
      </div>
    );
  }

  if (kind === "custom") {
    const field = choices.customFields.find((f) => f.key === c.key);
    const opts = field?.options ?? [];
    return (
      <div className="space-y-2">
        <Dropdown
          label="Custom field"
          variant="field"
          value={c.key ?? ""}
          onChange={(v) => onChange({ key: v, values: [] })}
          options={choices.customFields.map((f) => ({ value: f.key, label: f.label }))}
          className="max-w-xs"
          buttonClassName="py-1.5 text-sm"
        />
        <Chips values={c.values} labelOf={(v) => v} onRemove={removeValue} />
        {opts.length && c.op !== "contains" ? (
          <AddChoice options={opts.filter((o) => !c.values.includes(o)).map((o) => ({ value: o, label: o }))} count={c.values.length} onAdd={(v) => addValues([v])} />
        ) : (
          <WordInput onAdd={addValues} placeholder="Value" />
        )}
      </div>
    );
  }

  const opts = choices.options[c.field] ?? [];
  const labelOf = (v: string) => opts.find((o) => o.value === v)?.label ?? v;
  return (
    <div className="space-y-2">
      <Chips values={c.values} labelOf={labelOf} onRemove={removeValue} />
      {opts.length ? (
        <AddChoice options={opts.filter((o) => !c.values.includes(o.value))} count={c.values.length} onAdd={(v) => addValues([v])} />
      ) : (
        <p className="text-sm text-[var(--s-muted)]">
          {c.field === "fb_form" ? "No Facebook / Instagram forms have sent a lead yet." : c.field === "tag" ? "No tags yet." : "Nothing to choose from yet."}
        </p>
      )}
    </div>
  );
}

function AddChoice({ options, count, onAdd }: { options: Option[]; count: number; onAdd: (v: string) => void }) {
  if (!options.length) return null;
  return (
    <Dropdown
      key={`v${count}`}
      label="Add a value"
      variant="field"
      placeholder={count ? "+ Or…" : "+ Choose"}
      searchable={options.length > 8}
      value=""
      onChange={onAdd}
      options={options}
      className="max-w-xs"
      buttonClassName="py-1.5 text-sm"
    />
  );
}
