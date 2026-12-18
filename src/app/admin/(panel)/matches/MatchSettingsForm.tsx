"use client";

import { useState, useTransition } from "react";
import { saveMatchSettings } from "@/app/admin/match-actions";
import { Dropdown } from "@/components/Dropdown";
import { Switch } from "../settings/lead-sources/bits";
import type { DraftKind, LeadMatchSettings, MatchSendMode } from "@/lib/lead-matches";

const WELCOME = [
  { value: "now", label: "Send immediately" },
  { value: "review", label: "Review first" },
  { value: "off", label: "Off: don't send" },
];

const MODES: { value: MatchSendMode; label: string }[] = [
  { value: "review", label: "Review first" },
  { value: "now", label: "Send immediately" },
  { value: "auto", label: "Review, or send by itself after…" },
  { value: "schedule", label: "Schedule: send daily at…" },
];

const HOURS = [2, 4, 8, 24].map((h) => ({ value: String(h), label: `After ${h} hours` }));

/** 7:00 am to 9:30 pm, every half hour (India time). */
const TIMES = Array.from({ length: 30 }, (_, i) => {
  const h = 7 + Math.floor(i / 2);
  const m = i % 2 ? 30 : 0;
  return { value: `${String(h).padStart(2, "0")}:${m ? "30" : "00"}`, label: `${h % 12 || 12}:${m ? "30" : "00"} ${h < 12 ? "am" : "pm"}` };
});

const MESSAGES: { kind: DraftKind; title: string; hint: string }[] = [
  {
    kind: "new_lead",
    title: "Matches for a new lead",
    hint: "The matches_ready message with their best listings (also when a lead taps “Show more options”).",
  },
  {
    kind: "new_listing",
    title: "New listing for a lead",
    hint: "The new_listing_for_you message when a new listing suits an open lead.",
  },
];

const MODE_HINT: Record<MatchSendMode, string> = {
  review: "Waits in Matches to approve until someone sends it. The owner is reminded after 4 hours.",
  now: "Goes out as soon as the matches are picked (9 am to 9 pm; at night it waits for the morning).",
  auto: "Waits in Matches to approve; if nobody sends it, it goes out by itself (9 am to 9 pm only).",
  schedule: "Waits in Matches to approve (you can still send or dismiss it); everything waiting goes out daily at this time.",
};

/** Admins: what the new-lead flow does on its own, message by message. Saves on every change. */
export function MatchSettingsForm({ initial, open }: { initial: LeadMatchSettings; open?: boolean }) {
  const [s, setS] = useState(initial);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState<string | null>(null);

  const save = (next: LeadMatchSettings) => {
    setS(next);
    start(async () => {
      const res = await saveMatchSettings(next);
      setSaved(res.ok ? "Saved." : (res.error ?? "Couldn't save."));
    });
  };
  const setMode = (kind: DraftKind, patch: Partial<LeadMatchSettings["modes"][DraftKind]>) => save({ ...s, modes: { ...s.modes, [kind]: { ...s.modes[kind], ...patch } } });

  return (
    <details open={open} className="mb-5 rounded-[24px] bg-white p-4 shadow-[var(--s-shadow)] sm:p-5">
      <summary className="cursor-pointer text-sm font-bold">Automatic messages for new leads</summary>
      <div className="mt-4 space-y-5 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Thank-you message</p>
            <p className="text-[var(--s-muted)]">
              Every new website or Facebook lead gets the enquiry_welcome message (once a week at most per number).
              {s.welcome && s.welcomeMode === "review" && " It waits in Automations → Messages to approve until someone sends it."}
            </p>
          </div>
          <Dropdown
            label="Thank-you message"
            variant="field"
            className="w-56"
            options={WELCOME}
            value={s.welcome ? s.welcomeMode : "off"}
            onChange={(v) => save(v === "off" ? { ...s, welcome: false } : { ...s, welcome: true, welcomeMode: v === "review" ? "review" : "now" })}
            disabled={pending}
          />
        </div>

        <div className="flex items-start justify-between gap-4 border-t border-[var(--s-border)] pt-5">
          <div>
            <p className="font-semibold">Pick property matches</p>
            <p className="text-[var(--s-muted)]">Best matches for new leads, and leads a new listing suits. Off: no matches are picked, and the two messages below never go out.</p>
          </div>
          <Switch on={s.drafts} label="Pick property matches" disabled={pending} onToggle={() => save({ ...s, drafts: !s.drafts })} />
        </div>

        {MESSAGES.map((msg) => {
          const m = s.modes[msg.kind];
          return (
            <div key={msg.kind} className={`rounded-2xl bg-[var(--s-seg)] p-4 ${s.drafts ? "" : "opacity-60"}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{msg.title}</p>
                  <p className="text-[var(--s-muted)]">{msg.hint}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Dropdown
                    label={`${msg.title}: when to send`}
                    variant="field"
                    className="w-64"
                    options={MODES}
                    value={m.mode}
                    onChange={(v) => setMode(msg.kind, { mode: v as MatchSendMode })}
                    disabled={pending || !s.drafts}
                  />
                  {m.mode === "auto" && (
                    <Dropdown
                      label="Send by itself after"
                      variant="field"
                      className="w-40"
                      options={HOURS}
                      value={String(m.hours)}
                      onChange={(v) => setMode(msg.kind, { hours: Number(v) })}
                      disabled={pending || !s.drafts}
                    />
                  )}
                  {m.mode === "schedule" && (
                    <Dropdown
                      label="Send daily at"
                      variant="field"
                      className="w-36"
                      options={TIMES}
                      searchable
                      value={m.at}
                      onChange={(v) => setMode(msg.kind, { at: v })}
                      disabled={pending || !s.drafts}
                    />
                  )}
                </div>
              </div>
              <p className="mt-2 text-xs text-[var(--s-muted)]">{MODE_HINT[m.mode]}</p>
            </div>
          );
        })}

        {saved && (
          <p role="status" className="text-xs font-bold text-[var(--brand)]">
            {saved}
          </p>
        )}
      </div>
    </details>
  );
}
