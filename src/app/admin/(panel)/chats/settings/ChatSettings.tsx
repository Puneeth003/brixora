"use client";

import { useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import { deleteQuickReply, saveChatSettings, saveQuickReply } from "@/app/admin/chat-actions";
import type { InboxSettings } from "@/lib/wa-inbox";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TIMES = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2);
  const m = i % 2 ? "30" : "00";
  const value = `${String(h).padStart(2, "0")}:${m}`;
  const label = `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
  return { value, label };
});

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-start gap-3 text-left">
      <span className={`mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? "bg-emerald-500" : "bg-[var(--s-border-strong)]"}`}>
        <span className={`size-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`} />
      </span>
      <span>
        <span className="block text-sm font-bold text-[var(--s-text)]">{label}</span>
        {hint && <span className="block text-xs text-[var(--s-muted)]">{hint}</span>}
      </span>
    </button>
  );
}

const area = "w-full rounded-xl bg-[var(--s-seg)] px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]";
const card = "rounded-3xl bg-white p-6 ring-1 ring-[var(--s-border)]";

export function ChatSettingsForm({ initial }: { initial: InboxSettings }) {
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof InboxSettings>(k: K, v: InboxSettings[K]) => {
    setMsg(null);
    setS((x) => ({ ...x, [k]: v }));
  };

  const save = () =>
    start(async () => {
      const r = await saveChatSettings(s);
      setMsg(r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error });
    });

  return (
    <div className="space-y-6">
      <section className={card}>
        <h2 className="mb-1 text-lg font-extrabold">Welcome message</h2>
        <p className="mb-4 text-sm text-[var(--s-muted)]">Sent automatically the first time a number messages you. {"{name}"} becomes their first name.</p>
        <Toggle on={s.welcomeOn} onChange={(v) => set("welcomeOn", v)} label="Send a welcome message" />
        {s.welcomeOn && <textarea rows={3} value={s.welcome} onChange={(e) => set("welcome", e.target.value)} className={`${area} mt-3`} maxLength={1000} />}
      </section>

      <section className={card}>
        <h2 className="mb-1 text-lg font-extrabold">Business hours & away message</h2>
        <p className="mb-4 text-sm text-[var(--s-muted)]">Outside these hours (India time) customers get the away message, at most once every 12 hours per chat.</p>
        <Toggle on={s.awayOn} onChange={(v) => set("awayOn", v)} label="Send an away message outside business hours" />
        <div className="mt-4 flex flex-wrap gap-1.5">
          {DAYS.map((d, i) => {
            const on = s.days.includes(i);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => set("days", on ? s.days.filter((x) => x !== i) : [...s.days, i].sort())}
                className={`rounded-xl px-3 py-2 text-sm font-bold ${on ? "bg-[var(--s-text)] text-white" : "bg-[var(--s-seg)] text-[var(--s-muted)]"}`}
              >
                {d}
              </button>
            );
          })}
        </div>
        <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
          <Dropdown label="Opens" variant="field" value={s.from} onChange={(v) => set("from", v)} options={TIMES} searchable />
          <Dropdown label="Closes" variant="field" value={s.to} onChange={(v) => set("to", v)} options={TIMES} searchable />
        </div>
        {s.awayOn && <textarea rows={3} value={s.away} onChange={(e) => set("away", e.target.value)} className={`${area} mt-3`} maxLength={1000} />}
      </section>

      <section className={card}>
        <h2 className="mb-1 text-lg font-extrabold">Keyword auto-replies</h2>
        <p className="mb-4 text-sm text-[var(--s-muted)]">When a message contains a keyword (or is exactly it), the reply goes out at once. The first match wins. Example: “price list”, “location”, “brochure”.</p>
        <div className="space-y-3">
          {s.keywords.map((k, i) => (
            <div key={i} className="rounded-2xl bg-[var(--s-seg)] p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <input
                  value={k.keyword}
                  onChange={(e) => set("keywords", s.keywords.map((x, j) => (j === i ? { ...x, keyword: e.target.value } : x)))}
                  placeholder="Keyword"
                  maxLength={60}
                  className="min-w-0 flex-1 rounded-xl bg-white px-3 py-2 text-sm font-semibold outline-none focus:ring-2 focus:ring-[var(--brand)]"
                />
                <div className="w-44">
                  <Dropdown
                    label="Match"
                    variant="field"
                    value={k.exact ? "exact" : "contains"}
                    onChange={(v) => set("keywords", s.keywords.map((x, j) => (j === i ? { ...x, exact: v === "exact" } : x)))}
                    options={[
                      { value: "contains", label: "Message contains it" },
                      { value: "exact", label: "Message is exactly it" },
                    ]}
                  />
                </div>
                <button type="button" onClick={() => set("keywords", s.keywords.filter((_, j) => j !== i))} className="rounded-xl px-2 py-2 text-sm font-bold text-red-600 hover:bg-red-50">
                  Remove
                </button>
              </div>
              <textarea
                rows={2}
                value={k.reply}
                onChange={(e) => set("keywords", s.keywords.map((x, j) => (j === i ? { ...x, reply: e.target.value } : x)))}
                placeholder="Reply"
                maxLength={1000}
                className="w-full rounded-xl bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]"
              />
            </div>
          ))}
          <button type="button" onClick={() => set("keywords", [...s.keywords, { keyword: "", reply: "", exact: false }])} className="btn-secondary text-sm">
            + Add keyword
          </button>
        </div>
      </section>

      <section className={`${card} space-y-4`}>
        <h2 className="text-lg font-extrabold">Leads and chats</h2>
        <Toggle on={s.createLeads} onChange={(v) => set("createLeads", v)} label="New WhatsApp numbers become leads" hint="Source “WhatsApp”, assigned by your lead routing rules. The chat follows the lead's agent." />
        <Toggle on={s.reopenOnReply} onChange={(v) => set("reopenOnReply", v)} label="Reopen resolved chats when the customer writes again" />
      </section>

      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={pending} className="btn-primary">
          {pending ? "Saving…" : "Save settings"}
        </button>
        {msg && <p className={`text-sm font-semibold ${msg.ok ? "text-emerald-700" : "text-[var(--s-late)]"}`}>{msg.text}</p>}
      </div>
    </div>
  );
}

type Quick = { id: number; shortcut: string; body: string };

export function QuickReplies({ initial }: { initial: Quick[] }) {
  const [editing, setEditing] = useState<Quick | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [confirm, dialog] = useConfirm();

  const save = () =>
    start(async () => {
      if (!editing) return;
      const r = await saveQuickReply(editing.id || null, editing.shortcut, editing.body);
      if (r.ok) {
        setEditing(null);
        setError("");
      } else setError(r.error);
    });

  return (
    <section className={`${card} h-fit`}>
      {dialog}
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold">Quick replies</h2>
        <button type="button" onClick={() => setEditing({ id: 0, shortcut: "", body: "" })} className="btn-secondary !px-3 !py-1.5 text-sm">
          + New
        </button>
      </div>
      <p className="mb-4 text-sm text-[var(--s-muted)]">In a chat, type “/” and the shortcut. {"{name}"} becomes the customer&apos;s first name.</p>

      {editing && (
        <div className="mb-4 space-y-2 rounded-2xl bg-[var(--s-seg)] p-3">
          <div className="flex items-center gap-1 rounded-xl bg-white px-3 py-2 ring-1 ring-[var(--s-border)] focus-within:ring-2 focus-within:ring-[var(--brand)]">
            <span className="font-bold text-emerald-700">/</span>
            <input autoFocus value={editing.shortcut} onChange={(e) => setEditing({ ...editing, shortcut: e.target.value })} placeholder="shortcut" maxLength={40} className="min-w-0 flex-1 text-sm font-semibold outline-none" />
          </div>
          <textarea rows={4} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} placeholder="The message" className="w-full rounded-xl bg-white px-3 py-2 text-sm outline-none ring-1 ring-[var(--s-border)] focus:ring-2 focus:ring-[var(--brand)]" />
          {error && <p className="text-sm font-semibold text-[var(--s-late)]">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={pending} className="btn-primary !py-2 text-sm">
              {pending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setError("");
              }}
              className="btn-secondary !py-2 text-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <ul className="divide-y divide-[var(--s-border)]">
        {initial.map((q) => (
          <li key={q.id} className="flex items-start gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-emerald-700">/{q.shortcut}</p>
              <p className="line-clamp-2 text-sm text-[var(--s-text-2)]">{q.body}</p>
            </div>
            <button type="button" onClick={() => setEditing(q)} className="text-xs font-bold text-[var(--brand)] hover:underline">
              Edit
            </button>
            <button
              type="button"
              onClick={async () => {
                if (await confirm({ title: `Delete /${q.shortcut}?`, confirmLabel: "Delete", danger: true })) start(async () => void (await deleteQuickReply(q.id)));
              }}
              className="text-xs font-bold text-red-600 hover:underline"
            >
              Delete
            </button>
          </li>
        ))}
        {!initial.length && <li className="py-3 text-sm text-[var(--s-muted)]">No quick replies yet.</li>}
      </ul>
    </section>
  );
}
