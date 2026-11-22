import "server-only";
import { db } from "./db";
import type { Staff } from "./auth";

/**
 * Private files of a property (original photos, visit photos, documents): admins see
 * all of them; other staff only those of a property they are (or were) sent to visit:
 * a scheduled or completed visit assigned to them now. A cancelled visit, or one handed
 * to someone else, no longer counts. Channel partners never see them.
 */
export async function canSeePropertyFiles(staff: Pick<Staff, "role" | "userId" | "isPartner">, propertyId: string) {
  if (staff.role === "admin") return true;
  if (staff.isPartner) return false;
  return (
    (await db.count(
      "SELECT COUNT(*) FROM site_verifications WHERE property_id = ? AND assigned_to = ? AND status IN ('scheduled', 'completed')",
      [propertyId, staff.userId],
    )) > 0
  );
}
