"use client";

import Link from "next/link";
import { useState } from "react";
import { PasswordInput } from "@/components/admin/PasswordInput";
import { resetPassword } from "../actions";

/** Sets the password from a one-time invite link. The link is used up on success. */
export function JoinForm({ token, email, name }: { token: string; email: string; name: string | null }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<"form" | "done" | "expired">("form");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 12) return setError("Use at least 12 characters.");
    if (password !== confirm) return setError("Passwords don't match.");
    setBusy(true);
    const res = await resetPassword(email, token, password, confirm).catch(() => ({ ok: false as const, error: "Something went wrong. Please try again." }));
    setBusy(false);
    if (res.ok) return setState("done");
    // The 10 minutes ran out while the form was open, or the link was used in another tab.
    if (res.error.includes("expired")) return setState("expired");
    setError(res.error);
  }

  if (state !== "form") {
    const done = state === "done";
    return (
      <div className="card space-y-5 text-center">
        <span className={`mx-auto grid size-12 place-items-center rounded-2xl ${done ? "bg-brand-700 text-white" : "bg-amber-100 text-amber-700"}`} aria-hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className="size-6">
            {done ? <path d="m5 12.5 4.5 4.5L19 7.5" /> : <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>}
          </svg>
        </span>
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">{done ? "Password set" : "This link has expired"}</h1>
          <p className="text-sm text-zinc-500">
            {done
              ? "You're all set. Sign in with your email and the password you just chose."
              : "Invite links work once, for 10 minutes. Ask your administrator to send a new invite, or reset your password with your email."}
          </p>
        </div>
        <Link href={done ? "/admin/login" : "/admin/forgot-password"} className="btn-primary w-full py-3 text-[15px]">
          {done ? "Sign in" : "Reset password with email"}
        </Link>
      </div>
    );
  }

  const longEnough = password.length >= 12;
  const matches = confirm.length > 0 && confirm === password;

  return (
    <div className="card space-y-6">
      <div className="text-center">
        <span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-brand-700 text-white shadow-sm" aria-hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className="size-6">
            <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
            <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
          </svg>
        </span>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Set your password</h1>
        <p className="mt-1.5 text-sm text-zinc-500">Welcome{name ? `, ${name.split(" ")[0]}` : ""}! Choose a password to finish setting up your staff account.</p>
        <p className="mx-auto mt-3 inline-flex max-w-full items-center gap-2 rounded-full bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 ring-1 ring-zinc-200">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0 text-zinc-400" aria-hidden>
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="m3.5 6.5 8.5 6 8.5-6" />
          </svg>
          <span className="truncate">{email}</span>
        </p>
      </div>

      <form onSubmit={save} className="space-y-4" noValidate>
        <div>
          <label className="label" htmlFor="join-new">
            New password
          </label>
          <PasswordInput id="join-new" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="join-confirm">
            Confirm password
          </label>
          <PasswordInput id="join-confirm" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <ul className="grid gap-1.5 text-[13px] sm:grid-cols-2" aria-live="polite">
          <Check ok={longEnough}>At least 12 characters</Check>
          <Check ok={matches}>Passwords match</Check>
        </ul>
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700">
            {error}
          </p>
        )}
        <button className="btn-primary w-full py-3 text-[15px]" disabled={busy}>
          {busy ? "Saving…" : "Set password and continue"}
        </button>
      </form>

      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-zinc-500">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="size-3.5 shrink-0" aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
        This link works once and expires 10 minutes after the invite was sent.
      </p>
    </div>
  );
}

/** One live requirement line: grey until met, then a green tick. */
function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className={`flex items-center gap-1.5 ${ok ? "font-medium text-brand-700" : "text-zinc-500"}`}>
      <span className={`grid size-4 place-items-center rounded-full ${ok ? "bg-brand-600 text-white" : "ring-1 ring-zinc-300"}`} aria-hidden>
        {ok && (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" className="size-2.5">
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
        )}
      </span>
      {children}
      <span className="sr-only">{ok ? "(done)" : "(not yet)"}</span>
    </li>
  );
}
