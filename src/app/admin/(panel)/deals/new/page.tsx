import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { isUuid } from "@/lib/deals";
import { clientDesk, deskForListingType } from "@/lib/desks";
import { PageHeader } from "@/components/admin/ui";
import { DealForm, type DealFormValues } from "@/components/deals/DealForm";
import { dealFormOptions } from "../form-data";
import type { Client, ListingType, Property } from "@/lib/types";

export const metadata: Metadata = { title: "New deal" };

const one = (v: string | string[] | undefined) => (typeof v === "string" && isUuid(v) ? v : null);

export default async function NewDealPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  await connection();
  const sp = await searchParams;
  const clientId = one(sp.client);

  // Prefill from the client (their listing, agent and referring partner), or from ?property=.
  const client = clientId ? await db.one<Client>("SELECT * FROM clients WHERE id = ?", [clientId]) : null;
  const propertyId = one(sp.property) ?? client?.property_id ?? null;
  const [property, openDeal, agentOk, partnerOk] = await Promise.all([
    propertyId ? db.one<Pick<Property, "id" | "title" | "listing_type" | "price" | "partner_id">>("SELECT id, title, listing_type, price, partner_id FROM properties WHERE id = ?", [propertyId]) : null,
    client ? db.one<{ id: string; title: string }>("SELECT id, title FROM deals WHERE client_id = ? AND status = 'in_progress' LIMIT 1", [client.id]) : null,
    client?.assigned_to
      ? db.one<{ id: string }>("SELECT id FROM users WHERE id = ? AND is_active = 1 AND (agent_type IS NULL OR agent_type <> 'broker')", [client.assigned_to])
      : null,
    client?.broker_id ? db.one<{ id: string }>("SELECT id FROM users WHERE id = ? AND is_active = 1 AND agent_type = 'broker'", [client.broker_id]) : null,
  ]);
  // No referring partner on the client: the partner who gave us the listing, if any.
  const listingPartner =
    !partnerOk && property?.partner_id
      ? await db.one<{ id: string }>("SELECT id FROM users WHERE id = ? AND is_active = 1 AND agent_type = 'broker'", [property.partner_id])
      : null;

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

  const dealType: ListingType = property?.listing_type ?? client?.listing_type ?? (client && clientDesk(client) === "rent" ? "rent" : "sale");
  const desk = client ? clientDesk(client) : property ? deskForListingType(property.listing_type) : "";
  const initial: DealFormValues = {
    client_id: client?.id ?? "",
    property_id: property?.id ?? "",
    desk,
    deal_type: dealType,
    title: [client?.name, property?.title].filter(Boolean).join(" · ").slice(0, 160),
    deal_value: property?.price ? String(property.price) : "",
    fee_pct: "",
    fee_amount: dealType === "rent" && property?.price ? String(property.price) : "",
    staff: agentOk ? [{ user_id: agentOk.id, share_pct: "" }] : [],
    partner_id: partnerOk?.id ?? listingPartner?.id ?? "",
    partner_share_pct: "",
    notes: "",
  };
  const options = await dealFormOptions({ clientId: client?.id, propertyId: property?.id });

  return (
    <>
      <Link href={back} className="mb-4 inline-flex items-center gap-1 text-sm font-bold text-[var(--s-muted)] hover:text-[var(--brand)]">
        ← {client ? client.name : "Deals"}
      </Link>
      <PageHeader title="New deal" description="Record the deal, the brokerage fee and who shares in it. Close it when the agreement is signed." />
      <section className="card max-w-3xl p-6">
        <DealForm initial={initial} cancelHref={back} {...options} />
      </section>
    </>
  );
}
