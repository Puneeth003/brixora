import { DEAL_STATUSES, FEE_STATUSES } from "@/lib/deal-constants";
import type { DealStatus, FeeStatus } from "@/lib/types";

export function DealStatusBadge({ status }: { status: DealStatus }) {
  const s = DEAL_STATUSES.find((x) => x.value === status);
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
