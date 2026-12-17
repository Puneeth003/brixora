import type { ClientAudience } from "./broadcast";
import { formatPrice } from "./format";

// Plain-English lines for a CRM leads audience: the broadcast wizard's Review step and the
// broadcast report show what was chosen. Plain module, so client and server can both use it.

export type AudienceNames = {
  types?: Record<string, string>;
  statuses?: Record<string, string>;
  sources?: Record<string, string>;
  agents?: Record<string, string>;
  tags?: Record<string, string>;
  propertyTypes?: Record<string, string>;
  listings?: Record<string, string>;
};

const join = (list: string[], names?: Record<string, string>) => list.map((v) => names?.[v] ?? v.replace(/_/g, " ")).join(", ");

/** Rupees as people say them: ₹50 L, ₹1.2 Cr, ₹15,000. */
export const rupees = (n: number) => formatPrice(n);

export function describeClientAudience(c: ClientAudience, names: AudienceNames = {}): string[] {
  const out: string[] = [];
  if (c.desks?.length === 1) out.push(c.desks[0] === "rent" ? "Rent leads" : "Sale leads (sellers and buyers)");
  if (c.types.length) out.push(`Type: ${join(c.types, names.types)}`);
  if (c.statuses.length) out.push(`Stage: ${join(c.statuses, names.statuses)}`);
  if (c.sources.length) out.push(`Source: ${join(c.sources, names.sources)}`);
  if (c.receivedDays) out.push(`Lead received in the last ${c.receivedDays} days`);
  else if (c.receivedFrom || c.receivedTo)
    out.push(`Lead received ${c.receivedFrom ? `from ${c.receivedFrom}` : ""}${c.receivedFrom && c.receivedTo ? " " : ""}${c.receivedTo ? `to ${c.receivedTo}` : ""}`);
  if (c.propertyIds?.length) out.push(`Enquired about: ${join(c.propertyIds, names.listings)}`);
  if (c.enquiredLocalities?.length) out.push(`Enquired about a property in: ${c.enquiredLocalities.join(", ")}`);
  if (c.budgetMin || c.budgetMax)
    out.push(
      `Budget ${c.budgetMin && c.budgetMax ? `${rupees(c.budgetMin)} – ${rupees(c.budgetMax)}` : c.budgetMax ? `up to ${rupees(c.budgetMax)}` : `from ${rupees(c.budgetMin!)}`}`,
    );
  if (c.localities?.length) out.push(`Wants: ${c.localities.join(", ")}`);
  if (c.propertyTypes?.length) out.push(`Property type: ${join(c.propertyTypes, names.propertyTypes)}`);
  if (c.bedrooms?.length) out.push(`BHK: ${c.bedrooms.map((b) => (b >= 4 ? "4+" : String(b))).join(", ")}`);
  if (c.temperatures?.length) out.push(`Temperature: ${c.temperatures.join(", ")}`);
  if (c.agents?.length) out.push(`Agent: ${c.agents.map((a) => (a === "none" ? "Unassigned" : (names.agents?.[a] ?? "an agent"))).join(", ")}`);
  if (c.tags?.length) out.push(`Tag: ${join(c.tags, names.tags)}`);
  if (c.contact === "never") out.push("Nobody has contacted them yet");
  else if (typeof c.contact === "number") out.push(`Not contacted in ${c.contact} days`);
  if (c.followUp === "overdue") out.push("Follow-up overdue");
  else if (c.followUp === "week") out.push("Follow-up due in the next 7 days");
  else if (c.followUp === "none") out.push("No follow-up set");
  if (c.matchPropertyId) out.push(`Requirement fits ${names.listings?.[c.matchPropertyId] ?? "a chosen listing"}`);
  if (c.openOnly || c.matchPropertyId) out.push("Open leads only (not won or lost)");
  return out;
}
