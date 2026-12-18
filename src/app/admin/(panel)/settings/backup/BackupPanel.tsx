"use client";

import { useActionState, useState, useTransition } from "react";
import { sendBackupCode, verifyBackupCode, type BackupCodeState } from "@/app/admin/backup-actions";

/**
 * Three steps: get a code (email, or the authenticator app), enter it, download. The
 * download form posts the one-time token to /admin/backup/download, which streams the file;
 * the page stays where it is.
 */
export function BackupPanel({ hasApp, email }: { hasApp: boolean; email: string }) {
  const [method, setMethod] = useState<"email" | "app">("email");
  const [sent, setSent] = useState<BackupCodeState>(null);
  const [sending, startSend] = useTransition();
  const [verified, verify, verifying] = useActionState(verifyBackupCode, null);
  const [downloaded, setDownloaded] = useState(false);

  if (verified?.ok && verified.token) {
    return (
      <div className="card space-y-4 p-6">
        <p className="font-bold text-emerald-700">✓ Verified. Choose a format to download.</p>
        <form method="post" action="/admin/backup/download" onSubmit={() => setTimeout(() => setDownloaded(true), 300)} className="flex flex-wrap gap-3">
          <input type="hidden" name="token" value={verified.token} />
          <button name="format" value="sql" className="btn-primary px-5" disabled={downloaded}>
            Download .sql
          </button>
          <button name="format" value="gz" className="btn-secondary px-5" disabled={downloaded}>
            Download .sql.gz (smaller)
          </button>
        </form>
        <p className="text-xs text-[var(--s-muted)]">The link works once, for 10 minutes. Keep the file somewhere private: it holds every lead, owner phone number and listing.</p>
        {downloaded && (
          <p className="text-sm font-semibold text-[var(--s-text-2)]">
            Your download has started.{" "}
            <button type="button" className="font-bold text-[var(--brand)] hover:underline" onClick={() => window.location.reload()}>
              Make another backup
            </button>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="card space-y-5 p-6">
      {hasApp && (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How to get your code">
          {(
            [
              ["email", "Code by email"],
              ["app", "Authenticator app"],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={method === v}
              onClick={() => setMethod(v)}
              className={`rounded-full px-4 py-1.5 text-sm font-bold ${method === v ? "bg-[var(--brand)] text-white" : "bg-[var(--s-seg)] text-[var(--s-text-2)]"}`}
            >
              {l}
            </button>
          ))}
        </div>
      )}

      {method === "email" && (
        <div className="space-y-2">
          <p className="text-sm text-[var(--s-text-2)]">
            <span className="font-bold">Step 1.</span> We email a 6-digit code to <span className="font-semibold">{email}</span>.
          </p>
          <button
            type="button"
            className="btn-secondary px-5"
            disabled={sending}
            onClick={() =>
              startSend(async () => {
                setSent(await sendBackupCode());
              })
            }
          >
            {sending ? "Sending…" : sent?.sent ? "Send a new code" : "Send code"}
          </button>
          {sent && <p className={`text-sm font-semibold ${sent.ok ? "text-emerald-700" : "text-red-600"}`}>{sent.ok ? sent.message : sent.error}</p>}
        </div>
      )}

      <form action={verify} className="space-y-2" noValidate>
        <input type="hidden" name="method" value={method} />
        <label className="block max-w-xs">
          <span className="label">
            {method === "app" ? "Code from your authenticator app" : <><span className="font-bold">Step 2.</span> Enter the code</>}
          </span>
          <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123456" className="input font-mono tracking-[0.3em]" />
        </label>
        {verified && !verified.ok && <p className="text-sm font-semibold text-red-600">{verified.error}</p>}
        <button className="btn-primary px-5" disabled={verifying}>
          {verifying ? "Checking…" : "Verify & unlock download"}
        </button>
      </form>
    </div>
  );
}
