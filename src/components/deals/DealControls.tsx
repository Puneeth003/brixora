"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { DatePicker } from "@/components/DatePicker";
import { cancelDeal, closeDeal, recordFeeReceived, reopenDeal, setPartnerPaid, setStaffPaid } from "@/app/admin/deal-actions";
import { formatNumber } from "@/lib/format";
import type { ActionState, DealStatus, ListingType } from "@/lib/types";

// The working controls on a deal's page: close / cancel / reopen, record fee received and
// mark the partner paid. Each one asks before doing anything that can't be undone here.

const rs = (n: number) => `₹${formatNumber(Math.round(n))}`;

function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role="status" className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
      {state.ok ? state.message : state.error}
    </p>
  );
}

/** Runs a server action from a button after a confirm, keeping its result for display. */
function useConfirmedAction(fn: (prev: ActionState, fd: FormData) => Promise<ActionState>) {
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const run = (fd: FormData) =>
    start(async () => {
      setState(await fn(null, fd));
    });
  return { state, pending, run };
}

export function DealStatusControls({
  id,
  status,
  dealType,
  hasClient,
  hasListing,
  today,
}: {
  id: string;
  status: DealStatus;
  dealType: ListingType;
  hasClient: boolean;
  hasListing: boolean;
  /** India date "YYYY-MM-DD": the latest closing date allowed. */
  today: string;
}) {
  const [confirm, dialog] = useConfirm();
  const [closedOn, setClosedOn] = useState(today);
  const close = useConfirmedAction(closeDeal);
  const cancel = useConfirmedAction(cancelDeal);
  const reopen = useConfirmedAction(reopenDeal);
  const fd = (extra: Record<string, string> = {}) => {
    const f = new FormData();
    f.set("id", id);
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return f;
  };

  if (status === "cancelled") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-[var(--s-muted)]">This deal was cancelled. Reopen it if it&apos;s back on.</p>
        <button
          type="button"
          className="btn-secondary px-4 py-2 text-sm"
          disabled={reopen.pending}
          onClick={async () => {
            if (await confirm({ title: "Reopen this deal?", message: "It moves back to In progress.", confirmLabel: "Reopen" })) reopen.run(fd());
          }}
        >
          {reopen.pending ? "Reopening…" : "Reopen deal"}
        </button>
        <Status state={reopen.state} />
        {dialog}
      </div>
    );
  }

  if (status === "closed") return null;

  const effects = [
    hasClient ? "The client is marked Won." : null,
    hasListing && dealType === "sale" ? "The listing is marked sold and taken off the website, and the owner is told on WhatsApp." : null,
    hasListing && dealType === "rent" ? "The listing stays as it is." : null,
  ].filter(Boolean);

  return (
    <div className="space-y-3">
      <div>
        <label className="label" htmlFor={`${id}-closed-on`}>
          Closing date
        </label>
        <DatePicker id={`${id}-closed-on`} value={closedOn} onChange={setClosedOn} max={today} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary px-4 py-2 text-sm"
          disabled={close.pending || !closedOn}
          onClick={async () => {
            const ok = await confirm({
              title: "Close this deal?",
              message: (
                <ul className="list-disc space-y-1 pl-4">
                  {effects.length ? effects.map((e) => <li key={e}>{e}</li>) : <li>The deal moves to Closed.</li>}
                </ul>
              ),
              confirmLabel: "Close deal",
            });
            if (ok) close.run(fd({ closed_on: closedOn }));
          }}
        >
          {close.pending ? "Closing…" : "Close deal"}
        </button>
        <button
          type="button"
          className="btn-secondary px-4 py-2 text-sm"
          disabled={cancel.pending}
          onClick={async () => {
            const ok = await confirm({ title: "Cancel this deal?", message: "The client and listing are left as they are. You can reopen it later.", confirmLabel: "Cancel deal", cancelLabel: "Keep it", danger: true });
            if (ok) cancel.run(fd());
          }}
        >
          {cancel.pending ? "Cancelling…" : "Cancel deal"}
        </button>
      </div>
      <Status state={close.state ?? cancel.state} />
      {dialog}
    </div>
  );
}

export function FeeReceivedForm({ id, feeAmount, feeReceived }: { id: string; feeAmount: number; feeReceived: number }) {
  const [state, action, pending] = useActionState(recordFeeReceived, null);
  const [mode, setMode] = useState<"add" | "set">("add");
  const formRef = useRef<HTMLFormElement>(null);
  const due = Math.max(0, feeAmount - feeReceived);
  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <div className="flex gap-1 rounded-2xl bg-[var(--s-seg)] p-1">
        {(
          [
            ["add", "Add a payment"],
            ["set", "Correct the total"],
          ] as const
        ).map(([v, l]) => (
          <label
            key={v}
            className={`flex-1 cursor-pointer whitespace-nowrap rounded-xl px-3 py-1.5 text-center text-sm font-bold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand)] ${
              mode === v ? "bg-white text-[var(--s-text)] shadow-[var(--s-field-shadow)]" : "text-[var(--s-muted)] hover:text-[var(--s-text)]"
            }`}
          >
            <input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setMode(v)} className="sr-only" />
            {l}
          </label>
        ))}
      </div>
      <label className="block">
        <span className="label">{mode === "add" ? "Amount received (₹)" : "Total received so far (₹)"}</span>
        <input
          key={mode}
          name="amount"
          inputMode="numeric"
          required
          className="input"
          defaultValue={mode === "set" ? String(feeReceived) : ""}
          placeholder={mode === "add" && due ? `Up to ${rs(due)}` : ""}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary px-4 py-2 text-sm" disabled={pending || (mode === "add" && due === 0)}>
          {pending ? "Saving…" : "Record"}
        </button>
        {mode === "add" && due > 0 && (
          <button
            type="button"
            className="btn-secondary px-3 py-2 text-sm"
            onClick={() => {
              const input = formRef.current?.elements.namedItem("amount");
              if (input instanceof HTMLInputElement) input.value = String(due);
            }}
          >
            Fill the balance
          </button>
        )}
        <Status state={state} />
      </div>
      {mode === "add" && due === 0 && feeAmount > 0 && <p className="text-xs text-[var(--s-muted)]">The fee has been received in full.</p>}
    </form>
  );
}

export function PartnerPaidButton({ id, paid, amount, partnerName }: { id: string; paid: boolean; amount: number; partnerName: string }) {
  const [confirm, dialog] = useConfirm();
  const act = useConfirmedAction(setPartnerPaid);
  return (
    <div className="space-y-2">
      <button
        type="button"
        className={paid ? "btn-secondary px-4 py-2 text-sm" : "btn-primary px-4 py-2 text-sm"}
        disabled={act.pending}
        onClick={async () => {
          const ok = await confirm(
            paid
              ? { title: "Mark as not paid?", message: `${partnerName}'s commission goes back to owed.`, confirmLabel: "Mark not paid" }
              : { title: `Mark ${partnerName} paid?`, message: `Confirm you have paid ${rs(amount)} to ${partnerName}.`, confirmLabel: "Mark paid" },
          );
          if (!ok) return;
          const f = new FormData();
          f.set("id", id);
          f.set("paid", paid ? "0" : "1");
          act.run(f);
        }}
      >
        {act.pending ? "Saving…" : paid ? "Mark not paid" : "Mark partner paid"}
      </button>
      <Status state={act.state} />
      {dialog}
    </div>
  );
}

/** One staff member's payout on a closed deal: shows paid / owed and flips it after a confirm. */
export function StaffPaidButton({ id, userId, paid, paidAt, amount, name }: { id: string; userId: string; paid: boolean; paidAt: string | null; amount: number; name: string }) {
  const [confirm, dialog] = useConfirm();
  const act = useConfirmedAction(setStaffPaid);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className={`badge ${paid ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{paid ? `Paid${paidAt ? ` ${paidAt}` : ""}` : "Owed"}</span>
      <button
        type="button"
        className="text-xs font-bold text-[var(--brand)] hover:underline disabled:opacity-50"
        disabled={act.pending}
        onClick={async () => {
          const ok = await confirm(
            paid
              ? { title: "Mark as not paid?", message: `${name}'s share goes back to owed.`, confirmLabel: "Mark not paid" }
              : { title: `Mark ${name} paid?`, message: `Confirm you have paid ${rs(amount)} to ${name}.`, confirmLabel: "Mark paid" },
          );
          if (!ok) return;
          const f = new FormData();
          f.set("id", id);
          f.set("user_id", userId);
          f.set("paid", paid ? "0" : "1");
          act.run(f);
        }}
      >
        {act.pending ? "Saving…" : paid ? "Mark not paid" : "Mark paid"}
      </button>
      <Status state={act.state} />
      {dialog}
    </div>
  );
}
