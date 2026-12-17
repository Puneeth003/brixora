import Link from "next/link";
import type { Staff } from "@/lib/auth";
import { currentDealForClient } from "@/lib/deals";
import type { Client } from "@/lib/types";

// "Convert to deal" on the client page: links to /admin/deals/new prefilled with this
// client, their listing, agent and partner, or shows the deal already open (or closed).
// Deals are admin-only, so agents see nothing here.

export async function ConvertToDeal({ client, staff }: { client: Client; staff: Staff }) {
  if (staff.role !== "admin") return null;
  const deal = await currentDealForClient(client.id);
  const cls = "inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold transition";
  if (deal) {
    return (
      <Link
        href={`/admin/deals/${deal.id}`}
        className={`${cls} ${deal.status === "closed" ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200" : client.status === "won" ? "bg-amber-100 text-amber-800 hover:bg-amber-200" : "bg-sky-100 text-sky-800 hover:bg-sky-200"}`}
        title={deal.title}
      >
        {deal.status === "closed" ? "Deal closed" : client.status === "won" ? "Commission pending" : "Deal in progress"} →
      </Link>
    );
  }
  return (
    <Link href={`/admin/deals/new?client=${client.id}`} className={`${cls} bg-[var(--brand)] text-white hover:opacity-90`}>
      Convert to deal
    </Link>
  );
}
