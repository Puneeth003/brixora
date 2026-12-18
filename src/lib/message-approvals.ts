import "server-only";
import { db } from "./db";
import { logClientActivity } from "./crm";
import { resumeReviewed } from "./automations";
import { notify } from "./whatsapp";

// Automations → Messages to approve (migration 021): messages set to "Review first".
//   journey  a journey's WhatsApp / email step; its run waits on that step (lib/automations)
//   welcome  the thank-you to a new lead (lib/lead-matches, New-lead messages)
// Sending or skipping a journey message lets the journey go on from there.

export type Approval = {
  id: string;
  kind: "journey" | "welcome";
  run_id: string | null;
  step_id: string | null;
  client_id: string | null;
  client_name: string | null;
  owner_name: string | null;
  automation_id: string | null;
  phone: string | null;
  channel: "whatsapp" | "email";
  title: string;
  preview: string;
  payload: string | null;
  created_at: string;
};

// A journey message only counts while its run still waits on that step.
const LIVE = `a.status = 'pending' AND (a.kind <> 'journey' OR (r.status = 'waiting' AND r.step_id = a.step_id))`;

export function pendingApprovals(limit = 200) {
  return db.all<Approval>(
    `SELECT a.id, a.kind, a.run_id, a.step_id, a.client_id, c.name AS client_name, u.name AS owner_name, r.automation_id,
            a.phone, a.channel, a.title, a.preview, a.payload, a.created_at
       FROM message_approvals a
       LEFT JOIN automation_runs r ON r.id = a.run_id
       LEFT JOIN clients c ON c.id = a.client_id
       LEFT JOIN users u ON u.id = c.assigned_to
      WHERE ${LIVE}
      ORDER BY a.created_at LIMIT ${Math.max(1, Math.min(limit, 500))}`,
  );
}

/** For the tab and the sidebar badge; 0 before migration 021. */
export function pendingApprovalCount() {
  return db.count(`SELECT COUNT(*) FROM message_approvals a LEFT JOIN automation_runs r ON r.id = a.run_id WHERE ${LIVE}`).catch(() => 0);
}

/** Send (or skip) one waiting message. */
export async function decideApproval(id: string, actorId: string, send: boolean): Promise<{ ok: boolean; error?: string }> {
  const a = await db.one<Approval>("SELECT * FROM message_approvals WHERE id = ? AND status = 'pending'", [id]);
  if (!a) return { ok: false, error: "This message was already sent or skipped." };
  // Claim it first so two people can't both send it.
  const claimed = await db.run("UPDATE message_approvals SET status = ?, decided_by = ?, decided_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'pending'", [send ? "sent" : "skipped", actorId, id]);
  if (!claimed.affectedRows) return { ok: false, error: "This message was already sent or skipped." };

  let res: { ok: boolean; error?: string };
  if (a.kind === "journey") {
    res = a.run_id && a.step_id ? await resumeReviewed(a.run_id, a.step_id, send) : { ok: false, error: "This journey was deleted." };
  } else if (!send) {
    res = { ok: true };
  } else {
    const params = (() => {
      try {
        const p = JSON.parse(a.payload ?? "{}") as { params?: unknown };
        return Array.isArray(p.params) ? p.params.map(String) : null;
      } catch {
        return null;
      }
    })();
    if (!params || !a.phone) res = { ok: false, error: "This message is incomplete." };
    else {
      const sent = await notify(a.phone, "enquiry_welcome", params);
      res = sent.ok && !sent.suppressed ? { ok: true } : { ok: false, error: sent.suppressed ? "The enquiry_welcome template is switched off (WhatsApp notifications) or the number opted out." : (sent.error ?? "Not sent.") };
      if (res.ok && a.client_id) await logClientActivity({ clientId: a.client_id, type: "whatsapp", body: "Thank-you message sent on WhatsApp (approved).", actorId });
    }
  }
  if (!res.ok) await db.run("UPDATE message_approvals SET status = 'failed', error = ? WHERE id = ?", [(res.error ?? "Failed").slice(0, 500), id]);
  return res;
}
