"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveMfaSettings } from "@/app/admin/settings-actions";
import { useConfirm } from "@/components/ConfirmDialog";
import { MFA_GROUPS, type MfaGroup, type MfaPolicy } from "@/lib/mfa-groups";
import type { ActionState } from "@/lib/types";

export type MfaGroupStats = Record<MfaGroup, { total: number; enrolled: number; personalOff: number }>;

function Switch({ on, label, disabled, onClick }: { on: boolean; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${on ? "bg-[var(--brand)]" : "bg-zinc-300"}`}
    >
      <span className={`absolute top-1 left-1 size-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`} />
    </button>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Settings → Security: the workspace two-factor switch and which groups must use it. */
export function TwoFactorPolicy({ policy, stats }: { policy: MfaPolicy; stats: MfaGroupStats }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionState>(null);

  function save(next: MfaPolicy) {
    startTransition(async () => {
      setResult(await saveMfaSettings(next));
      router.refresh();
    });
  }

  async function toggleMaster() {
    const on = !policy.on;
    const ok = await confirm(
      on
        ? {
            title: "Switch on two-factor sign-in?",
            message: policy.required.length
              ? "The compulsory groups below will need their authenticator code again, and everyone else follows their own switch."
              : "Each person's own switch (Users → name → Access) decides again. Tick groups below to make it compulsory for them.",
            confirmLabel: "Switch on",
          }
        : {
            title: "Switch off two-factor sign-in for everyone?",
            message: "Nobody, admins included, will be asked for an authenticator code. A leaked password alone will get into the CRM.",
            confirmLabel: "Switch off",
            danger: true,
          },
    );
    if (ok) save({ ...policy, on });
  }

  async function toggleGroup(key: MfaGroup, label: string) {
    const compulsory = !policy.required.includes(key);
    const s = stats[key];
    const notSetUp = s.total - s.enrolled;
    const ok = await confirm(
      compulsory
        ? {
            title: `Make two-factor sign-in compulsory for ${label.toLowerCase()}?`,
            message:
              (notSetUp
                ? `${plural(notSetUp, "account")} in this group haven't set up an authenticator yet; they'll be asked to scan a QR code on their next page. `
                : "") + "Admins won't be able to switch it off for anyone in this group.",
            confirmLabel: "Make compulsory",
          }
        : {
            title: `Stop making it compulsory for ${label.toLowerCase()}?`,
            message: s.personalOff
              ? `${plural(s.personalOff, "account")} in this group ${s.personalOff === 1 ? "has" : "have"} their own switch off and will sign in with a password only.`
              : "Each person's own switch (Users → name → Access) will decide. Everyone in this group currently has it on.",
            confirmLabel: "Not compulsory",
            danger: s.personalOff > 0,
          },
    );
    if (!ok) return;
    save({ on: true, required: compulsory ? [...policy.required, key] : policy.required.filter((k) => k !== key) });
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-[var(--s-text)]">Two-factor sign-in</p>
          <p className="text-xs text-[var(--s-muted)]">
            {policy.on ? "On · a code from an authenticator app after the password" : "Off for everyone · password only"}
          </p>
        </div>
        <Switch on={policy.on} label="Two-factor sign-in for the workspace" disabled={pending} onClick={toggleMaster} />
      </div>

      <div className={`mt-5 border-t border-[var(--s-border)] pt-4 ${policy.on ? "" : "opacity-50"}`}>
        <p className="text-sm font-bold text-[var(--s-text)]">Compulsory for</p>
        <p className="text-xs text-[var(--s-muted)]">
          {policy.on
            ? "Switched-on groups must use it and can't be switched off per person. Other groups follow each person's own switch in Users → name → Access."
            : "Switch two-factor sign-in on to choose who must use it."}
        </p>
        <ul className="mt-2 divide-y divide-[var(--s-border)]">
          {MFA_GROUPS.map((g) => {
            const s = stats[g.key];
            const compulsory = policy.on && policy.required.includes(g.key);
            const detail = !s.total
              ? "No accounts yet"
              : [
                  `${plural(s.total, "account")} · ${s.enrolled} set up`,
                  policy.on && !compulsory && s.personalOff ? `${s.personalOff} switched off per person` : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
            return (
              <li key={g.key} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--s-text)]">{g.label}</p>
                  <p className="text-xs text-[var(--s-muted)]">
                    {g.hint} · {detail}
                  </p>
                </div>
                <Switch on={compulsory} label={`Compulsory for ${g.label}`} disabled={pending || !policy.on} onClick={() => toggleGroup(g.key, g.label)} />
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-xs text-[var(--s-muted)]">
          Website members (buyers, owners and other visitors) don&apos;t use a password: they already sign in with a one-time code sent to WhatsApp or email.
        </p>
      </div>

      {result && (
        <p role="status" className={`mt-3 text-xs font-bold ${result.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
          {result.ok ? result.message : result.error}
        </p>
      )}
      {dialog}
    </div>
  );
}
