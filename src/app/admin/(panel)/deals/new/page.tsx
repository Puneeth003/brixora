import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { isUuid } from "@/lib/deals";
import { dealPrefill } from "@/lib/deal-prefill";
import { PageHeader } from "@/components/admin/ui";
import { DealForm } from "@/components/deals/DealForm";
import { dealFormOptions } from "../form-data";

export const metadata: Metadata = { title: "New deal" };

const one = (v: string | string[] | undefined) => (typeof v === "string" && isUuid(v) ? v : null);

export default async function NewDealPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  await connection();
  const sp = await searchParams;
  const clientId = one(sp.client);

  // Prefill from the client (their listing, agent and referring partner), or from ?property=,
  // with the standard fee and shares from Settings → Commission.
  const { client, property, openDeal, initial, defaults } = await dealPrefill({ clientId, propertyId: one(sp.property) });

  const back = client ? `/admin/clients/${client.id}` : "/admin/deals";

  if (openDeal) {
    return (
      <>
        <PageHeader title="New deal" description="Record a deal for a client and listing." />
        <div className="card space-y-3 p-6">
          <p className="text-sm font-semibold text-[var(--s-text-2)]">
            {client?.name} already has a deal in progress: <span className="font-bold text-[var(--s-text)]">{openDeal.title}</span>.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/admin/deals/${openDeal.id}`} className="btn-primary px-4">
              Open the deal
            </Link>
            <Link href={back} className="btn-secondary px-4">
              Back
            </Link>
          </div>
        </div>
      </>
    );
  }

  const options = await dealFormOptions({ clientId: client?.id, propertyId: property?.id });

  return (
    <>
      <Link href={back} className="mb-4 inline-flex items-center gap-1 text-sm font-bold text-[var(--s-muted)] hover:text-[var(--brand)]">
        ← {client ? client.name : "Deals"}
      </Link>
      <PageHeader title="New deal" description="Record the deal, the brokerage fee and who shares in it. Close it when the agreement is signed." />
      <section className="card max-w-3xl p-6">
        <DealForm initial={initial} cancelHref={back} defaults={defaults} {...options} />
      </section>
    </>
  );
}
