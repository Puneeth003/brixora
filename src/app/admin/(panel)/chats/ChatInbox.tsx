"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import {
  addChatNote,
  assignChat,
  createLeadFromChat,
  loadChatTemplates,
  markChatRead,
  markChatUnread,
  openChatFor,
  searchChatContacts,
  sendChatAttachment,
  sendChatMessage,
  sendChatTemplateAction,
  setChatLabels,
  setChatOptOut,
  setChatStatus,
  toggleChatStar,
  type ChatTemplate,
  uploadChatHeaderMedia,
} from "@/app/admin/chat-actions";
import { MediaUpload } from "@/components/admin/MediaUpload";
import { greetName } from "@/lib/names";
import type { ChatFilter, ChatListRow, Conversation, ThreadItem } from "@/lib/wa-inbox";

// WhatsApp live chat: chat list | conversation | contact panel (AiSensy / WATI style).
// The page re-renders every few seconds (router.refresh) so new messages and ticks show up.

export type ChatLead = {
  id: string;
  name: string;
  email: string | null;
  type: string;
  stage: string;
  temperature: string | null;
  source: string;
  budget: string | null;
  localities: string | null;
  bedrooms: number | null;
  agent: string | null;
  property: string | null;
  followUp: string | null;
  createdAt: string;
  deleted: boolean;
  tags: { label: string; color: string }[];
};

type Active = {
  phone: string;
  conv: Conversation | null;
  items: ThreadItem[];
  lead: ChatLead | null;
  optedOut: boolean;
  windowOpen: boolean;
  windowEndsAt: string | null;
};

type Counts = Record<"total" | "unread" | "open" | "pending" | "resolved" | "mine" | "unassigned" | "starred" | "live", number>;

type Props = {
  me: { id: string; role: "admin" | "agent" };
  now: number;
  filter: ChatFilter;
  q: string;
  label: string;
  assignee: string;
  list: ChatListRow[];
  counts: Counts;
  staff: { id: string; name: string }[];
  labels: string[];
  quickReplies: { id: number; shortcut: string; body: string }[];
  active: Active | null;
};

const TZ = "Asia/Kolkata";
const POLL_MS = 5000;

function displayPhone(p: string) {
  return p.length === 12 && p.startsWith("91") ? `+91 ${p.slice(2, 7)} ${p.slice(7)}` : `+${p}`;
}
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit" });

function listTime(iso: string | null, now: number) {
  if (!iso) return "";
  const d = new Date(iso);
  if (dayKey(iso) === dayKey(new Date(now).toISOString())) return clock(iso);
  if (now - d.getTime() < 6 * 86_400_000) return d.toLocaleDateString("en-IN", { timeZone: TZ, weekday: "short" });
  return d.toLocaleDateString("en-IN", { timeZone: TZ, day: "numeric", month: "short" });
}

function dayLabel(iso: string, now: number) {
  const k = dayKey(iso);
  if (k === dayKey(new Date(now).toISOString())) return "Today";
  if (k === dayKey(new Date(now - 86_400_000).toISOString())) return "Yesterday";
  return new Date(iso).toLocaleDateString("en-IN", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

function initials(name: string) {
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, "").trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "#";
}

const AVATAR = ["#0ea5e9", "#10b981", "#f59e0b", "#8b5cf6", "#ef4444", "#14b8a6", "#ec4899", "#6366f1"];
const avatarColor = (seed: string) => AVATAR[[...seed].reduce((a, ch) => a + ch.charCodeAt(0), 0) % AVATAR.length];

function Avatar({ name, seed, size = 40 }: { name: string; seed: string; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full font-bold text-white" style={{ width: size, height: size, background: avatarColor(seed), fontSize: size / 2.8 }} aria-hidden>
      {initials(name)}
    </span>
  );
}

const STATUS_DOT: Record<string, string> = { open: "#10b981", pending: "#f59e0b", resolved: "#94a3b8" };

export function ChatInbox(props: Props) {
  const { active } = props;
  const router = useRouter();

  // Live updates: re-render from the server every few seconds while the tab is visible.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [router]);

  return (
    <div className="relative flex h-[calc(100dvh-11rem)] min-h-[560px] overflow-hidden rounded-3xl bg-white ring-1 ring-[var(--s-border)]">
      <ChatList {...props} />
      {active ? (
        <ThreadPane key={active.phone} {...props} active={active} />
      ) : (
        <div className="hidden flex-1 flex-col items-center justify-center gap-3 bg-[#f6f5f1] p-8 text-center md:flex">
          <span className="grid size-16 place-items-center rounded-full bg-white text-3xl shadow-sm">💬</span>
          <p className="text-lg font-bold text-[var(--s-text)]">WhatsApp live chat</p>
          <p className="max-w-sm text-sm text-[var(--s-muted)]">
            Pick a chat on the left, or start a new one. Customers&apos; replies to broadcasts and website messages arrive here in real time.
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Left: chat list
// ---------------------------------------------------------------------------

function useNav() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };
}

function ChatList({ me, now, filter, q, label, assignee, list, counts, staff, labels, active }: Props) {
  const nav = useNav();
  const [search, setSearch] = useState(q);
  const [newChat, setNewChat] = useState(false);
  const filters: { key: ChatFilter; label: string; count?: number }[] = [
    { key: "all", label: "All", count: counts.total },
    { key: "unread", label: "Unread", count: counts.unread },
    { key: "mine", label: "Mine", count: counts.mine },
    { key: "unassigned", label: "Unassigned", count: counts.unassigned },
    { key: "open", label: "Open", count: counts.open },
    { key: "pending", label: "Pending", count: counts.pending },
    { key: "resolved", label: "Resolved" },
    { key: "starred", label: "★ Starred", count: counts.starred },
    { key: "noreply", label: "Sent, no reply" },
  ];

  return (
    <aside className={`${active ? "hidden md:flex" : "flex"} w-full shrink-0 flex-col border-r border-[var(--s-border)] md:w-[340px]`}>
      <div className="space-y-3 border-b border-[var(--s-border)] p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-extrabold text-[var(--s-text)]">Chats</h1>
            <p className="text-xs font-semibold text-[var(--s-muted)]">
              <span className="mr-1 inline-block size-2 rounded-full bg-emerald-500 align-middle" />
              {counts.live} in the 24-hour reply window
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {me.role === "admin" && (
              <Link href="/admin/chats/settings" className="grid size-9 place-items-center rounded-xl text-[var(--s-muted)] hover:bg-[var(--s-hover)]" title="Quick replies">
                <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
                </svg>
              </Link>
            )}
            <button type="button" onClick={() => setNewChat(true)} className="btn-primary !px-3 !py-2 text-sm">
              + New chat
            </button>
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            nav({ q: search.trim() || null });
          }}
        >
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, number or message"
            className="w-full rounded-xl bg-[var(--s-seg)] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]"
          />
        </form>
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => nav({ f: f.key === "all" ? null : f.key })}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold whitespace-nowrap ${filter === f.key ? "bg-[var(--s-text)] text-white" : "bg-[var(--s-seg)] text-[var(--s-text-2)] hover:bg-[var(--s-hover)]"}`}
            >
              {f.label}
              {f.count ? <span className="ml-1 opacity-70">{f.count}</span> : null}
            </button>
          ))}
        </div>
        {(labels.length > 0 || me.role === "admin") && (
          <div className="grid grid-cols-2 gap-2">
            {labels.length > 0 && (
              <Dropdown
                label="Label"
                variant="field"
                value={label}
                onChange={(v) => nav({ label: v || null })}
                options={[{ value: "", label: "Any label" }, ...labels.map((l) => ({ value: l, label: l }))]}
              />
            )}
            {me.role === "admin" && (
              <Dropdown
                label="Agent"
                variant="field"
                searchable={staff.length > 8}
                value={assignee}
                onChange={(v) => nav({ agent: v || null })}
                options={[{ value: "", label: "Any agent" }, ...staff.map((s) => ({ value: s.id, label: s.name }))]}
              />
            )}
          </div>
        )}
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto">
        {list.length === 0 && (
          <li className="p-8 text-center text-sm text-[var(--s-muted)]">
            {filter === "noreply" ? "Everyone you've messaged has replied, or nothing has been sent yet." : q ? "No chats match your search." : "No chats here yet. Customer messages appear as soon as they write in."}
          </li>
        )}
        {list.map((c) => {
          const name = c.client_name || c.profile_name || displayPhone(c.phone);
          const on = active?.phone === c.phone;
          const live = c.last_inbound_at && now - new Date(c.last_inbound_at).getTime() < 86_400_000;
          return (
            <li key={c.phone}>
              <button
                type="button"
                onClick={() => nav({ c: c.phone })}
                className={`flex w-full items-start gap-3 border-b border-[var(--s-border)] px-4 py-3 text-left transition-colors ${on ? "bg-[var(--s-brand-soft)]" : "hover:bg-[var(--s-hover)]"}`}
              >
                <span className="relative">
                  <Avatar name={name} seed={c.phone} size={42} />
                  {live && <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full bg-emerald-500 ring-2 ring-white" title="Reply window open" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate text-sm ${c.unread ? "font-extrabold" : "font-bold"} text-[var(--s-text)]`}>
                      {c.starred && <span className="mr-1 text-amber-500">★</span>}
                      {name}
                    </span>
                    <span className={`shrink-0 text-[11px] ${c.unread ? "font-bold text-emerald-600" : "text-[var(--s-muted)]"}`}>{listTime(c.last_message_at, now)}</span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className={`truncate text-xs ${c.unread ? "font-semibold text-[var(--s-text)]" : "text-[var(--s-muted)]"}`}>
                      {c.last_direction === "out" && <span className="mr-0.5">↗</span>}
                      {c.last_preview || "No messages yet"}
                    </span>
                    {c.unread > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-bold text-white">{c.unread}</span>}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--s-muted)]">
                    {c.status && (
                      <span className="inline-flex items-center gap-1 font-semibold capitalize">
                        <span className="size-1.5 rounded-full" style={{ background: STATUS_DOT[c.status] }} />
                        {c.status}
                      </span>
                    )}
                    {c.assignee && <span>· {c.assignee}</span>}
                    {!c.client_id && c.status && <span className="rounded bg-amber-50 px-1 font-semibold text-amber-700">Not a lead</span>}
                    {(() => {
                      try {
                        return (JSON.parse(c.labels ?? "[]") as string[]).slice(0, 2).map((l) => (
                          <span key={l} className="rounded bg-[var(--s-seg)] px-1.5 font-semibold text-[var(--s-text-2)]">
                            {l}
                          </span>
                        ));
                      } catch {
                        return null;
                      }
                    })()}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {newChat && <NewChatDialog onClose={() => setNewChat(false)} onOpen={(phone) => nav({ c: phone, f: null, q: null })} />}
    </aside>
  );
}

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`max-h-[90dvh] w-full overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl ${wide ? "max-w-2xl" : "max-w-md"}`}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold text-[var(--s-text)]">{title}</h2>
          <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-full text-[var(--s-muted)] hover:bg-[var(--s-hover)]" aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function NewChatDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (phone: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ name: string; phone: string; status: string }[]>([]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const t = setTimeout(() => {
      searchChatContacts(term).then(setHits, () => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const go = (value: string) =>
    start(async () => {
      setError("");
      const r = await openChatFor(value);
      if (r.ok) {
        onClose();
        onOpen(r.phone);
      } else setError(r.error);
    });

  return (
    <Modal title="New chat" onClose={onClose}>
      <p className="mb-3 text-sm text-[var(--s-muted)]">Search a lead, or type any WhatsApp number. The first message to someone who hasn&apos;t written in the last 24 hours must be an approved template.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go(q);
        }}
        className="space-y-2"
      >
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Name or 98450 12345"
          className="w-full rounded-xl bg-[var(--s-seg)] px-3.5 py-3 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]"
        />
        {error && <p className="text-sm font-semibold text-[var(--s-late)]">{error}</p>}
        {q.trim().length >= 2 && hits.length > 0 && (
          <ul className="divide-y divide-[var(--s-border)] rounded-2xl ring-1 ring-[var(--s-border)]">
            {hits.map((h) => (
              <li key={h.phone}>
                <button type="button" disabled={pending} onClick={() => go(h.phone)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-[var(--s-hover)]">
                  <Avatar name={h.name} seed={h.phone} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{h.name}</span>
                    <span className="block text-xs text-[var(--s-muted)]">{displayPhone(h.phone)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="submit" disabled={pending || !q.trim()} className="btn-primary w-full">
          {pending ? "Opening…" : "Open chat with this number"}
        </button>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Middle: the conversation
// ---------------------------------------------------------------------------

function Ticks({ status }: { status: string }) {
  if (status === "failed") return <span className="font-bold text-red-500" title="Not delivered">!</span>;
  if (status === "queued" || status === "pending" || status === "sending") return <span title="Sending">🕓</span>;
  if (status === "sent") return <span title="Sent">✓</span>;
  if (status === "delivered") return <span title="Delivered">✓✓</span>;
  if (status === "read") return <span className="text-sky-500" title="Read">✓✓</span>;
  return null;
}

function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noreferrer noopener" className="break-all text-sky-700 underline">
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function Media({ m }: { m: ThreadItem }) {
  if (!m.mediaId) return null;
  const src = `/admin/chats-media/${m.mediaId}`;
  if (m.kind === "image" || m.kind === "sticker")
    return (
      <a href={src} target="_blank" rel="noreferrer" className="mb-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={m.body || "Photo"} loading="lazy" className={`rounded-xl object-cover ${m.kind === "sticker" ? "size-32" : "max-h-72 w-full max-w-[280px]"}`} />
      </a>
    );
  if (m.kind === "video") return <video src={src} controls preload="none" className="mb-1 max-h-72 w-full max-w-[280px] rounded-xl bg-black" />;
  if (m.kind === "audio") return <audio src={src} controls preload="none" className="mb-1 w-[250px] max-w-full" />;
  return (
    <a href={`${src}?download=1`} className="mb-1 flex items-center gap-2 rounded-xl bg-black/5 px-3 py-2 text-sm font-semibold hover:bg-black/10">
      <span className="text-xl">📄</span>
      <span className="min-w-0 truncate">{m.mediaName || "Document"}</span>
      <span className="ml-auto text-xs opacity-60">Download</span>
    </a>
  );
}

function Bubble({ m }: { m: ThreadItem }) {
  if (m.direction === "note") {
    return (
      <div className="mx-auto my-1 w-full max-w-[85%] rounded-2xl bg-[#fff6d6] px-4 py-2.5 text-sm shadow-sm ring-1 ring-amber-200">
        <p className="mb-0.5 text-[11px] font-bold tracking-wide text-amber-800 uppercase">Internal note · {m.by ?? "Team"}</p>
        <p className="whitespace-pre-wrap text-[var(--s-text)]">{m.body}</p>
        <p className="mt-1 text-right text-[11px] text-amber-700">{clock(m.at)}</p>
      </div>
    );
  }
  const out = m.direction === "out";
  const tag =
    m.source === "broadcast"
      ? `Broadcast${m.meta?.broadcast ? ` · ${m.meta.broadcast}` : ""}`
      : m.source === "website"
        ? `Website message · ${String(m.meta?.template ?? "")}`
        : m.source === "template"
          ? `Template · ${String(m.meta?.template ?? "")}`
          : m.source === "auto"
            ? "Auto-reply"
            : null;
  if (m.kind === "reaction") {
    return (
      <div className={`flex ${out ? "justify-end" : "justify-start"}`}>
        <span className="rounded-full bg-white px-2.5 py-1 text-xs shadow-sm">
          Reacted {m.body} · {clock(m.at)}
        </span>
      </div>
    );
  }
  const lat = Number(m.meta?.lat);
  const lng = Number(m.meta?.lng);
  const contacts = Array.isArray(m.meta?.contacts) ? (m.meta.contacts as { name: string | null; phone: string | null }[]) : [];
  return (
    <div className={`flex ${out ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[78%] rounded-2xl px-3 py-2 text-sm shadow-sm ${out ? "rounded-tr-md bg-[#d9fdd3]" : "rounded-tl-md bg-white"} ${m.status === "failed" ? "ring-1 ring-red-300" : ""}`}>
        {tag && <p className="mb-1 text-[11px] font-bold text-emerald-800/80">{tag}</p>}
        <Media m={m} />
        {m.kind === "location" && Number.isFinite(lat) && Number.isFinite(lng) && (
          <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" className="mb-1 flex items-center gap-2 rounded-xl bg-black/5 px-3 py-2 font-semibold hover:bg-black/10">
            📍 Open location in Maps
          </a>
        )}
        {contacts.map((c, i) => (
          <p key={i} className="mb-1 rounded-xl bg-black/5 px-3 py-2">
            👤 <b>{c.name || "Contact"}</b> {c.phone && <span className="text-[var(--s-muted)]">{c.phone}</span>}
          </p>
        ))}
        {m.kind === "unsupported" && <p className="italic text-[var(--s-muted)]">This message type can&apos;t be shown here. Open WhatsApp on the phone to see it.</p>}
        {(m.kind === "button" || m.kind === "interactive") && <p className="mb-0.5 text-[11px] font-bold text-sky-700">Tapped a button</p>}
        {m.body && m.kind !== "location" && m.kind !== "contacts" && (
          <p className="break-words whitespace-pre-wrap text-[var(--s-text)]">
            <Linkify text={m.body} />
          </p>
        )}
        {m.kind === "location" && m.body && <p className="text-xs text-[var(--s-muted)]">{m.body}</p>}
        <p className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] text-[var(--s-muted)]">
          {out && m.by && <span>{m.by} ·</span>}
          {clock(m.at)}
          {out && <Ticks status={m.status} />}
        </p>
        {m.status === "failed" && m.error && <p className="mt-1 text-xs font-semibold text-red-600">{m.error}</p>}
      </div>
    </div>
  );
}

function ThreadPane({ me, now, staff, labels, quickReplies, active }: Props & { active: Active }) {
  const router = useRouter();
  const nav = useNav();
  const { phone, conv, items, lead } = active;
  const name = lead?.name || conv?.profile_name || displayPhone(phone);
  const [panel, setPanel] = useState(true);
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [showTemplates, setShowTemplates] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  // Opening a chat (and every new message while it's open) marks it read.
  const unread = conv?.unread ?? 0;
  useEffect(() => {
    if (unread > 0) void markChatRead(phone);
  }, [phone, unread]);

  // Stay at the bottom when new messages arrive, unless the person scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (lastCount.current === 0 || (items.length > lastCount.current && nearBottom)) el.scrollTop = el.scrollHeight;
    lastCount.current = items.length;
  }, [items.length]);

  // "/" opens the quick replies that match what follows it.
  const slash = mode === "reply" && text.startsWith("/") ? text.slice(1).toLowerCase() : null;
  const matches = useMemo(() => (slash === null ? [] : quickReplies.filter((r) => r.shortcut.includes(slash) || r.body.toLowerCase().includes(slash)).slice(0, 6)), [slash, quickReplies]);
  const fill = (body: string) => setText(body.replace(/\{name\}/gi, greetName(name)));

  const windowLeft = active.windowEndsAt ? new Date(active.windowEndsAt).getTime() - now : 0;
  const canType = mode === "note" || (active.windowOpen && !active.optedOut);

  const send = () =>
    start(async () => {
      setError("");
      let r: { ok: boolean; error?: string };
      if (mode === "note") r = await addChatNote(phone, text);
      else if (file) {
        const fd = new FormData();
        fd.set("phone", phone);
        fd.set("file", file);
        fd.set("caption", text);
        r = await sendChatAttachment(fd);
      } else r = await sendChatMessage(phone, text);
      if (r.ok) {
        setText("");
        setFile(null);
        if (fileRef.current) fileRef.current.value = "";
        lastCount.current = 0;
        router.refresh();
      } else setError(r.error ?? "Couldn't send.");
    });

  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="flex items-center gap-3 border-b border-[var(--s-border)] px-4 py-2.5">
          <button type="button" onClick={() => nav({ c: null })} className="grid size-8 place-items-center rounded-full hover:bg-[var(--s-hover)] md:hidden" aria-label="Back to chats">
            ←
          </button>
          <Avatar name={name} seed={phone} size={38} />
          <button type="button" onClick={() => setPanel((p) => !p)} className="min-w-0 flex-1 text-left">
            <span className="block truncate text-sm font-extrabold text-[var(--s-text)]">{name}</span>
            <span className="block truncate text-xs text-[var(--s-muted)]">
              {displayPhone(phone)}
              {active.windowOpen ? (
                <span className="ml-2 font-semibold text-emerald-600">● Reply window: {Math.max(1, Math.round(windowLeft / 3_600_000))} h left</span>
              ) : (
                <span className="ml-2 font-semibold text-amber-600">● Window closed: templates only</span>
              )}
            </span>
          </button>
          <div className="hidden w-36 lg:block">
            <Dropdown
              label="Status"
              variant="field"
              value={conv?.status ?? "open"}
              onChange={(v) => start(async () => void (await setChatStatus(phone, v)))}
              options={[
                { value: "open", label: "🟢 Open" },
                { value: "pending", label: "🟡 Pending" },
                { value: "resolved", label: "✔ Resolved" },
              ]}
            />
          </div>
          <div className="hidden w-44 xl:block">
            <Dropdown
              label="Assigned to"
              variant="field"
              searchable={staff.length > 8}
              value={conv?.assigned_to ?? ""}
              onChange={(v) =>
                start(async () => {
                  const r = await assignChat(phone, v);
                  if (!r.ok) setError(r.error);
                })
              }
              options={[
                { value: "", label: "Unassigned" },
                ...(me.role === "admin" ? staff : staff.filter((s) => s.id === me.id || s.id === conv?.assigned_to)).map((s) => ({ value: s.id, label: s.id === me.id ? `${s.name} (me)` : s.name })),
              ]}
            />
          </div>
          <button
            type="button"
            title={conv?.starred ? "Unstar" : "Star"}
            onClick={() => start(async () => void (await toggleChatStar(phone)))}
            className={`grid size-9 place-items-center rounded-xl text-lg hover:bg-[var(--s-hover)] ${conv?.starred ? "text-amber-500" : "text-[var(--s-muted)]"}`}
          >
            {conv?.starred ? "★" : "☆"}
          </button>
          <a href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer" title="Open in WhatsApp" className="grid size-9 place-items-center rounded-xl text-emerald-600 hover:bg-[var(--s-hover)]">
            <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
              <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z" />
            </svg>
          </a>
          <button type="button" onClick={() => setPanel((p) => !p)} title="Contact details" className={`grid size-9 place-items-center rounded-xl hover:bg-[var(--s-hover)] ${panel ? "text-[var(--brand)]" : "text-[var(--s-muted)]"}`}>
            ⓘ
          </button>
        </header>

        {/* Messages */}
        <div ref={scrollRef} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-[#efeae2] px-4 py-4 md:px-8">
          {items.length === 0 && <p className="mx-auto mt-10 max-w-xs rounded-2xl bg-white/80 p-4 text-center text-sm text-[var(--s-muted)]">No messages with this number yet. Send a template to start the conversation.</p>}
          {items.map((m, i) => {
            const sep = i === 0 || dayKey(m.at) !== dayKey(items[i - 1].at);
            return (
              <div key={m.id}>
                {sep && (
                  <div className="my-3 flex justify-center">
                    <span className="rounded-lg bg-white/90 px-3 py-1 text-[11px] font-bold text-[var(--s-muted)] shadow-sm">{dayLabel(m.at, now)}</span>
                  </div>
                )}
                <Bubble m={m} />
              </div>
            );
          })}
        </div>

        {/* Composer */}
        <div className="border-t border-[var(--s-border)] bg-white p-3">
          <div className="mb-2 flex items-center gap-1">
            {(["reply", "note"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setMode(k);
                  setError("");
                }}
                className={`rounded-lg px-3 py-1 text-xs font-bold ${mode === k ? (k === "note" ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900") : "text-[var(--s-muted)] hover:bg-[var(--s-hover)]"}`}
              >
                {k === "reply" ? "Reply" : "Internal note"}
              </button>
            ))}
            <span className="ml-auto text-[11px] text-[var(--s-muted)]">{mode === "reply" ? "Type / for quick replies · Enter to send, Shift+Enter for a new line" : "Only your team sees notes"}</span>
          </div>

          {active.optedOut && mode === "reply" ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
              <span>This number opted out (replied STOP). Messages to them are blocked.</span>
            </div>
          ) : !canType ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
              <span>
                {(() => {
                  // A template went out after their last message: say it's waiting on their reply.
                  const lastIn = active.items.findLast((m) => m.direction === "in");
                  const sentAfter = active.items.findLast((m) => m.direction === "out" && m.status !== "failed" && (!lastIn || m.at > lastIn.at));
                  if (sentAfter) {
                    const seen = sentAfter.status === "read" ? "read" : sentAfter.status === "delivered" ? "delivered" : "sent";
                    return (
                      <>
                        <strong>Your message was {seen} ({dayLabel(sentAfter.at, now).replace(/^(Today|Yesterday)$/, (w) => w.toLowerCase())}, {clock(sentAfter.at)}).</strong> The chat opens for typing as soon as they reply. That&apos;s
                        WhatsApp&apos;s rule: a template doesn&apos;t open the chat, only their reply does. Until then you can send another approved template.
                      </>
                    );
                  }
                  return (
                    <>
                      {conv?.last_inbound_at ? "It's been more than 24 hours since their last message." : "They haven't messaged you yet."} WhatsApp only allows an approved template until they reply.
                    </>
                  );
                })()}
              </span>
              <button type="button" onClick={() => setShowTemplates(true)} className="btn-primary !py-2 text-sm">
                Send template
              </button>
            </div>
          ) : (
            <div className="relative">
              {matches.length > 0 && (
                <ul className="absolute right-0 bottom-full left-0 z-10 mb-2 overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-[var(--s-border)]">
                  {matches.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => fill(r.body)} className="block w-full px-4 py-2.5 text-left hover:bg-[var(--s-hover)]">
                        <span className="text-xs font-bold text-emerald-700">/{r.shortcut}</span>
                        <span className="block truncate text-sm text-[var(--s-text-2)]">{r.body}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {file && (
                <div className="mb-2 flex items-center gap-2 rounded-xl bg-[var(--s-seg)] px-3 py-2 text-sm">
                  📎 <span className="min-w-0 flex-1 truncate font-semibold">{file.name}</span>
                  <span className="text-xs text-[var(--s-muted)]">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
                  <button
                    type="button"
                    onClick={() => {
                      setFile(null);
                      if (fileRef.current) fileRef.current.value = "";
                    }}
                    className="text-xs font-bold text-red-600"
                  >
                    Remove
                  </button>
                </div>
              )}
              <div className={`flex items-end gap-2 rounded-2xl px-2 py-1.5 ring-1 ${mode === "note" ? "bg-[#fffbeb] ring-amber-200" : "bg-[var(--s-seg)] ring-transparent"}`}>
                {mode === "reply" && (
                  <>
                    <input
                      ref={fileRef}
                      type="file"
                      className="hidden"
                      accept="image/jpeg,image/png,video/mp4,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        setError(f && f.size > 9 * 1024 * 1024 ? "Files up to 9 MB." : "");
                        setFile(f && f.size <= 9 * 1024 * 1024 ? f : null);
                      }}
                    />
                    <button type="button" onClick={() => fileRef.current?.click()} title="Attach a photo, video or document" className="grid size-9 shrink-0 place-items-center rounded-xl text-lg text-[var(--s-muted)] hover:bg-white">
                      📎
                    </button>
                    <button type="button" onClick={() => setShowTemplates(true)} title="Send a template" className="grid size-9 shrink-0 place-items-center rounded-xl text-lg text-[var(--s-muted)] hover:bg-white">
                      🗂
                    </button>
                  </>
                )}
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      if (matches.length && slash !== null) fill(matches[0].body);
                      else if ((text.trim() || file) && !pending) send();
                    }
                  }}
                  rows={Math.min(6, Math.max(1, text.split("\n").length))}
                  placeholder={mode === "note" ? "Write a note for your team…" : file ? "Add a caption (optional)" : "Type a message"}
                  className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none"
                />
                <button
                  type="button"
                  disabled={pending || (!text.trim() && !file)}
                  onClick={send}
                  className={`grid size-10 shrink-0 place-items-center rounded-full text-white disabled:opacity-40 ${mode === "note" ? "bg-amber-500" : "bg-emerald-600"}`}
                  aria-label={mode === "note" ? "Save note" : "Send"}
                >
                  {pending ? "…" : "➤"}
                </button>
              </div>
            </div>
          )}
          {error && <p className="mt-2 text-sm font-semibold text-[var(--s-late)]">{error}</p>}
        </div>
      </section>

      {panel && <ContactPanel me={me} active={active} name={name} labels={labels} onClose={() => setPanel(false)} />}
      {showTemplates && <TemplateDialog phone={phone} name={name} onClose={() => setShowTemplates(false)} onSent={() => router.refresh()} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Right: contact panel
// ---------------------------------------------------------------------------

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  if (v === null || v === undefined || v === "") return null;
  return (
    <div className="flex justify-between gap-3 py-1.5 text-sm">
      <span className="shrink-0 text-[var(--s-muted)]">{k}</span>
      <span className="min-w-0 text-right font-semibold break-words text-[var(--s-text)]">{v}</span>
    </div>
  );
}

function parseList(raw: string | null): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function ContactPanel({ me, active, name, labels, onClose }: { me: Props["me"]; active: Active; name: string; labels: string[]; onClose: () => void }) {
  const { phone, conv, lead } = active;
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [leadName, setLeadName] = useState(conv?.profile_name ?? "");
  const [newLabel, setNewLabel] = useState("");
  const [confirm, dialog] = useConfirm();
  const current = parseList(conv?.labels ?? null);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError("");
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
    });

  const addLabel = (l: string) => {
    const v = l.trim();
    if (!v || current.includes(v)) return;
    setNewLabel("");
    run(() => setChatLabels(phone, [...current, v]));
  };

  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-[300px] shrink-0 flex-col overflow-y-auto border-l border-[var(--s-border)] bg-white shadow-xl lg:static lg:shadow-none">
      {dialog}
      <div className="flex items-center justify-between border-b border-[var(--s-border)] px-4 py-3">
        <p className="text-sm font-extrabold">Contact</p>
        <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-full text-[var(--s-muted)] hover:bg-[var(--s-hover)]" aria-label="Close panel">
          ✕
        </button>
      </div>
      <div className="flex flex-col items-center gap-2 border-b border-[var(--s-border)] px-4 py-5 text-center">
        <Avatar name={name} seed={phone} size={64} />
        <p className="font-extrabold text-[var(--s-text)]">{name}</p>
        <p className="text-sm text-[var(--s-muted)]">{displayPhone(phone)}</p>
        {conv?.profile_name && lead && conv.profile_name !== lead.name && <p className="text-xs text-[var(--s-muted)]">On WhatsApp as “{conv.profile_name}”</p>}
        <div className="mt-1 flex gap-2">
          <a href={`tel:+${phone}`} className="admin-chip">
            Call
          </a>
          <a href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer" className="admin-chip">
            WhatsApp
          </a>
          <button type="button" className="admin-chip" onClick={() => run(() => markChatUnread(phone))}>
            Mark unread
          </button>
        </div>
      </div>

      <div className="space-y-5 px-4 py-4">
        {lead ? (
          <section>
            <div className="mb-1 flex items-center justify-between">
              <p className="text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">Lead</p>
              <Link href={`/admin/clients/${lead.id}`} className="text-xs font-bold text-[var(--brand)] hover:underline">
                Open lead →
              </Link>
            </div>
            {lead.deleted && <p className="mb-2 rounded-lg bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">This lead is in the bin.</p>}
            <Row k="Stage" v={lead.stage} />
            <Row k="Type" v={<span className="capitalize">{lead.type}</span>} />
            <Row k="Temperature" v={lead.temperature && <span className="capitalize">{lead.temperature}</span>} />
            <Row k="Budget" v={lead.budget} />
            <Row k="Areas" v={lead.localities} />
            <Row k="BHK" v={lead.bedrooms} />
            <Row k="Enquired" v={lead.property} />
            <Row k="Agent" v={lead.agent ?? "Unassigned"} />
            <Row k="Source" v={<span className="capitalize">{lead.source.replace(/_/g, " ")}</span>} />
            <Row k="Email" v={lead.email} />
            {lead.tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {lead.tags.map((t) => (
                  <span key={t.label} className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ background: t.color }}>
                    {t.label}
                  </span>
                ))}
              </div>
            )}
          </section>
        ) : (
          <section className="rounded-2xl bg-[var(--s-seg)] p-3">
            <p className="text-sm font-bold">Not a lead yet</p>
            <p className="mb-2 text-xs text-[var(--s-muted)]">Add them to Leads (source WhatsApp) to track the deal.</p>
            <input value={leadName} onChange={(e) => setLeadName(e.target.value)} placeholder="Their name" className="mb-2 w-full rounded-xl bg-white px-3 py-2 text-sm outline-none ring-1 ring-[var(--s-border)] focus:ring-2 focus:ring-[var(--brand)]" />
            <button type="button" disabled={pending} onClick={() => run(() => createLeadFromChat(phone, leadName))} className="btn-primary w-full !py-2 text-sm">
              Create lead
            </button>
          </section>
        )}

        <section>
          <p className="mb-2 text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">Chat labels</p>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {current.map((l) => (
              <span key={l} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800">
                {l}
                <button type="button" aria-label={`Remove ${l}`} onClick={() => run(() => setChatLabels(phone, current.filter((x) => x !== l)))} className="opacity-60 hover:opacity-100">
                  ✕
                </button>
              </span>
            ))}
            {!current.length && <span className="text-xs text-[var(--s-muted)]">No labels</span>}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addLabel(newLabel);
            }}
            className="flex gap-2"
          >
            <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} maxLength={30} placeholder="Add a label (e.g. Site visit)" className="min-w-0 flex-1 rounded-xl bg-[var(--s-seg)] px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]" />
            <button type="submit" className="btn-secondary !px-3 !py-2 text-sm">
              Add
            </button>
          </form>
          {labels.filter((l) => !current.includes(l)).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {labels
                .filter((l) => !current.includes(l))
                .slice(0, 8)
                .map((l) => (
                  <button key={l} type="button" onClick={() => addLabel(l)} className="rounded-full bg-[var(--s-seg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--s-text-2)] hover:bg-[var(--s-hover)]">
                    + {l}
                  </button>
                ))}
            </div>
          )}
        </section>

        <section className="lg:hidden">
          <p className="mb-2 text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">Status</p>
          <Dropdown
            label="Status"
            variant="field"
            value={conv?.status ?? "open"}
            onChange={(v) => run(() => setChatStatus(phone, v))}
            options={[
              { value: "open", label: "🟢 Open" },
              { value: "pending", label: "🟡 Pending" },
              { value: "resolved", label: "✔ Resolved" },
            ]}
          />
        </section>

        <section>
          <p className="mb-2 text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">Messaging</p>
          {active.optedOut ? (
            <button
              type="button"
              disabled={pending}
              onClick={async () => {
                if (await confirm({ title: "Opt this number back in?", message: "Only do this if they asked to hear from you again (for example by replying START).", confirmLabel: "Opt in" }))
                  run(() => setChatOptOut(phone, false));
              }}
              className="btn-secondary w-full !py-2 text-sm"
            >
              Opted out · opt back in
            </button>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={async () => {
                if (await confirm({ title: "Block messages to this number?", message: "They won't get broadcasts, website notifications (except essential ones) or chat messages until opted back in.", confirmLabel: "Opt out", danger: true }))
                  run(() => setChatOptOut(phone, true));
              }}
              className="w-full rounded-xl px-3 py-2 text-sm font-bold text-red-600 ring-1 ring-red-200 hover:bg-red-50"
            >
              Opt out (stop messages)
            </button>
          )}
          {me.role === "admin" && <p className="mt-2 text-[11px] text-[var(--s-muted)]">Chat since {conv ? new Date(conv.created_at).toLocaleDateString("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" }) : "—"}</p>}
        </section>
        {error && <p className="text-sm font-semibold text-[var(--s-late)]">{error}</p>}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Template sender (opens or re-opens the chat)
// ---------------------------------------------------------------------------

const vars = (text: string | null) => Array.from(new Set(Array.from((text ?? "").matchAll(/\{\{\s*(\d+)\s*\}\}/g), (m) => Number(m[1])))).sort((a, b) => a - b);

function TemplateDialog({ phone, name, onClose, onSent }: { phone: string; name: string; onClose: () => void; onSent: () => void }) {
  const [templates, setTemplates] = useState<ChatTemplate[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [pick, setPick] = useState("");
  const [body, setBody] = useState<string[]>([]);
  const [header, setHeader] = useState<string[]>([]);
  const [link, setLink] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    loadChatTemplates().then(
      (r) => (r.ok ? setTemplates(r.templates) : setLoadError(r.error)),
      () => setLoadError("Couldn't load templates."),
    );
  }, []);

  const t = templates?.find((x) => `${x.name}|${x.lang}` === pick) ?? null;
  const bodyVars = vars(t?.body ?? null);
  const headerVars = t?.headerFormat === "TEXT" ? vars(t.header) : [];
  const media = t && ["IMAGE", "VIDEO", "DOCUMENT"].includes(t.headerFormat ?? "") ? (t.headerFormat as string).toLowerCase() : null;
  const first = greetName(name, "");

  const choose = (v: string) => {
    setPick(v);
    setError("");
    const next = templates?.find((x) => `${x.name}|${x.lang}` === v);
    // The first variable is usually the name: fill it in.
    setBody(vars(next?.body ?? null).map((_, i) => (i === 0 ? first : "")));
    setHeader(next?.headerFormat === "TEXT" ? vars(next.header).map(() => "") : []);
    setLink("");
    setFileName("");
  };

  const fillText = (text: string, values: string[], keys: number[]) => text.replace(/\{\{\s*(\d+)\s*\}\}/g, (all, n) => values[keys.indexOf(Number(n))] || all);
  const previewText = t ? [t.headerFormat === "TEXT" && t.header ? fillText(t.header, header, headerVars) : null, fillText(t.body, body, bodyVars), t.footer].filter(Boolean).join("\n\n") : "";

  const send = () =>
    start(async () => {
      if (!t) return;
      setError("");
      const r = await sendChatTemplateAction(
        phone,
        { name: t.name, lang: t.lang, body, header, media: media ? { type: media as "image" | "video" | "document", link: link.trim(), filename: media === "document" && fileName ? fileName : undefined } : null },
        previewText,
      );
      if (r.ok) {
        onSent();
        onClose();
      } else setError(r.error);
    });

  return (
    <Modal title="Send a template" onClose={onClose} wide>
      {!templates && !loadError && <p className="text-sm text-[var(--s-muted)]">Loading approved templates…</p>}
      {loadError && <p className="text-sm font-semibold text-[var(--s-late)]">{loadError}</p>}
      {templates && templates.length === 0 && (
        <p className="text-sm text-[var(--s-muted)]">
          No approved templates yet. Create one in <Link href="/admin/templates" className="font-bold text-[var(--brand)] underline">WhatsApp → Templates</Link> and wait for Meta to approve it.
        </p>
      )}
      {templates && templates.length > 0 && (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="space-y-3">
            <Dropdown
              label="Template"
              variant="field"
              searchable={templates.length > 8}
              value={pick}
              placeholder="Choose a template"
              onChange={choose}
              options={templates.map((x) => ({ value: `${x.name}|${x.lang}`, label: x.name.replace(/_/g, " "), hint: `${x.category.toLowerCase()} · ${x.lang}` }))}
            />
            {headerVars.map((n, i) => (
              <label key={`h${n}`} className="block text-sm">
                <span className="mb-1 block font-semibold">Header {`{{${n}}}`}</span>
                <input value={header[i] ?? ""} onChange={(e) => setHeader((h) => h.map((x, j) => (j === i ? e.target.value : x)))} className="w-full rounded-xl bg-[var(--s-seg)] px-3 py-2 outline-none focus:ring-2 focus:ring-[var(--brand)]" />
              </label>
            ))}
            {bodyVars.map((n, i) => (
              <label key={`b${n}`} className="block text-sm">
                <span className="mb-1 block font-semibold">Variable {`{{${n}}}`}</span>
                <input value={body[i] ?? ""} onChange={(e) => setBody((b) => b.map((x, j) => (j === i ? e.target.value : x)))} className="w-full rounded-xl bg-[var(--s-seg)] px-3 py-2 outline-none focus:ring-2 focus:ring-[var(--brand)]" />
              </label>
            ))}
            {media && (
              <div className="space-y-2">
                <MediaUpload
                  kind={media.toUpperCase() as "IMAGE" | "VIDEO" | "DOCUMENT"}
                  upload={uploadChatHeaderMedia}
                  extra={{ phone }}
                  onUploaded={(url, filename) => {
                    setLink(url);
                    setFileName(filename);
                  }}
                />
                <label className="block text-sm">
                  <span className="mb-1 block font-semibold">Or paste a public {media} link</span>
                  <input
                    value={link}
                    onChange={(e) => {
                      setLink(e.target.value);
                      setFileName("");
                    }}
                    placeholder="https://…"
                    className="w-full rounded-xl bg-[var(--s-seg)] px-3 py-2 outline-none focus:ring-2 focus:ring-[var(--brand)]"
                  />
                </label>
                {media === "image" && /^https:\/\/\S+$/.test(link.trim()) && (
                  // eslint-disable-next-line @next/next/no-img-element -- an uploaded or pasted header image
                  <img src={link.trim()} alt="Header image" className="h-24 w-auto max-w-full rounded-xl object-cover" />
                )}
              </div>
            )}
          </div>
          <div className="rounded-2xl bg-[#efeae2] p-4">
            <p className="mb-2 text-[11px] font-bold tracking-wide text-[var(--s-muted)] uppercase">Preview</p>
            {t ? (
              <div className="rounded-2xl rounded-tr-md bg-[#d9fdd3] px-3 py-2 text-sm whitespace-pre-wrap shadow-sm">
                {media && <p className="mb-1 rounded-lg bg-black/10 px-2 py-6 text-center text-xs font-semibold capitalize">{media}</p>}
                {previewText}
                {t.buttons.length > 0 && (
                  <div className="mt-2 space-y-1 border-t border-black/10 pt-2">
                    {t.buttons.map((b) => (
                      <p key={b} className="text-center text-xs font-bold text-sky-700">
                        {b}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-[var(--s-muted)]">Pick a template to see it here.</p>
            )}
          </div>
        </div>
      )}
      {error && <p className="mt-3 text-sm font-semibold text-[var(--s-late)]">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">
          Cancel
        </button>
        <button type="button" disabled={!t || pending} onClick={send} className="btn-primary">
          {pending ? "Sending…" : "Send template"}
        </button>
      </div>
    </Modal>
  );
}
