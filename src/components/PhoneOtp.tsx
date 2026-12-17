"use client";

import { useEffect, useState } from "react";
import {
  ownerSessionState,
  saveOwnerDetails,
  sendEmailLoginCode,
  sendLoginCode,
  verifyEmailLoginCode,
  verifyLoginCode,
} from "@/app/(site)/login/actions";

function toE164(input: string) {
  const d = input.replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(d)) return `+91${d}`;
  if (/^91[6-9]\d{9}$/.test(d)) return `+${d}`;
  return null;
}

const isEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());

/**
 * Member sign-in: a 6-digit code on WhatsApp or by email, then (once) the details the
 * account is missing: name, plus the email or WhatsApp number they didn't sign in with
 * (both are required). The server sets the session cookie. Calls onVerified once signed
 * in with complete details (immediately if already). Details change later in My account.
 */
export function PhoneOtp({ onVerified, intro }: { onVerified: () => void; intro?: string }) {
  const [step, setStep] = useState<"checking" | "phone" | "code" | "name">("checking");
  const [method, setMethod] = useState<"whatsapp" | "email">("whatsapp");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  /** Which details the details step asks for. */
  const [needs, setNeeds] = useState({ email: false, phone: false });
  const [errorField, setErrorField] = useState<"name" | "email" | "phone" | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  /** Name already on the account (existing number): shown to confirm or change. */
  const [savedName, setSavedName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    ownerSessionState()
      .then((s) => {
        if (!s.signedIn) return setStep("phone");
        if (!s.needsName && !s.needsEmail && !s.needsPhone) return onVerified();
        setSavedName(s.name);
        setName(s.name ?? "");
        setNeeds({ email: s.needsEmail, phone: s.needsPhone });
        setStep("name");
      })
      .catch(() => setStep("phone"));
  }, [onVerified]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    let res: { ok: true } | { ok: false; error: string };
    if (method === "email") {
      if (!isEmail(email)) return setError("Enter a valid email address.");
      setBusy(true);
      res = await sendEmailLoginCode(email.trim()).catch(() => ({ ok: false as const, error: "Could not send the code. Please try again." }));
    } else {
      const e164 = toE164(phone);
      if (!e164) return setError("Enter a valid 10-digit Indian mobile number.");
      setBusy(true);
      res = await sendLoginCode(e164).catch(() => ({ ok: false as const, error: "Could not send the code. Please try again." }));
    }
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setCode("");
    setStep("code");
    setCooldown(30);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const fail = { ok: false as const, error: "Something went wrong. Please try again." };
    const res =
      method === "email"
        ? await verifyEmailLoginCode(email.trim(), code.trim()).catch(() => fail)
        : await verifyLoginCode(toE164(phone)!, code.trim()).catch(() => fail);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    // New account: enter a name. Existing account: show the saved name to confirm or change.
    setSavedName(res.name);
    setName(res.name ?? "");
    setNeeds({ email: res.needsEmail, phone: res.needsPhone });
    setStep("name");
  }

  async function submitName(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setErrorField(null);
    const bad = (field: "name" | "email" | "phone", msg: string) => {
      setErrorField(field);
      setError(msg);
    };
    if (name.trim().length < 2) return bad("name", "Please enter your name.");
    if (needs.email && !isEmail(email)) return bad("email", "Enter a valid email address.");
    if (needs.phone && !toE164(phone)) return bad("phone", "Enter a valid 10-digit WhatsApp number.");
    if (savedName && name.trim() === savedName && !needs.email && !needs.phone) return onVerified();
    setBusy(true);
    const res = await saveOwnerDetails({ name, email: needs.email ? email.trim() : undefined, phone: needs.phone ? toE164(phone)! : undefined }).catch(() => ({
      ok: false as const,
      error: "Something went wrong. Please try again.",
      field: undefined,
    }));
    setBusy(false);
    if (!res.ok) return bad(res.field ?? "name", res.error);
    onVerified();
  }

  if (step === "checking") return <p className="text-sm text-zinc-500">Checking…</p>;

  if (step === "phone") {
    return (
      <form onSubmit={sendCode} className="space-y-4" noValidate>
        {intro && <p className="text-sm text-zinc-600">{intro}</p>}
        <div role="tablist" aria-label="Sign in with" className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1">
          {(["whatsapp", "email"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={method === m}
              onClick={() => {
                setMethod(m);
                setError(null);
              }}
              className={`rounded-lg py-2 text-sm font-medium transition-colors ${method === m ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800"}`}
            >
              {m === "whatsapp" ? "WhatsApp" : "Email"}
            </button>
          ))}
        </div>
        {method === "email" ? (
          <div>
            <label className="label" htmlFor="otp-email">
              Email address
            </label>
            <input
              id="otp-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              maxLength={254}
              className="input"
              placeholder="you@example.com"
            />
          </div>
        ) : (
        <div>
          <label className="label" htmlFor="otp-phone">
            WhatsApp number
          </label>
          <div className="flex">
            <span className="inline-flex items-center rounded-l-lg border border-r-0 border-zinc-300 bg-zinc-50 px-3 text-sm text-zinc-500">
              +91
            </span>
            <input
              id="otp-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="numeric"
              autoComplete="tel-national"
              // Room for a pasted "+91 98765 43210"; the server keeps only the digits.
              maxLength={17}
              className="input rounded-l-none"
              placeholder="98765 43210"
            />
          </div>
        </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? "Sending…" : method === "email" ? "Send code by email" : "Send code on WhatsApp"}
        </button>
      </form>
    );
  }

  if (step === "name") {
    const ring = (f: "name" | "email" | "phone") => (errorField === f ? "border-red-400 ring-1 ring-red-300" : "");
    return (
      <form onSubmit={submitName} className="space-y-4" noValidate>
        {savedName ? (
          <p className="text-sm text-zinc-600">
            Welcome back, <strong className="text-zinc-900">{savedName}</strong>. Is this name right? You can change it here.
          </p>
        ) : (
          <p className="text-sm text-zinc-600">You&apos;re signed in. A few details to set up your account; you can change them later in My account.</p>
        )}
        <div>
          <label className="label" htmlFor="otp-name">
            Your name
          </label>
          <input id="otp-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} className={`input ${ring("name")}`} autoFocus />
        </div>
        {needs.phone && (
          <div>
            <label className="label" htmlFor="otp-phone2">
              WhatsApp number <span className="text-red-600">*</span>
            </label>
            <div className="flex">
              <span className="inline-flex items-center rounded-l-lg border border-r-0 border-zinc-300 bg-zinc-50 px-3 text-sm text-zinc-500">+91</span>
              <input
                id="otp-phone2"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="numeric"
                autoComplete="tel-national"
                maxLength={17}
                className={`input rounded-l-none ${ring("phone")}`}
                placeholder="98765 43210"
              />
            </div>
            <p className="mt-1 text-xs text-zinc-500">We send listing and enquiry updates here.</p>
          </div>
        )}
        {needs.email && (
          <div>
            <label className="label" htmlFor="otp-email2">
              Email address <span className="text-red-600">*</span>
            </label>
            <input
              id="otp-email2"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              maxLength={254}
              className={`input ${ring("email")}`}
              placeholder="you@example.com"
            />
            <p className="mt-1 text-xs text-zinc-500">You can also sign in with a code sent here.</p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? "Saving…" : "Continue"}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="space-y-4">
      <p className="text-sm text-zinc-600">
        We sent a 6-digit code {method === "email" ? "to" : "on WhatsApp to"} <strong>{method === "email" ? email.trim() : toE164(phone)}</strong>.{" "}
        <button type="button" className="text-brand-700 underline" onClick={() => setStep("phone")}>
          Change
        </button>
      </p>
      <div>
        <label className="label" htmlFor="otp-code">
          Verification code
        </label>
        <input
          id="otp-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          className="input text-center text-lg tracking-[0.5em]"
          placeholder="••••••"
          autoFocus
        />
      </div>
      {method === "email" && <p className="text-xs text-zinc-500">Not in your inbox? Check Spam or Promotions.</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <button className="btn-primary w-full" disabled={busy || code.length < 6}>
        {busy ? "Verifying…" : "Verify"}
      </button>
      <p className="text-center text-sm text-zinc-500">
        {cooldown > 0 ? (
          `Resend code in ${cooldown}s`
        ) : (
          <button type="button" className="text-brand-700 underline" onClick={() => setStep("phone")}>
            Didn&apos;t get it? Send again
          </button>
        )}
      </p>
    </form>
  );
}
