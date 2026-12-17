import "server-only";
import { db } from "@/lib/db";
import { staffOptions } from "@/lib/crm";
import { formatPrice } from "@/lib/format";
import { CLIENT_TYPES, label } from "@/lib/crm-constants";
import { mergedStages, stageLabel, stageMap } from "@/lib/lead-stages";
import type { DropdownOption } from "@/components/Dropdown";
import type { ListingOption } from "@/components/deals/DealForm";
import type { ClientStatus, ClientType, ListingType } from "@/lib/types";

// Choices for the deal form (admin pages only). `keep` ids are always included, so an
// older client or listing already on the deal still shows.

export async function dealFormOptions(
  keep: { clientId?: string | null; propertyId?: string | null; staffIds?: string[]; partnerId?: string | null } = {},
) {
  const keepStaff = [...(keep.staffIds ?? []), keep.partnerId].filter((v): v is string => !!v);
  const [clients, listings, staff, kept, stages] = await Promise.all([
    db.all<{ id: string; name: string; type: ClientType; status: ClientStatus }>(
      `SELECT id, name, type, status FROM clients
        WHERE (status NOT IN ('lost') AND deleted_at IS NULL) OR id = ?
        ORDER BY (id = ?) DESC, updated_at DESC LIMIT 1000`,
      [keep.clientId ?? "", keep.clientId ?? ""],
    ),
    db.all<{ id: string; reference_no: string; title: string; locality: string | null; listing_type: ListingType; price: number; status: string }>(
      `SELECT id, reference_no, title, locality, listing_type, price, status FROM properties
        WHERE status IN ('approved', 'sold_pending', 'sold', 'expired', 'archived') OR id = ?
        ORDER BY (id = ?) DESC, status = 'approved' DESC, updated_at DESC LIMIT 1000`,
      [keep.propertyId ?? "", keep.propertyId ?? ""],
    ),
    staffOptions(),
    // The deal's own staff and partner, even if they have since been deactivated.
    keepStaff.length
      ? db.all<{ id: string; name: string | null; email: string | null; role: string; agent_type: string | null; is_active: number | boolean }>(
          `SELECT id, name, email, role, agent_type, is_active FROM users WHERE id IN (${keepStaff.map(() => "?").join(", ")})`,
          keepStaff,
        )
      : [],
    stageMap().then(mergedStages),
  ]);
  const clientOptions: DropdownOption[] = clients.map((c) => ({ value: c.id, label: c.name, hint: `${label(CLIENT_TYPES, c.type)} · ${stageLabel(stages, c.status)}` }));
  const listingOptions: ListingOption[] = listings.map((p) => ({
    id: p.id,
    label: `${p.reference_no} · ${p.title}`,
    hint: [p.locality, p.price ? formatPrice(p.price, p.listing_type) : null, p.status === "approved" ? null : p.status.replace("_", " ")].filter(Boolean).join(" · "),
    title: p.title,
    listing_type: p.listing_type,
    price: p.price,
  }));
  const name = (s: { name: string | null; email: string | null }) => s.name ?? s.email ?? "—";
  const agents: DropdownOption[] = staff.filter((s) => s.agent_type !== "broker").map((s) => ({ value: s.id, label: name(s), hint: s.role === "admin" ? "Admin" : (s.agent_type ?? "Agent") }));
  const partners: DropdownOption[] = staff.filter((s) => s.role === "agent" && s.agent_type === "broker").map((s) => ({ value: s.id, label: name(s) }));
  for (const u of kept) {
    const list = u.id === keep.partnerId ? partners : agents;
    if (!list.some((o) => o.value === u.id)) list.unshift({ value: u.id, label: `${name(u)}${u.is_active ? "" : " (inactive)"}` });
  }
  return { clients: clientOptions, listings: listingOptions, agents, partners };
}
