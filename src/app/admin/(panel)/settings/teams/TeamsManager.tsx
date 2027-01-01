"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { binOptions, useConfirm } from "@/components/ConfirmDialog";
import { addTeamMember, deleteTeam, removeTeamMember, saveTeam, setTeamActive, setTeamMemberRole } from "@/app/admin/team-actions";
import { DESKS, type Desk } from "@/lib/desks";
import type { ActionState, TeamRole } from "@/lib/types";
import type { TeamView } from "@/lib/teams";

// Settings → Teams & assignment: the Teams card list (client side).

export type StaffPick = { id: string; label: string; desk: Desk | null };

const ROLE_OPTIONS: { value: TeamRole; label: string; hint: string }[] = [
  { value: "manager", label: "Manager", hint: "Sees every lead the team holds" },
  { value: "tl", label: "Team lead", hint: "Sees the members' leads" },
  { value: "member", label: "Member", hint: "Sees own leads" },
];

export const DESK_OPTIONS = [{ value: "", label: "Any desk" }, ...DESKS.map((d) => ({ value: d.value, label: d.label }))];

export function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role="status" className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
      {state.ok ? state.message : state.error}
    </p>
  );
}

function initials(text: string) {
  const parts = text.replace(/@.*/, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function TeamsManager({ teams, staff }: { teams: TeamView[]; staff: StaffPick[] }) {
  const [adding, setAdding] = useState<"team" | "department" | null>(null);
  const departments = teams.filter((t) => t.kind === "department");
  const depIds = new Set(departments.map((d) => d.id));
  const loose = teams.filter((t) => t.kind === "team" && !(t.parentId && depIds.has(t.parentId)));
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-[var(--s-text)]">Departments and teams</h2>
          <p className="text-sm text-[var(--s-muted)]">
            Managers see every lead their team holds (a department manager: every team in the department); team leads see their members&apos; leads; members see
            their own.
          </p>
        </div>
        {!adding && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => setAdding("department")}>
              New department
            </button>
            <button type="button" className="btn-primary" onClick={() => setAdding("team")}>
              New team
            </button>
          </div>
        )}
      </div>

      {adding && (
        <div className="card p-5 sm:p-6">
          <h3 className="mb-4 font-extrabold text-[var(--s-text)]">{adding === "department" ? "New department" : "New team"}</h3>
          <TeamForm kind={adding} departments={departments} onDone={() => setAdding(null)} />
        </div>
      )}

      {departments.map((d) => (
        <div key={d.id} className="space-y-3 rounded-[28px] border border-[var(--s-border)] bg-[var(--s-seg)]/40 p-3 sm:p-4">
          <TeamCard team={d} staff={staff} departments={departments} childCount={teams.filter((t) => t.parentId === d.id).length} />
          <div className="space-y-3 border-l-2 border-[var(--s-border-strong)] pl-3 sm:pl-5">
            {teams
              .filter((t) => t.kind === "team" && t.parentId === d.id)
              .map((t) => (
                <TeamCard key={t.id} team={t} staff={staff} departments={departments} />
              ))}
            {!teams.some((t) => t.parentId === d.id) && (
              <p className="px-2 py-1 text-sm text-[var(--s-muted)]">No teams in this department yet. Create a team and choose this department for it.</p>
            )}
          </div>
        </div>
      ))}

      {loose.map((t) => (
        <TeamCard key={t.id} team={t} staff={staff} departments={departments} />
      ))}

      {!teams.length && !adding && (
        <div className="card p-6 text-sm text-[var(--s-muted)]">
          No teams yet. Create one to give a manager or team lead sight of their people&apos;s leads, or to route leads to a group of agents. Use a department
          (e.g. &ldquo;Rentals&rdquo;) to group several teams.
        </div>
      )}
    </section>
  );
}

function TeamForm({ team, kind: kindProp, departments, onDone }: { team?: TeamView; kind?: "team" | "department"; departments: TeamView[]; onDone: () => void }) {
  const [state, action, pending] = useActionState(saveTeam, null);
  const id = useId();
  const [kind, setKind] = useState<"team" | "department">(team?.kind ?? kindProp ?? "team");
  const word = kind === "department" ? "Department" : "Team";
  const parents = departments.filter((d) => d.id !== team?.id);
  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      {team && <input type="hidden" name="id" value={team.id} />}
      <input type="hidden" name="kind" value={kind} />
      {team && (
        <div className="sm:col-span-2">
          <p className="label">This is a</p>
          <div className="inline-flex gap-0.5 rounded-2xl bg-[var(--s-seg)] p-1">
            {(["team", "department"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={`rounded-xl px-3.5 py-1.5 text-sm font-bold ${kind === k ? "bg-white text-[var(--s-text)] shadow-sm" : "text-[var(--s-muted)]"}`}
              >
                {k === "team" ? "Team" : "Department"}
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-name`} className="label">
          {word} name
        </label>
        <input id={`${id}-name`} name="name" defaultValue={team?.name} required minLength={2} maxLength={120} className="input" placeholder={kind === "department" ? "e.g. Rentals" : "e.g. Rent – Kadri & Bejai"} />
      </div>
      <div>
        <label htmlFor={`${id}-desk`} className="label">
          Desk
        </label>
        <Dropdown id={`${id}-desk`} name="desk" label="Desk" variant="field" options={DESK_OPTIONS} defaultValue={team?.desk ?? ""} />
      </div>
      {kind === "team" && (
        <div className="sm:col-span-2">
          <label htmlFor={`${id}-parent`} className="label">
            Department <span className="font-normal text-[var(--s-muted)]">(optional)</span>
          </label>
          <Dropdown
            id={`${id}-parent`}
            name="parent_id"
            label="Department"
            variant="field"
            options={[{ value: "", label: "Not in a department" }, ...parents.map((d) => ({ value: String(d.id), label: d.name }))]}
            defaultValue={team?.parentId ? String(team.parentId) : ""}
          />
        </div>
      )}
      <div className="sm:col-span-2">
        <label htmlFor={`${id}-desc`} className="label">
          Description <span className="font-normal text-[var(--s-muted)]">(optional)</span>
        </label>
        <input id={`${id}-desc`} name="description" defaultValue={team?.description ?? ""} maxLength={500} className="input" placeholder={`What this ${word.toLowerCase()} handles`} />
      </div>
      <p className="text-xs text-[var(--s-muted)] sm:col-span-2">
        {kind === "department"
          ? "A department's managers see the leads of every team in it. A rule can give leads to the whole department: its own members plus everyone in its teams."
          : "A team set to one desk only takes that desk's leads from assignment rules. “Any desk” teams take leads from every desk."}
      </p>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending}>
          {pending ? "Saving…" : team ? `Save ${word.toLowerCase()}` : `Create ${word.toLowerCase()}`}
        </button>
        <button type="button" className="btn-secondary" onClick={onDone}>
          Cancel
        </button>
        <Status state={state} />
      </div>
    </form>
  );
}

function TeamCard({ team, staff, departments, childCount = 0 }: { team: TeamView; staff: StaffPick[]; departments: TeamView[]; childCount?: number }) {
  const word = team.kind === "department" ? "department" : "team";
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionState>(null);

  function run(fn: () => Promise<ActionState>) {
    start(async () => {
      setResult(await fn());
      router.refresh();
    });
  }

  async function onDelete() {
    const ok = await confirm(binOptions(team.name, "Its members leave the team and any assignment rule pointing at it stops using it. Leads keep their agents. Restoring brings the members back."));
    if (ok) run(() => deleteTeam(team.id));
  }

  async function onToggle() {
    if (team.isActive) {
      const ok = await confirm({
        title: `Switch off ${team.name}?`,
        message: "Managers and team leads stop seeing the team's leads, and assignment rules skip this team until you switch it back on.",
        confirmLabel: "Switch off",
        danger: true,
      });
      if (!ok) return;
    }
    run(() => setTeamActive(team.id, !team.isActive));
  }

  const memberIds = new Set(team.members.map((m) => m.userId));
  const candidates = staff.filter((s) => !memberIds.has(s.id));
  const deskName = DESKS.find((d) => d.value === team.desk)?.label;

  return (
    <article className={`card p-5 sm:p-6 ${team.isActive ? "" : "opacity-75"} ${pending ? "pointer-events-none opacity-70" : ""}`}>
      {editing ? (
        <>
          <h3 className="mb-4 font-extrabold text-[var(--s-text)]">Edit {word}</h3>
          <TeamForm team={team} departments={departments} onDone={() => setEditing(false)} />
        </>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 text-lg font-extrabold tracking-tight text-[var(--s-text)]">
              {team.name}
              {team.kind === "department" && <span className="badge bg-[var(--s-brand-soft)] text-[var(--brand)]">Department · {childCount} {childCount === 1 ? "team" : "teams"}</span>}
              <span className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">{deskName ?? "Any desk"}</span>
              {!team.isActive && <span className="badge bg-amber-100 text-amber-800">Off</span>}
            </h3>
            {team.description && <p className="mt-1 text-sm text-[var(--s-muted)]">{team.description}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={onToggle}>
              {team.isActive ? "Switch off" : "Switch on"}
            </button>
            <button type="button" className="btn-danger px-3 py-1.5 text-sm" onClick={onDelete}>
              Move to bin
            </button>
          </div>
        </div>
      )}

      <div className="mt-5">
        {team.members.length ? (
          <ul className="divide-y divide-[var(--s-border)] rounded-2xl border border-[var(--s-border)]">
            {team.members.map((m) => (
              <MemberRow key={m.userId} teamId={team.id} member={m} onResult={setResult} />
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-dashed border-[var(--s-border-strong)] px-4 py-5 text-center text-sm text-[var(--s-muted)]">
            {team.kind === "department" ? "No one directly in this department. Add its head as manager to let them see every team in it." : "No one in this team yet. Add a manager and the agents below."}
          </p>
        )}
      </div>

      <AddMember teamId={team.id} candidates={candidates} />
      {result && (
        <div className="mt-2">
          <Status state={result} />
        </div>
      )}
      {dialog}
    </article>
  );
}

function MemberRow({ teamId, member, onResult }: { teamId: number; member: TeamView["members"][number]; onResult: (s: ActionState) => void }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const name = member.name?.trim() || member.email || "Agent";

  function setRole(role: string) {
    start(async () => {
      onResult(await setTeamMemberRole(teamId, member.userId, role as TeamRole));
      router.refresh();
    });
  }

  async function remove() {
    const ok = await confirm({ title: `Remove ${name} from the team?`, message: "Their leads stay with them.", confirmLabel: "Remove", danger: true });
    if (!ok) return;
    start(async () => {
      onResult(await removeTeamMember(teamId, member.userId));
      router.refresh();
    });
  }

  return (
    <li className={`flex flex-wrap items-center gap-3 px-4 py-3 ${pending ? "opacity-60" : ""}`}>
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--s-brand-soft)] text-xs font-extrabold text-[var(--brand)]">{initials(name)}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold text-[var(--s-text)]">{name}</p>
        <p className="text-xs text-[var(--s-muted)]">
          {member.active ? (DESKS.find((d) => d.value === member.desk)?.label ?? "No desk") : "Inactive account: gets no leads"}
        </p>
      </div>
      <Dropdown
        label={`Role of ${name}`}
        variant="field"
        value={member.role}
        onChange={setRole}
        disabled={pending}
        options={ROLE_OPTIONS.map((r) => ({ value: r.value, label: r.label, hint: r.hint }))}
        className="w-40"
        buttonClassName="py-1.5 text-sm"
      />
      <button type="button" className="btn-ghost px-3 py-1.5 text-sm text-[var(--s-late)]" onClick={remove} disabled={pending} aria-label={`Remove ${name}`}>
        Remove
      </button>
      {dialog}
    </li>
  );
}

function AddMember({ teamId, candidates }: { teamId: number; candidates: StaffPick[] }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await addTeamMember(prev, fd);
    if (res?.ok) router.refresh();
    return res;
  }, null);
  if (!candidates.length) return null;
  return (
    <form action={action} className="mt-4 flex flex-wrap items-center gap-2">
      <input type="hidden" name="team_id" value={teamId} />
      <Dropdown
        name="user_id"
        label="Person to add"
        variant="field"
        placeholder="Add a person…"
        required
        searchable={candidates.length > 8}
        searchPlaceholder="Search staff…"
        options={candidates.map((c) => ({ value: c.id, label: c.label, hint: DESKS.find((d) => d.value === c.desk)?.label }))}
        className="min-w-52 flex-1 sm:flex-none"
        buttonClassName="py-1.5 text-sm"
      />
      <Dropdown
        name="role"
        label="Role in team"
        variant="field"
        defaultValue="member"
        options={ROLE_OPTIONS.map((r) => ({ value: r.value, label: r.label }))}
        className="w-36"
        buttonClassName="py-1.5 text-sm"
      />
      <button className="btn-secondary px-4 py-1.5 text-sm" disabled={pending}>
        {pending ? "Adding…" : "Add"}
      </button>
      {state && !state.ok && <Status state={state} />}
    </form>
  );
}

