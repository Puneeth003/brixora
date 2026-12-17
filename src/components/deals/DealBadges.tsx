import { DEAL_STATUSES, FEE_STATUSES, isCommissionPending } from "@/lib/deal-constants";
import type { DealStatus, FeeStatus } from "@/lib/types";

/** The deal's status; "Commission pending" when its lead is already Won but it isn't closed yet. */
export function DealStatusBadge({ status, clientStatus }: { status: DealStatus; clientStatus?: string | null }) {
  const s = isCommissionPending(status, clientStatus)
    ? { label: "Commission pending", color: "bg-amber-100 text-amber-800" }
    : DEAL_STATUSES.find((x) => x.value === status);
  return (
    <span className={`badge gap-1.5 whitespace-nowrap ${s?.color ?? "bg-zinc-100 text-zinc-700"}`}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {s?.label ?? status}
    </span>
  );
}

export function FeeStatusBadge({ status }: { status: FeeStatus }) {
  const s = FEE_STATUSES.find((x) => x.value === status);
  return <span className={`badge whitespace-nowrap ${s?.color ?? "bg-zinc-100 text-zinc-700"}`}>{s?.label ?? status}</span>;
}
