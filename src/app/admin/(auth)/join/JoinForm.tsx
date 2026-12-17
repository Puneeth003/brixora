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
      <div className="card space-y-5 p-8">
        <div className="space-y-1.5">
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">{done ? "Password set" : "This link has expired"}</h1>
          <p className="text-sm text-[var(--s-muted)]">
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

  return (
    <div className="card space-y-6 p-8">
      <div className="space-y-1.5">
        <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">Set your password</h1>
        <p className="text-sm text-[var(--s-muted)]">
          Welcome{name ? `, ${name.split(" ")[0]}` : ""}. Choose a password for <strong className="text-[var(--s-text)]">{email}</strong>. This link works once and
          expires 10 minutes after the invite was sent.
        </p>
      </div>
      <form onSubmit={save} className="space-y-5" noValidate>
        <div>
          <label className="label" htmlFor="join-new">
            New password
          </label>
          <PasswordInput id="join-new" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          <p className="mt-1.5 text-xs text-[var(--s-muted)]">At least 12 characters. A short sentence works well.</p>
        </div>
        <div>
          <label className="label" htmlFor="join-confirm">
            Confirm password
          </label>
          <PasswordInput id="join-confirm" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700">
            {error}
          </p>
        )}
        <button className="btn-primary w-full py-3 text-[15px]" disabled={busy}>
          {busy ? "Saving…" : "Set password"}
        </button>
      </form>
    </div>
  );
}
