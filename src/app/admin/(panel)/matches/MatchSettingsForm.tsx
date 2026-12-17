"use client";

import { useState, useTransition } from "react";
import { saveMatchSettings } from "@/app/admin/match-actions";
import { Dropdown } from "@/components/Dropdown";
import { Switch } from "../settings/lead-sources/bits";
import type { LeadMatchSettings } from "@/lib/lead-matches";

const AUTO_SEND = [
  { value: "0", label: "Never: always wait for approval" },
  { value: "2", label: "After 2 hours" },
  { value: "4", label: "After 4 hours" },
  { value: "8", label: "After 8 hours" },
  { value: "24", label: "After 24 hours" },
];

/** Admins: what the new-lead flow does on its own. Saves on every change. */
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

  return (
    <details open={open} className="mb-5 rounded-[24px] bg-white p-4 shadow-[var(--s-shadow)] sm:p-5">
      <summary className="cursor-pointer text-sm font-bold">Automatic messages for new leads</summary>
      <div className="mt-4 space-y-4 text-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-semibold">Thank-you message</p>
            <p className="text-[var(--s-muted)]">Every new website or Facebook lead gets the enquiry_welcome message at once (once a week at most per number).</p>
          </div>
          <Switch on={s.welcome} label="Thank-you message" disabled={pending} onToggle={() => save({ ...s, welcome: !s.welcome })} />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-semibold">Pick matches for approval</p>
            <p className="text-[var(--s-muted)]">
              Best matches for new leads, and leads a new listing suits, wait here. The lead owner and admins get a WhatsApp alert; the owner is reminded after 4 hours.
            </p>
          </div>
          <Switch on={s.drafts} label="Pick matches for approval" disabled={pending} onToggle={() => save({ ...s, drafts: !s.drafts })} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="font-semibold">Send automatically if nobody reviews them</p>
            <p className="text-[var(--s-muted)]">Only between 9 am and 9 pm. Leave it on Never to always review first.</p>
          </div>
          <Dropdown
            label="Send automatically"
            variant="field"
            className="w-64"
            options={AUTO_SEND}
            value={String(s.autoSendHours)}
            onChange={(v) => save({ ...s, autoSendHours: Number(v) })}
            disabled={pending}
          />
        </div>
        {saved && (
          <p role="status" className="text-xs font-bold text-[var(--brand)]">
            {saved}
          </p>
        )}
      </div>
    </details>
  );
}
