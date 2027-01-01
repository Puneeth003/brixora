import type { Metadata } from "next";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { offEvents, PUSH_EVENTS, vapidPublicKey } from "@/lib/push";
import { PageHeader } from "@/components/admin/ui";
import { NotificationSettings } from "./NotificationSettings";

export const metadata: Metadata = { title: "Notifications" };

// Every staff member's own page: their devices and which events ring. Not in permissions.ts,
// so every staff member can open it (partners are sent to their portal by requireStaff).
export default async function NotificationsPage() {
  const staff = await requireStaff();
  const [off, devices] = await Promise.all([
    offEvents(staff.userId),
    db.all<{ id: string; device: string | null; endpoint_key: string; created_at: string; last_sent_at: string | null; last_error: string | null }>(
      "SELECT id, device, endpoint_key, created_at, last_sent_at, last_error FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC",
      [staff.userId],
    ),
  ]);
  const events = PUSH_EVENTS.filter((e) => !e.adminOnly || staff.role === "admin").map((e) => ({ ...e, on: !off.includes(e.key) }));

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Notifications"
        description="Get your new leads, WhatsApp messages, reminders and site visits as notifications on your phone and computer, with the notification sound, even when Brixora is closed."
      />
      <NotificationSettings
        publicKey={vapidPublicKey()}
        events={events}
        devices={devices.map((d) => ({
          id: d.id,
          device: d.device,
          endpointKey: d.endpoint_key,
          createdAt: new Date(d.created_at).toISOString(),
          lastSentAt: d.last_sent_at ? new Date(d.last_sent_at).toISOString() : null,
          lastError: d.last_error,
        }))}
      />
    </div>
  );
}
