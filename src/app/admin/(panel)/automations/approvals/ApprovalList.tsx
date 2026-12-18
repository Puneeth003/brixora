"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { decideMessage } from "@/app/admin/automation-actions";
import { ChannelIcon } from "@/components/admin/ChannelIcon";
import { displayPhone, formatDateTime } from "@/lib/format";

export type ApprovalItem = {
  id: string;
  kind: "journey" | "welcome";
  channel: "whatsapp" | "email";
  title: string;
  preview: string;
  clientId: string | null;
  clientName: string | null;
  ownerName: string | null;
  automationId: string | null;
  phone: string | null;
  to: string | null;
  createdAt: string;
};

export function ApprovalList({ items }: { items: ApprovalItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [, start] = useTransition();

  const decide = (it: ApprovalItem, send: boolean) => {
    setBusy(it.id);
    start(async () => {
      const r = await decideMessage(it.id, send);
      setNotes((n) => ({ ...n, [it.id]: r.ok ? { ok: true, text: send ? "Sent." : "Skipped." } : { ok: false, text: r.error ?? "Couldn't do that." } }));
      setBusy(null);
      router.refresh();
    });
  };

  if (!items.length && !Object.keys(notes).length)
    return (
      <div className="rounded-3xl bg-white p-8 text-center ring-1 ring-[var(--s-border)]">
        <p className="font-extrabold">Nothing waiting</p>
        <p className="mt-1 text-sm text-[var(--s-muted)]">
          Set a message step to “Review first” in a journey, or the thank-you message in{" "}
          <Link href="/admin/automations/new-leads" className="font-semibold text-[var(--brand)]">
            New-lead messages
          </Link>
          , and it waits here before going out.
        </p>
      </div>
    );

  return (
    <div className="grid gap-3">
      {Object.entries(notes)
        .filter(([id]) => !items.some((i) => i.id === id))
        .map(([id, n]) => (
          <p key={id} role="status" className={`rounded-2xl px-4 py-2 text-sm font-semibold ${n.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
            {n.text}
          </p>
        ))}
      {items.map((it) => {
        const note = notes[it.id];
        return (
          <div key={it.id} className="rounded-3xl bg-white p-5 ring-1 ring-[var(--s-border)]">
            <div className="flex flex-wrap items-start gap-3">
              <ChannelIcon channel={it.channel} />
              <div className="min-w-0 flex-1">
                <p className="font-extrabold">
                  {it.clientId ? (
                    <Link href={`/admin/clients/${it.clientId}`} className="hover:underline">
                      {it.clientName ?? "Lead"}
                    </Link>
                  ) : (
                    (it.clientName ?? "Not a lead")
                  )}
                  <span className="ml-2 text-sm font-semibold text-[var(--s-muted)]">{it.channel === "email" ? it.to : displayPhone(it.phone)}</span>
                </p>
                <p className="text-xs text-[var(--s-muted)]">
                  {it.automationId ? (
                    <Link href={`/admin/automations/${it.automationId}`} className="hover:underline">
                      {it.title}
                    </Link>
                  ) : (
                    it.title
                  )}
                  {it.ownerName && <> · Owner {it.ownerName}</>} · Waiting since {formatDateTime(it.createdAt)}
                </p>
              </div>
              <div className="flex gap-1.5">
                <button type="button" disabled={busy === it.id} onClick={() => decide(it, true)} className="btn-primary px-4 text-sm">
                  {busy === it.id ? "…" : "Send"}
                </button>
                <button type="button" disabled={busy === it.id} onClick={() => decide(it, false)} className="btn-secondary px-4 text-sm">
                  Skip
                </button>
              </div>
            </div>
            <p className="mt-3 rounded-2xl bg-[var(--s-seg)] px-4 py-3 text-sm whitespace-pre-wrap">{it.preview}</p>
            {note && <p className={`mt-2 text-xs font-bold ${note.ok ? "text-emerald-700" : "text-red-700"}`}>{note.text}</p>}
          </div>
        );
      })}
    </div>
  );
}
