import type { DealStatus, FeeStatus } from "./types";

// Deal labels and small helpers. Plain module (no server-only imports) so client components can use them.

export const DEAL_STATUSES: { value: DealStatus; label: string; color: string }[] = [
  { value: "in_progress", label: "In progress", color: "bg-sky-100 text-sky-800" },
  { value: "closed", label: "Closed", color: "bg-emerald-100 text-emerald-800" },
  { value: "cancelled", label: "Cancelled", color: "bg-zinc-100 text-zinc-600" },
];

export const FEE_STATUSES: { value: FeeStatus; label: string; color: string }[] = [
  { value: "pending", label: "Fee pending", color: "bg-amber-100 text-amber-800" },
  { value: "partly_paid", label: "Fee part paid", color: "bg-sky-100 text-sky-800" },
  { value: "paid", label: "Fee paid", color: "bg-emerald-100 text-emerald-800" },
];

/**
 * "Commission pending": the lead is already Won but the deal is still open, waiting for an
 * admin to check the fee and shares and close it (see won-gate.ts).
 */
export function isCommissionPending(status: DealStatus, clientStatus: string | null | undefined) {
  return status === "in_progress" && clientStatus === "won";
}

export function isDealStatus(v: unknown): v is DealStatus {
  return v === "in_progress" || v === "closed" || v === "cancelled";
}

/** Share of a fee in whole rupees: fee × pct / 100. */
export function shareOf(fee: number, pct: number | null | undefined) {
  return pct ? Math.round((fee * pct) / 100) : 0;
}
