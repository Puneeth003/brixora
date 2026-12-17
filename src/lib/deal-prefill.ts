import "server-only";
import { db } from "./db";
import { commissionDefaults } from "./commission";
import { clientDesk, deskForListingType } from "./desks";
import type { DealFormValues } from "@/components/deals/DealForm";
import type { Client, ListingType, Property } from "./types";

// Starting values for a new deal: the client's listing (or ?property=), its price, the
// client's agent and referring partner (else the partner who gave us the listing), and the
// standard fee and shares from Settings → Commission. Used by /admin/deals/new and the
// "Won" deal pop-up. Admin pages only.

const pct = (n: number) => (n ? String(n) : "");

export async function dealPrefill(opts: { clientId?: string | null; propertyId?: string | null }) {
  const client = opts.clientId ? await db.one<Client>("SELECT * FROM clients WHERE id = ?", [opts.clientId]) : null;
  const propertyId = opts.propertyId ?? client?.property_id ?? null;
  const [property, openDeal, agentOk, partnerOk, std] = await Promise.all([
    propertyId ? db.one<Pick<Property, "id" | "title" | "listing_type" | "price" | "partner_id">>("SELECT id, title, listing_type, price, partner_id FROM properties WHERE id = ?", [propertyId]) : null,
    client ? db.one<{ id: string; title: string }>("SELECT id, title FROM deals WHERE client_id = ? AND status = 'in_progress' LIMIT 1", [client.id]) : null,
    client?.assigned_to
      ? db.one<{ id: string }>("SELECT id FROM users WHERE id = ? AND is_active = 1 AND (agent_type IS NULL OR agent_type <> 'broker')", [client.assigned_to])
      : null,
    client?.broker_id ? db.one<{ id: string }>("SELECT id FROM users WHERE id = ? AND is_active = 1 AND agent_type = 'broker'", [client.broker_id]) : null,
    commissionDefaults(),
  ]);
  // No referring partner on the client: the partner who gave us the listing, if any.
  const listingPartner =
    !partnerOk && property?.partner_id
      ? await db.one<{ id: string }>("SELECT id FROM users WHERE id = ? AND is_active = 1 AND agent_type = 'broker'", [property.partner_id])
      : null;
  const partnerId = partnerOk?.id ?? listingPartner?.id ?? "";

  const dealType: ListingType = property?.listing_type ?? client?.listing_type ?? (client && clientDesk(client) === "rent" ? "rent" : "sale");
  const desk = client ? clientDesk(client) : property ? deskForListingType(property.listing_type) : "";
  const price = property?.price ?? 0;
  const initial: DealFormValues = {
    client_id: client?.id ?? "",
    property_id: property?.id ?? "",
    desk,
    deal_type: dealType,
    title: [client?.name, property?.title].filter(Boolean).join(" · ").slice(0, 160),
    deal_value: price ? String(price) : "",
    // Sale: the standard % of the price. Rental: the standard months of rent, in rupees.
    fee_pct: dealType === "sale" ? pct(std.sale_fee_pct) : "",
    fee_amount: dealType === "rent" && price && std.rent_fee_months ? String(Math.round(price * std.rent_fee_months)) : "",
    staff: agentOk ? [{ user_id: agentOk.id, share_pct: pct(std.staff_share_pct) }] : [],
    partner_id: partnerId,
    partner_share_pct: partnerId ? pct(std.partner_share_pct) : "",
    notes: "",
  };
  return { client, property, openDeal, initial, defaults: std };
}
