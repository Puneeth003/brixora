import "server-only";
import { db } from "./db";
import type { Desk } from "./desks";
import type { TeamRole } from "./types";

// Teams (feature: teams & assignment rules). A team groups in-house agents under managers
// and team leads (TLs). Visibility: see team-scope.ts (clientScope). Lead routing: see
// assign-rules.ts. Settings → Teams & assignment manages both.

export const TEAM_ROLES: { value: TeamRole; label: string; hint: string }[] = [
  { value: "manager", label: "Manager", hint: "Sees every lead held by the team" },
  { value: "tl", label: "Team lead", hint: "Sees the members' leads" },
  { value: "member", label: "Member", hint: "Sees own leads" },
];

export function teamRoleLabel(role: TeamRole) {
  return TEAM_ROLES.find((r) => r.value === role)?.label ?? "Member";
}

export function isTeamRole(v: unknown): v is TeamRole {
  return v === "manager" || v === "tl" || v === "member";
}

/**
 * SQL (alias `u` on users) for staff who can hold leads: active in-house agents and admins.
 * Never channel partners (agent_type 'broker') or auditors.
 */
export const IN_HOUSE_SQL = "(u.is_active = 1 AND u.role IN ('admin', 'agent') AND (u.agent_type IS NULL OR u.agent_type = 'agent'))";

export type StaffOption = { id: string; name: string | null; email: string | null; role: "admin" | "agent"; desk: Desk | null };

export type TeamMemberView = { userId: string; name: string | null; email: string | null; role: TeamRole; active: boolean; desk: Desk | null };

export type TeamView = {
  id: number;
  name: string;
  /** A department groups teams (parentId on its teams); rules can target either. */
  kind: "department" | "team";
  parentId: number | null;
  desk: Desk | null;
  description: string | null;
  isActive: boolean;
  members: TeamMemberView[];
};

const ROLE_ORDER: Record<TeamRole, number> = { manager: 0, tl: 1, member: 2 };

/** Display name for a staff row. */
export const staffName = (s: { name: string | null; email: string | null }) => s.name?.trim() || s.email || "Agent";

/** Staff who can be put in a team or be a rule target. */
export async function inHouseStaff(): Promise<StaffOption[]> {
  return db.all<StaffOption>(`SELECT u.id, u.name, u.email, u.role, u.desk FROM users u WHERE ${IN_HOUSE_SQL} ORDER BY u.name, u.email`);
}

/** Every team (active first, then by name) with its members, managers first. */
export async function listTeams(): Promise<TeamView[]> {
  const [teams, members] = await Promise.all([
    db.all<{ id: number; name: string; kind: "department" | "team" | null; parent_id: number | null; desk: Desk | null; description: string | null; is_active: number }>(
      "SELECT id, name, kind, parent_id, desk, description, is_active FROM teams ORDER BY is_active DESC, name, id",
    ),
    db.all<{ team_id: number; user_id: string; role: TeamRole; name: string | null; email: string | null; desk: Desk | null; ok: number }>(
      `SELECT m.team_id, m.user_id, m.role, u.name, u.email, u.desk, ${IN_HOUSE_SQL} AS ok
         FROM team_members m JOIN users u ON u.id = m.user_id`,
    ),
  ]);
  return teams.map((t) => ({
    id: Number(t.id),
    name: t.name,
    kind: t.kind === "department" ? "department" : "team",
    parentId: t.parent_id ? Number(t.parent_id) : null,
    desk: t.desk,
    description: t.description,
    isActive: Boolean(Number(t.is_active)),
    members: members
      .filter((m) => Number(m.team_id) === Number(t.id))
      .map((m) => ({ userId: m.user_id, name: m.name, email: m.email, role: m.role, active: Boolean(Number(m.ok)), desk: m.desk }))
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || staffName(a).localeCompare(staffName(b))),
  }));
}
