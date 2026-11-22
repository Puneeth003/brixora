"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import { deleteRule, moveRule, saveRule, setRuleActive } from "@/app/admin/team-actions";
import { DESKS, type Desk } from "@/lib/desks";
import type { ActionState, AssignmentMatchType, AssignmentStrategy } from "@/lib/types";
import { DESK_OPTIONS, Status, type StaffPick } from "./TeamsManager";

// Settings → Teams & assignment: assignment rules list and editor (client side).

type TargetView = {
  type: "user" | "team";
  userId: string | null;
  teamId: number | null;
  label: string;
  weight: number;
  teamMode: "round_robin" | "manager";
  /** Why this target is skipped right now, if it is. */
  note: string | null;
};

export type RuleView = {
  id: number;
  name: string;
  desk: Desk | null;
  matchType: AssignmentMatchType;
  matchValue: string | null;
  matchLabel: string;
  strategy: AssignmentStrategy;
  isActive: boolean;
  targets: TargetView[];
};

type TeamPick = { id: number; label: string; desk: Desk | null; isActive: boolean; size: number };
type Option = { value: string; label: string };

const STRATEGIES: { value: AssignmentStrategy; label: string; hint: string }[] = [
  { value: "round_robin", label: "Take turns", hint: "Each person or team in turn" },
  { value: "weighted", label: "Take turns by share", hint: "In turn, more often for a bigger share" },
  { value: "first", label: "First available", hint: "The first in the list who can take it; the rest are backups" },
  { value: "random", label: "Random", hint: "Anyone in the list at random" },
];
const STRATEGY_LABEL = Object.fromEntries(STRATEGIES.map((s) => [s.value, s.label])) as Record<AssignmentStrategy, string>;

const MATCH_OPTIONS: { value: AssignmentMatchType; label: string; hint: string }[] = [
  { value: "any", label: "Every lead", hint: "Any source" },
  { value: "source", label: "Leads from a source", hint: "e.g. Website, WhatsApp, Facebook ads" },
  { value: "integration", label: "Leads from an integration", hint: "A webhook or Facebook / Instagram form" },
];

const TEAM_MODES = [
  { value: "round_robin", label: "Members take turns" },
  { value: "manager", label: "To the manager" },
];

export function RulesManager({ rules, staff, teams, sources, integrations }: { rules: RuleView[]; staff: StaffPick[]; teams: TeamPick[]; sources: Option[]; integrations: Option[] }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const editorProps = { staff, teams, sources, integrations };
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-[var(--s-text)]">Assignment rules</h2>
          <p className="text-sm text-[var(--s-muted)]">Checked from the top for every new lead. Use the arrows to change the order.</p>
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
              <RuleRow key={r.id} rule={r} index={i} last={i === rules.length - 1} onEdit={() => setEditing(r.id)} />
            ),
          )}
        </ol>
      ) : (
        !adding && (
          <div className="card p-6 text-sm text-[var(--s-muted)]">
            No rules yet, so every new lead goes round-robin to the agents on its desk. Add a rule to send, say, Facebook leads to one team or website leads to
            your senior agents.
          </div>
        )
      )}
    </section>
  );
}

function RuleRow({ rule, index, last, onEdit }: { rule: RuleView; index: number; last: boolean; onEdit: () => void }) {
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
    const ok = await confirm({ title: `Delete the rule “${rule.name}”?`, message: "Leads it would have routed fall through to the next rule.", confirmLabel: "Delete rule", danger: true });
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
                <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">{rule.matchLabel}</span>
                <span className="badge bg-[var(--s-brand-soft)] text-[var(--brand)]">{STRATEGY_LABEL[rule.strategy]}</span>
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
                Delete
              </button>
            </div>
          </div>
          <p className="mt-3 text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">Gives leads to</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {rule.targets.map((t, i) => (
              <li
                key={`${t.type}-${t.userId ?? t.teamId}-${i}`}
                className={`rounded-xl border px-2.5 py-1 text-sm ${t.note ? "border-dashed border-[var(--s-border-strong)] text-[var(--s-muted)]" : "border-[var(--s-border)] text-[var(--s-text)]"}`}
                title={t.note ?? undefined}
              >
                <span className="font-semibold">{t.type === "team" ? `Team ${t.label}` : t.label}</span>
                {t.type === "team" && <span className="text-[var(--s-muted)]"> · {t.teamMode === "manager" ? "manager" : "in turn"}</span>}
                {rule.strategy === "weighted" && <span className="text-[var(--s-muted)]"> · share {t.weight}</span>}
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

function Switch({ on, label, onChange, disabled = false }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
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

type DraftTarget = { key: string; type: "user" | "team"; userId: string | null; teamId: number | null; label: string; weight: number; teamMode: "round_robin" | "manager" };

function RuleEditor({
  rule,
  staff,
  teams,
  sources,
  integrations,
  onDone,
}: {
  rule?: RuleView;
  staff: StaffPick[];
  teams: TeamPick[];
  sources: Option[];
  integrations: Option[];
  onDone: () => void;
}) {
  const id = useId();
  const [state, action, pending] = useActionState(saveRule, null);
  const [matchType, setMatchType] = useState<AssignmentMatchType>(rule?.matchType ?? "any");
  const [strategy, setStrategy] = useState<AssignmentStrategy>(rule?.strategy ?? "round_robin");
  const [active, setActive] = useState(rule?.isActive ?? true);
  const [targets, setTargets] = useState<DraftTarget[]>(
    () =>
      rule?.targets.map((t, i) => ({
        key: `${t.type}:${t.userId ?? t.teamId}:${i}`,
        type: t.type,
        userId: t.userId,
        teamId: t.teamId,
        label: t.label,
        weight: t.weight,
        teamMode: t.teamMode,
      })) ?? [],
  );

  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);

  const usedUsers = new Set(targets.filter((t) => t.type === "user").map((t) => t.userId));
  const usedTeams = new Set(targets.filter((t) => t.type === "team").map((t) => t.teamId));
  const freeStaff = staff.filter((s) => !usedUsers.has(s.id));
  const freeTeams = teams.filter((t) => !usedTeams.has(t.id));
  const totalWeight = targets.reduce((n, t) => n + t.weight, 0);

  function addUser(userId: string) {
    const s = staff.find((x) => x.id === userId);
    if (!s) return;
    setTargets((ts) => [...ts, { key: `user:${s.id}`, type: "user", userId: s.id, teamId: null, label: s.label, weight: 1, teamMode: "round_robin" }]);
  }
  function addTeam(teamId: string) {
    const t = teams.find((x) => String(x.id) === teamId);
    if (!t) return;
    setTargets((ts) => [...ts, { key: `team:${t.id}`, type: "team", userId: null, teamId: t.id, label: t.label, weight: 1, teamMode: "round_robin" }]);
  }
  const patch = (key: string, p: Partial<DraftTarget>) => setTargets((ts) => ts.map((t) => (t.key === key ? { ...t, ...p } : t)));
  const remove = (key: string) => setTargets((ts) => ts.filter((t) => t.key !== key));
  const move = (i: number, d: -1 | 1) =>
    setTargets((ts) => {
      const j = i + d;
      if (j < 0 || j >= ts.length) return ts;
      const next = [...ts];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const payload = JSON.stringify(targets.map((t) => ({ type: t.type, userId: t.userId, teamId: t.teamId, weight: t.weight, teamMode: t.teamMode })));

  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      {rule && <input type="hidden" name="id" value={rule.id} />}
      <input type="hidden" name="targets" value={payload} />
      <input type="hidden" name="is_active" value={active ? "1" : "0"} />

      <div className="sm:col-span-2">
        <label htmlFor={`${id}-name`} className="label">
          Rule name
        </label>
        <input id={`${id}-name`} name="name" defaultValue={rule?.name} required minLength={2} maxLength={120} className="input" placeholder="e.g. Facebook rent leads to the Rent team" />
      </div>

      <div>
        <label htmlFor={`${id}-desk`} className="label">
          Desk
        </label>
        <Dropdown id={`${id}-desk`} name="desk" label="Desk" variant="field" options={DESK_OPTIONS} defaultValue={rule?.desk ?? ""} />
      </div>

      <div>
        <label htmlFor={`${id}-match`} className="label">
          Applies to
        </label>
        <Dropdown
          id={`${id}-match`}
          name="match_type"
          label="Applies to"
          variant="field"
          value={matchType}
          onChange={(v) => setMatchType(v as AssignmentMatchType)}
          options={MATCH_OPTIONS.map((m) => ({ value: m.value, label: m.label, hint: m.hint }))}
        />
      </div>

      {matchType === "source" && (
        <div className="sm:col-span-2">
          <label htmlFor={`${id}-source`} className="label">
            Lead source
          </label>
          <Dropdown
            id={`${id}-source`}
            name="match_source"
            label="Lead source"
            variant="field"
            required
            placeholder="Choose a source"
            options={sources}
            defaultValue={rule?.matchType === "source" ? (rule.matchValue ?? "") : ""}
          />
        </div>
      )}
      {matchType === "integration" && (
        <div className="sm:col-span-2">
          <label htmlFor={`${id}-integ`} className="label">
            Integration
          </label>
          {integrations.length ? (
            <Dropdown
              id={`${id}-integ`}
              name="match_integration"
              label="Integration"
              variant="field"
              required
              placeholder="Choose an integration"
              options={integrations}
              defaultValue={rule?.matchType === "integration" ? (rule.matchValue ?? "") : ""}
            />
          ) : (
            <p className="text-sm text-[var(--s-muted)]">No integrations yet. Add a webhook or a Facebook form under Lead sources first.</p>
          )}
        </div>
      )}

      <div className="sm:col-span-2">
        <label htmlFor={`${id}-strategy`} className="label">
          How leads are shared
        </label>
        <Dropdown
          id={`${id}-strategy`}
          name="strategy"
          label="How leads are shared"
          variant="field"
          value={strategy}
          onChange={(v) => setStrategy(v as AssignmentStrategy)}
          options={STRATEGIES.map((s) => ({ value: s.value, label: s.label, hint: s.hint }))}
        />
      </div>

      <div className="sm:col-span-2">
        <p className="label">People and teams</p>
        {targets.length ? (
          <ul className="divide-y divide-[var(--s-border)] rounded-2xl border border-[var(--s-border)]">
            {targets.map((t, i) => (
              <li key={t.key} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <div className="flex flex-col">
                  <button type="button" className="btn-ghost h-5 w-6 p-0 text-xs" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${t.label} up`}>
                    ↑
                  </button>
                  <button type="button" className="btn-ghost h-5 w-6 p-0 text-xs" disabled={i === targets.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${t.label} down`}>
                    ↓
                  </button>
                </div>
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-[var(--s-text)]">
                  {t.type === "team" ? (
                    <>
                      <span className="badge mr-1.5 bg-[var(--s-seg)] text-[var(--s-text-2)]">Team</span>
                      {t.label}
                    </>
                  ) : (
                    t.label
                  )}
                </span>
                {t.type === "team" && (
                  <Dropdown
                    label={`How ${t.label} takes leads`}
                    variant="field"
                    value={t.teamMode}
                    onChange={(v) => patch(t.key, { teamMode: v === "manager" ? "manager" : "round_robin" })}
                    options={TEAM_MODES}
                    className="w-44"
                    buttonClassName="py-1.5 text-sm"
                  />
                )}
                {strategy === "weighted" && (
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--s-muted)]">
                    Share
                    <input
                      type="text"
                      inputMode="numeric"
                      value={String(t.weight)}
                      onChange={(e) => patch(t.key, { weight: Math.min(100, Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1)) })}
                      className="input w-16 py-1.5 text-sm"
                      aria-label={`Share for ${t.label}`}
                    />
                    <span className="w-10 tabular-nums">{totalWeight ? Math.round((t.weight / totalWeight) * 100) : 0}%</span>
                  </label>
                )}
                <button type="button" className="btn-ghost px-2.5 py-1 text-sm text-[var(--s-late)]" onClick={() => remove(t.key)} aria-label={`Remove ${t.label}`}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-dashed border-[var(--s-border-strong)] px-4 py-4 text-center text-sm text-[var(--s-muted)]">
            Add the agents or teams who should get these leads.
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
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
              options={freeStaff.map((s) => ({ value: s.id, label: s.label, hint: DESKS.find((d) => d.value === s.desk)?.label }))}
              className="min-w-48 flex-1 sm:flex-none"
              buttonClassName="py-1.5 text-sm"
            />
          )}
          {freeTeams.length > 0 && (
            <Dropdown
              key={`t${targets.length}`}
              label="Add a team"
              variant="field"
              placeholder="+ Add a team"
              value=""
              onChange={addTeam}
              options={freeTeams.map((t) => ({
                value: String(t.id),
                label: t.label,
                hint: `${DESKS.find((d) => d.value === t.desk)?.label ?? "Any desk"} · ${t.size} ${t.size === 1 ? "person" : "people"}${t.isActive ? "" : " · off"}`,
              }))}
              className="min-w-48 flex-1 sm:flex-none"
              buttonClassName="py-1.5 text-sm"
            />
          )}
        </div>
        <p className="mt-2 text-xs text-[var(--s-muted)]">
          In a team, members and team leads take turns; the manager gets leads only when nobody else is available, unless you choose &ldquo;To the manager&rdquo;. People
          whose account is switched off are skipped.
        </p>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--s-seg)]/60 px-4 py-3 sm:col-span-2">
        <div>
          <p className="text-sm font-bold text-[var(--s-text)]">Rule is on</p>
          <p className="text-xs text-[var(--s-muted)]">{active ? "Used for new leads" : "Kept, but skipped for new leads"}</p>
        </div>
        <Switch on={active} label="Rule is on" onChange={setActive} />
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
