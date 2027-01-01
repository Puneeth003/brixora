"use client";

import { useActionState, useState } from "react";
import { approveProperty, rejectProperty } from "@/app/admin/actions";

export function DecisionPanel({
  id,
  needsVerification,
  verifiedBySelf,
  canSkipAudit = false,
}: {
  id: string;
  needsVerification: boolean;
  verifiedBySelf: boolean;
  /** Real admins may approve without the auditor's site visit. */
  canSkipAudit?: boolean;
}) {
  const [approveState, approve, approving] = useActionState(approveProperty, null);
  const [skip, setSkip] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const skipping = needsVerification && canSkipAudit && skip;
  const blocked = needsVerification ? !skipping : verifiedBySelf;
  const [rejectState, reject, rejecting] = useActionState(rejectProperty, null);

  return (
    <div className="card space-y-6 p-6">
      <form
        action={approve}
        onSubmit={(e) => {
          if (skipping && reason.trim().length < 5) {
            e.preventDefault();
            setReasonError("Say why the site audit is skipped (at least 5 characters).");
          }
        }}
        className="space-y-4"
      >
        <input type="hidden" name="id" value={id} />
        <div>
          <h2 className="text-xl font-extrabold tracking-tight">Decision</h2>
          <p className="mt-0.5 text-xs text-[var(--s-muted)]">Final approval, after the auditor has verified the property on site.</p>
        </div>
        <div className="space-y-2">
          {[
            ["check_address", "Address, house name and pin removed from public text"],
            ["check_contact", "Phone numbers, emails and links removed"],
            ["check_photos", "Photos checked for name boards, number plates and phone numbers"],
          ].map(([name, label]) => (
            <label
              key={name}
              className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-[var(--s-border)] px-3 py-2.5 text-sm transition-colors hover:bg-[var(--s-hover)] has-[:checked]:border-[var(--brand)] has-[:checked]:bg-[var(--s-brand-soft)]"
            >
              <input type="checkbox" name={name} required className="mt-0.5 size-4 shrink-0 accent-brand-600" />
              {label}
            </label>
          ))}
        </div>
        {approveState && (
          <p className={`text-sm font-medium ${approveState.ok ? "text-brand-700" : "text-[var(--s-late)]"}`}>
            {approveState.ok ? approveState.message : approveState.error}
          </p>
        )}
        {needsVerification ? (
          <div className="space-y-3">
            {!skipping && (
              <p className="rounded-2xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-900">
                Waiting for the site audit. Schedule one in Site audit above{canSkipAudit ? ", or skip it below." : "."}
              </p>
            )}
            {canSkipAudit && (
              <div className={`rounded-2xl border px-3 py-2.5 ${skip ? "border-amber-300 bg-amber-50" : "border-[var(--s-border)]"}`}>
                <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    name="skip_audit"
                    checked={skip}
                    onChange={(e) => {
                      setSkip(e.target.checked);
                      setReasonError(null);
                    }}
                    className="mt-0.5 size-4 shrink-0 accent-amber-600"
                  />
                  <span>
                    <span className="font-bold text-[var(--s-text)]">Skip the site audit</span>
                    <span className="block text-xs text-[var(--s-muted)]">
                      Publish now without the auditor&apos;s visit. The listing won&apos;t show as Verified and is marked &quot;Audit skipped&quot;. A visit done later
                      makes it verified.
                    </span>
                  </span>
                </label>
                {skip && (
                  <div className="mt-3">
                    <label className="label" htmlFor={`skip-reason-${id}`}>
                      Why skip the audit?
                    </label>
                    <textarea
                      id={`skip-reason-${id}`}
                      name="skip_reason"
                      rows={2}
                      maxLength={255}
                      value={reason}
                      onChange={(e) => {
                        setReason(e.target.value);
                        if (reasonError) setReasonError(null);
                      }}
                      className="input"
                      placeholder="e.g. Our own project, already inspected by the team"
                      aria-invalid={Boolean(reasonError)}
                    />
                    {reasonError && <p className="mt-1 text-xs font-bold text-[var(--s-late)]">{reasonError}</p>}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : verifiedBySelf ? (
          <p className="rounded-2xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-900">
            You did the site audit, so another admin must give the final approval.
          </p>
        ) : null}
        <button className="btn-primary w-full py-3 text-base" disabled={approving || blocked}>
          {approving ? "Approving…" : skipping ? "Approve & publish without audit" : "Approve & publish"}
        </button>
        <p className="text-xs text-[var(--s-muted)]">Save any edits first. Approval notifies the owner on WhatsApp.</p>
      </form>

      {(
        <form action={reject} className="space-y-3 border-t border-[var(--s-border)] pt-5">
          <input type="hidden" name="id" value={id} />
          <h3 className="text-xs font-bold tracking-wider text-[var(--s-muted)] uppercase">Reject</h3>
          <textarea
            name="reason"
            required
            minLength={5}
            rows={3}
            className="input"
            placeholder="Reason sent to the owner, e.g. photos are unclear, please resubmit."
          />
          {rejectState && (
            <p className={`text-sm font-medium ${rejectState.ok ? "text-brand-700" : "text-[var(--s-late)]"}`}>
              {rejectState.ok ? rejectState.message : rejectState.error}
            </p>
          )}
          <button className="btn-danger w-full" disabled={rejecting}>
            {rejecting ? "Rejecting…" : "Reject"}
          </button>
        </form>
      )}
    </div>
  );
}
