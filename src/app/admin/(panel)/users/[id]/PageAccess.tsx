"use client";

import { useState, useTransition } from "react";
import { savePagePermissions } from "@/app/admin/permission-actions";
import { AGENT_DEFAULT, PAGE_PERMISSIONS, type PermissionKey } from "@/lib/permissions";

/** Users → agent/auditor → Page access: a tick per page. Styled tick boxes, never the browser's own. */
export function PageAccess({ userId, initial, isDefault }: { userId: string; initial: PermissionKey[]; isDefault: boolean }) {
  const [on, setOn] = useState<Set<PermissionKey>>(new Set(initial));
  const [saved, setSaved] = useState<Set<PermissionKey>>(new Set(initial));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(isDefault ? { ok: true, text: "Standard agent pages. Tick or untick to change." } : null);
  const [pending, start] = useTransition();
  const dirty = on.size !== saved.size || [...on].some((k) => !saved.has(k));
  const groups = [...new Set(PAGE_PERMISSIONS.map((p) => p.group))];

  const toggle = (k: PermissionKey) =>
    setOn((cur) => {
      const next = new Set(cur);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const save = () =>
    start(async () => {
      const keys = [...on];
      const res = await savePagePermissions(userId, keys);
      if (res.ok) {
        setSaved(new Set(keys));
        setMsg({ ok: true, text: "Saved. They see the new pages the next time they open one." });
      } else setMsg({ ok: false, text: res.error });
    });

  return (
    <div>
      <div className="space-y-4">
        {groups.map((g) => (
          <div key={g}>
            <p className="mb-1.5 text-[11px] font-extrabold tracking-wider text-[var(--s-muted)] uppercase">{g}</p>
            <ul className="space-y-0.5">
              {PAGE_PERMISSIONS.filter((p) => p.group === g).map((p) => {
                const checked = on.has(p.key);
                return (
                  <li key={p.key}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => toggle(p.key)}
                      className="flex w-full items-start gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-[var(--s-hover)]"
                    >
                      <span
                        aria-hidden
                        className={`mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px] transition-colors ${
                          checked ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--s-border-strong)] bg-white"
                        }`}
                      >
                        {checked && (
                          <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round">
                            <path d="M20 6 9 17l-5-5" />
                          </svg>
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-[var(--s-text)]">{p.label}</span>
                        {p.hint && <span className="block text-xs text-[var(--s-muted)]">{p.hint}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={!dirty || pending} className="btn-primary disabled:opacity-50">
          {pending ? "Saving…" : "Save access"}
        </button>
        <button type="button" onClick={() => setOn(new Set(AGENT_DEFAULT))} disabled={pending} className="text-sm font-bold text-[var(--brand)] hover:underline">
          Reset to standard
        </button>
      </div>
      {msg && (
        <p role="status" className={`mt-3 text-sm font-semibold ${msg.ok ? "text-[var(--s-muted)]" : "text-[var(--s-late)]"}`}>
          {msg.text}
        </p>
      )}
      <p className="mt-3 text-xs text-[var(--s-muted)]">Settings (their own account) is always available. Inside Leads they still see only the leads assigned to them.</p>
    </div>
  );
}
