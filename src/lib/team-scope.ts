import type { Staff } from "./auth";
import type { SqlFilter } from "./desks";

// Team visibility (feature: teams). clientScope() in crm.ts is the single gate for which
// leads a staff member sees; this adds the leads of the people they lead:
//   * manager: every member of the teams they manage (any role);
//   * tl:      the plain members (role 'member') of their teams;
//   * member:  nothing extra (own leads only).
//   * a department's manager: also everyone in the department's teams (lead routing).
// Inactive teams give nothing. Admins see everything anyway; channel partners never get
// team visibility (their portal has its own queries).
//
// Pure SQL on alias `c` (clients), so clientScope stays synchronous.

export function teamScopeSql(staff: Pick<Staff, "role" | "userId" | "isPartner">): SqlFilter | null {
  if (staff.role === "admin" || staff.isPartner) return null;
  return {
    sql: `c.assigned_to IN (
      SELECT m.user_id FROM team_members me
        JOIN teams t ON t.id = me.team_id AND t.is_active = 1
        JOIN team_members m ON m.team_id = me.team_id
       WHERE me.user_id = ? AND (me.role = 'manager' OR (me.role = 'tl' AND m.role = 'member'))
      UNION
      SELECT m.user_id FROM team_members me
        JOIN teams d ON d.id = me.team_id AND d.kind = 'department' AND d.is_active = 1
        JOIN teams t ON t.parent_id = d.id AND t.is_active = 1
        JOIN team_members m ON m.team_id = t.id
       WHERE me.user_id = ? AND me.role = 'manager')`,
    values: [staff.userId, staff.userId],
  };
}
