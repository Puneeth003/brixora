"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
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
  const [adding, setAdding] = useState(false);
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-[var(--s-text)]">Teams</h2>
          <p className="text-sm text-[var(--s-muted)]">Managers see every lead their team holds; team leads see their members&apos; leads; members see their own.</p>
        </div>
        {!adding && (
          <button type="button" className="btn-primary" onClick={() => setAdding(true)}>
            New team
          </button>
        )}
      </div>

      {adding && (
        <div className="card p-5 sm:p-6">
          <h3 className="mb-4 font-extrabold text-[var(--s-text)]">New team</h3>
          <TeamForm onDone={() => setAdding(false)} />
        </div>
      )}

      {teams.length ? (
        teams.map((t) => <TeamCard key={t.id} team={t} staff={staff} />)
      ) : (
        !adding && (
          <div className="card p-6 text-sm text-[var(--s-muted)]">
            No teams yet. Create one to give a manager or team lead sight of their people&apos;s leads, or to route leads to a group of agents.
          </div>
        )
      )}
    </section>
  );
}

function TeamForm({ team, onDone }: { team?: TeamView; onDone: () => void }) {
  const [state, action, pending] = useActionState(saveTeam, null);
  const id = useId();
  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      {team && <input type="hidden" name="id" value={team.id} />}
      <div>
        <label htmlFor={`${id}-name`} className="label">
          Team name
        </label>
        <input id={`${id}-name`} name="name" defaultValue={team?.name} required minLength={2} maxLength={120} className="input" placeholder="e.g. Rent – Kadri & Bejai" />
      </div>
      <div>
        <label htmlFor={`${id}-desk`} className="label">
          Desk
        </label>
        <Dropdown id={`${id}-desk`} name="desk" label="Desk" variant="field" options={DESK_OPTIONS} defaultValue={team?.desk ?? ""} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor={`${id}-desc`} className="label">
          Description <span className="font-normal text-[var(--s-muted)]">(optional)</span>
        </label>
        <input id={`${id}-desc`} name="description" defaultValue={team?.description ?? ""} maxLength={500} className="input" placeholder="What this team handles" />
      </div>
      <p className="text-xs text-[var(--s-muted)] sm:col-span-2">
        A team set to one desk only takes that desk&apos;s leads from assignment rules. &ldquo;Any desk&rdquo; teams take leads from every desk.
      </p>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending}>
          {pending ? "Saving…" : team ? "Save team" : "Create team"}
        </button>
        <button type="button" className="btn-secondary" onClick={onDone}>
          Cancel
        </button>
        <Status state={state} />
      </div>
    </form>
  );
}

function TeamCard({ team, staff }: { team: TeamView; staff: StaffPick[] }) {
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
    const ok = await confirm({
      title: `Delete ${team.name}?`,
      message: "Its members leave the team and any assignment rule pointing at it stops using it. Leads keep their agents.",
      confirmLabel: "Delete team",
      danger: true,
    });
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
          <h3 className="mb-4 font-extrabold text-[var(--s-text)]">Edit team</h3>
          <TeamForm team={team} onDone={() => setEditing(false)} />
        </>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 text-lg font-extrabold tracking-tight text-[var(--s-text)]">
              {team.name}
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
              Delete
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
            No one in this team yet. Add a manager and the agents below.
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

