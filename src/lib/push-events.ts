import "server-only";
import { db } from "@/lib/db";
import { claimOnce, pushSoon, pushTo, pushToAdmins, pushToOwnerOrAdmins } from "@/lib/push";

// What each staff notification says, and who gets it. Every function here returns at once
// (the sending happens after the response) and never throws, so callers just call them.

type LeadInfo = { id: string; name: string | null; phone: string | null; source: string | null; localities: string | null; bedrooms: number | null; assigned_to: string | null };

const SOURCE: Record<string, string> = { website: "Website", whatsapp: "WhatsApp", facebook: "Facebook", import: "Import", partner: "Partner", manual: "Added by staff" };

async function lead(clientId: string) {
  return db.one<LeadInfo>("SELECT id, name, phone, source, localities, bedrooms, assigned_to FROM clients WHERE id = ? AND deleted_at IS NULL", [clientId]);
}

function leadLine(c: LeadInfo) {
  const src = c.source ? (SOURCE[c.source] ?? c.source.replace(/_/g, " ")) : null;
  return [src && `From ${src}`, c.bedrooms ? `${c.bedrooms} BHK` : null, c.localities?.split(/[,;/]/)[0]?.trim() || null].filter(Boolean).join(" · ") || "Open the lead to see the details.";
}

/** A new (or reopened) lead: to its owner, or the admins when nobody owns it yet. */
export function notifyNewLead(clientId: string) {
  pushSoon(async () => {
    const c = await lead(clientId);
    if (!c) return;
    await pushToOwnerOrAdmins(c.assigned_to, "lead_new", {
      title: `New lead: ${c.name || "No name"}`,
      body: c.assigned_to ? leadLine(c) : `${leadLine(c)} · not assigned yet`,
      url: `/admin/clients/${c.id}`,
      tag: `lead:${c.id}`,
    });
  });
}

/** A lead given to someone (manually, in bulk, by a rule or a journey). Not to whoever did it. */
export function notifyLeadAssigned(clientId: string, toUserId: string | null | undefined, byUserId?: string | null) {
  if (!toUserId || toUserId === byUserId) return;
  pushSoon(async () => {
    const c = await lead(clientId);
    if (!c || c.assigned_to !== toUserId) return;
    const by = byUserId ? await db.one<{ name: string | null }>("SELECT name FROM users WHERE id = ?", [byUserId]) : null;
    await pushTo([toUserId], "lead_assigned", {
      title: `Lead for you: ${c.name || "No name"}`,
      body: `${by?.name ? `${by.name} gave you this lead. ` : ""}${leadLine(c)}`,
      url: `/admin/clients/${c.id}`,
      tag: `lead:${c.id}`,
    });
  });
}

/** A lead offered to several people: the first to take it gets it (Leads → Claims). */
export function notifyLeadOffer(clientId: string, userIds: string[], minutes: number) {
  pushSoon(async () => {
    const c = await lead(clientId);
    if (!c) return;
    await pushTo(userIds, "lead_new", {
      title: `New lead to take: ${c.name?.split(/\s+/)[0] || "No name"}`,
      body: `${leadLine(c)} · first to take it gets it (${minutes} min)`,
      url: "/admin/claims",
      tag: `offer:${c.id}`,
    });
  });
}

/** Several leads given to someone at once (bulk assign): one notification. */
export function notifyLeadsAssigned(toUserId: string, count: number, byUserId?: string | null) {
  if (!count || toUserId === byUserId) return;
  pushSoon(async () => {
    const by = byUserId ? await db.one<{ name: string | null }>("SELECT name FROM users WHERE id = ?", [byUserId]) : null;
    await pushTo([toUserId], "lead_assigned", {
      title: `${count} lead${count === 1 ? "" : "s"} for you`,
      body: `${by?.name ?? "An admin"} gave you ${count === 1 ? "a lead" : `${count} leads`}. Open Leads to see them.`,
      url: "/admin/clients",
      tag: "leads-bulk",
    });
  });
}

/** An existing lead enquired about a property. */
export function notifyEnquiry(clientId: string, propertyId: string | null) {
  pushSoon(async () => {
    const c = await lead(clientId);
    if (!c) return;
    const p = propertyId ? await db.one<{ reference_no: string; title: string }>("SELECT reference_no, title FROM properties WHERE id = ?", [propertyId]) : null;
    await pushToOwnerOrAdmins(c.assigned_to, "enquiry_new", {
      title: `New enquiry: ${c.name || "No name"}`,
      body: p ? `Asked about ${p.reference_no} · ${p.title}` : "Asked about a property.",
      url: `/admin/clients/${c.id}`,
      tag: `lead:${c.id}`,
    });
  });
}

/** A customer wrote on WhatsApp: to the chat's agent, or the admins when nobody has the chat. */
export function notifyChatMessage(phone: string, preview: string) {
  pushSoon(async () => {
    const conv = await db.one<{ assigned_to: string | null; profile_name: string | null; lead_name: string | null }>(
      `SELECT w.assigned_to, w.profile_name, c.name AS lead_name FROM wa_conversations w LEFT JOIN clients c ON c.id = w.client_id WHERE w.phone = ?`,
      [phone],
    );
    if (!conv) return;
    const who = conv.lead_name || conv.profile_name || `+${phone}`;
    await pushToOwnerOrAdmins(conv.assigned_to, "chat_message", {
      title: who,
      body: preview || "New WhatsApp message",
      url: `/admin/chats?c=${phone}`,
      tag: `chat:${phone}`,
    });
  });
}

export function notifyAdmins(event: "submission" | "change_request" | "audit_done" | "approval_waiting", title: string, body: string, url: string, tag?: string) {
  pushSoon(() => pushToAdmins(event, { title, body, url, tag }));
}

// ---------------------------------------------------------------------------
// Timed: reminders, follow-ups and site visits (from the every-minute cron).
// ---------------------------------------------------------------------------

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

/**
 * Sends what's due: reminders and follow-ups at their time (up to 2 hours late, so a first run
 * doesn't ring for old ones), visits from an hour before. Each one once (push_sent).
 */
export async function processTimedPush() {
  const reminders = await db.all<{ id: string; remind_at: string; message: string | null; user_id: string | null; client_id: string | null; name: string | null; owner: string | null }>(
    `SELECT r.id, r.remind_at, r.message, r.user_id, r.client_id, c.name, c.assigned_to AS owner
       FROM lead_reminders r LEFT JOIN clients c ON c.id = r.client_id
      WHERE r.done_at IS NULL AND r.remind_at <= UTC_TIMESTAMP(3) AND r.remind_at > UTC_TIMESTAMP(3) - INTERVAL 2 HOUR
        AND (c.id IS NULL OR c.deleted_at IS NULL)
      LIMIT 200`,
  );
  for (const r of reminders) {
    if (!(await claimOnce(`rem:${r.id}:${new Date(r.remind_at).getTime()}`))) continue;
    await pushToOwnerOrAdmins(r.user_id ?? r.owner, "reminder_due", {
      title: r.name ? `Reminder: ${r.name}` : "Reminder",
      body: r.message?.trim() || "Time for your follow-up.",
      url: r.client_id ? `/admin/clients/${r.client_id}` : "/admin/reminders",
      tag: `rem:${r.id}`,
    });
  }

  const followUps = await db.all<{ id: string; name: string | null; next_follow_up: string; assigned_to: string | null }>(
    `SELECT id, name, next_follow_up, assigned_to FROM clients
      WHERE deleted_at IS NULL AND status NOT IN ('won', 'lost')
        AND next_follow_up <= UTC_TIMESTAMP(3) AND next_follow_up > UTC_TIMESTAMP(3) - INTERVAL 2 HOUR
      LIMIT 200`,
  );
  for (const c of followUps) {
    if (!(await claimOnce(`fu:${c.id}:${new Date(c.next_follow_up).getTime()}`))) continue;
    await pushToOwnerOrAdmins(c.assigned_to, "reminder_due", {
      title: `Follow up: ${c.name || "No name"}`,
      body: `Planned for ${fmtTime(c.next_follow_up)}.`,
      url: `/admin/clients/${c.id}`,
      tag: `fu:${c.id}`,
    });
  }

  const visits = await db.all<{ id: string; scheduled_at: string; status: string; assigned_to: string | null; client_id: string; name: string | null; reference_no: string | null; locality: string | null }>(
    `SELECT v.id, v.scheduled_at, v.status, v.assigned_to, v.client_id, c.name, p.reference_no, p.locality
       FROM lead_visits v JOIN clients c ON c.id = v.client_id AND c.deleted_at IS NULL
       LEFT JOIN properties p ON p.id = v.property_id
      WHERE v.status IN ('requested', 'confirmed') AND v.scheduled_at > UTC_TIMESTAMP(3) AND v.scheduled_at <= UTC_TIMESTAMP(3) + INTERVAL 60 MINUTE
      LIMIT 200`,
  );
  for (const v of visits) {
    if (!(await claimOnce(`visit:${v.id}:${new Date(v.scheduled_at).getTime()}`))) continue;
    await pushToOwnerOrAdmins(v.assigned_to, "visit_soon", {
      title: `Site visit at ${fmtTime(v.scheduled_at)}: ${v.name || "No name"}`,
      body: [v.reference_no, v.locality, v.status === "requested" ? "not confirmed yet" : null].filter(Boolean).join(" · ") || "Open the visit for the details.",
      url: `/admin/clients/${v.client_id}`,
      tag: `visit:${v.id}`,
    });
  }

  await db.run("DELETE FROM push_sent WHERE created_at < UTC_TIMESTAMP(3) - INTERVAL 7 DAY");
}
