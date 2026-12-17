import type { Metadata } from "next";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatPrice } from "@/lib/format";
import { stageLabelFor } from "@/lib/lead-stages";
import { clientDesk } from "@/lib/desks";
import { optedOutPhones } from "@/lib/broadcast";
import { nowMs } from "@/lib/time";
import {
  canSeeChat,
  chatCounts,
  chatList,
  parseLabels,
  thread,
  windowOpen,
  WINDOW_MS,
  type ChatFilter,
  type Conversation,
} from "@/lib/wa-inbox";
import { WhatsAppTabs } from "../(whatsapp)/WhatsAppTabs";
import { ChatInbox, type ChatLead } from "./ChatInbox";
import type { Client } from "@/lib/types";

export const metadata: Metadata = { title: "WhatsApp live chat" };

const FILTERS: ChatFilter[] = ["all", "unread", "open", "pending", "resolved", "mine", "unassigned", "starred", "noreply"];

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function ChatsPage({ searchParams }: { searchParams: Search }) {
  const staff = await requireStaff();
  await connection();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const filter = (FILTERS as string[]).includes(one("f")) ? (one("f") as ChatFilter) : "all";
  const q = one("q").trim().slice(0, 60);
  const label = one("label").slice(0, 30);
  const assignee = /^[0-9a-f-]{36}$/i.test(one("agent")) ? one("agent") : "";
  const phone = /^\d{8,15}$/.test(one("c")) ? one("c") : "";
  const now = nowMs();

  const [list, counts, staffRows, labelRows, quick] = await Promise.all([
    chatList(staff, { filter, q, label, assignee }),
    chatCounts(staff, now),
    db.all<{ id: string; name: string | null; email: string | null }>("SELECT id, name, email FROM users WHERE role IN ('admin', 'agent') AND is_active = 1 AND (agent_type IS NULL OR agent_type <> 'broker') ORDER BY name"),
    db.all<{ labels: string }>("SELECT labels FROM wa_conversations WHERE labels IS NOT NULL"),
    db.all<{ id: number; shortcut: string; body: string }>("SELECT id, shortcut, body FROM wa_quick_replies ORDER BY shortcut"),
  ]);
  const allLabels = Array.from(new Set(labelRows.flatMap((r) => parseLabels(r.labels)))).sort();

  let active = null;
  if (phone && (await canSeeChat(staff, phone))) {
    const [conv, items, optedOut] = await Promise.all([
      db.one<Conversation>("SELECT * FROM wa_conversations WHERE phone = ?", [phone]),
      thread(phone),
      optedOutPhones().then((s) => s.has(phone)),
    ]);
    const c = await db.one<Client & { agent_name: string | null; property_ref: string | null; property_title: string | null; property_locality: string | null }>(
      `SELECT c.*, u.name AS agent_name, p.reference_no AS property_ref, p.title AS property_title, p.locality AS property_locality
         FROM clients c LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN properties p ON p.id = c.property_id
        WHERE ${conv?.client_id ? "c.id = ?" : "c.phone = ? AND c.deleted_at IS NULL"}`,
      [conv?.client_id ?? phone],
    );
    let lead: ChatLead | null = null;
    if (c) {
      const tags = await db.all<{ label: string; color: string }>("SELECT t.label, t.color FROM client_tags ct JOIN lead_tags t ON t.id = ct.tag_id WHERE ct.client_id = ? ORDER BY t.position", [c.id]);
      const budget =
        c.budget_min || c.budget_max
          ? [c.budget_min, c.budget_max].filter(Boolean).map((v) => formatPrice(Number(v), c.listing_type ?? undefined)).join(" – ")
          : null;
      lead = {
        id: c.id,
        name: c.name,
        email: c.email,
        type: c.type,
        stage: await stageLabelFor(clientDesk(c), c.status),
        temperature: c.temperature,
        source: c.source,
        budget,
        localities: c.localities,
        bedrooms: c.bedrooms,
        agent: c.agent_name,
        property: c.property_ref ? `${c.property_ref}${c.property_title ? ` · ${c.property_title}` : ""}${c.property_locality ? `, ${c.property_locality}` : ""}` : null,
        followUp: c.next_follow_up,
        createdAt: c.created_at,
        deleted: Boolean(c.deleted_at),
        tags,
      };
    }
    const open = windowOpen(conv?.last_inbound_at, now);
    active = {
      phone,
      conv,
      items,
      lead,
      optedOut,
      windowOpen: open,
      windowEndsAt: open && conv?.last_inbound_at ? new Date(new Date(conv.last_inbound_at).getTime() + WINDOW_MS).toISOString() : null,
    };
  }

  return (
    <>
      {staff.role === "admin" && <WhatsAppTabs />}
      <ChatInbox
        me={{ id: staff.userId, role: staff.role }}
        now={now}
        filter={filter}
        q={q}
        label={label}
        assignee={assignee}
        list={list}
        counts={counts}
        staff={staffRows.map((u) => ({ id: u.id, name: u.name || u.email || "Staff" }))}
        labels={allLabels}
        quickReplies={quick}
        active={active}
      />
    </>
  );
}
