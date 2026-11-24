import { connection } from "next/server";
import { checkStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientListQuery } from "@/lib/client-filters";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { PROPERTY_TYPES } from "@/lib/constants";
import { clientDesk, deskLabel, type Desk } from "@/lib/desks";
import { leadsDesk } from "@/lib/desks-server";
import { fieldsFor } from "@/lib/lead-fields";
import { allSources, sourceLabel } from "@/lib/lead-sources";
import { stageLabel, stageMap } from "@/lib/lead-stages";
import { csvCell } from "@/lib/lead-csv";
import type { Client, CustomFieldValue, LeadCustomField } from "@/lib/types";

// CSV export of the Clients list (feature: CSV export). Same filters, desk and scope as
// the list (clientListQuery): an agent gets only their own (and their team's) leads, an
// admin the desk picked in the sidebar. Leads in Trash are never exported. The first
// columns use the import's field names, so an exported file imports back as it is.
// ?template=1 returns only the header row (the import page links to it).

const MAX_ROWS = 20_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** "2026-11-22 14:05" in India time. */
function ist(v: string | null) {
  if (!v) return "";
  const t = new Date(v).getTime();
  if (Number.isNaN(t)) return "";
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");
}

function customValue(v: CustomFieldValue | undefined) {
  if (v === undefined || v === null) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

type Row = Client & { agent_name: string | null; agent_email: string | null; tags: string | null };

export async function GET(request: Request) {
  // Always per request (cacheComponents): never prerendered at build time.
  await connection();
  const check = await checkStaff();
  if (check.status !== "ok") return new Response("Unauthorized", { status: 401 });
  if (check.isPartner) return new Response("Forbidden", { status: 403 });
  const staff = check;

  const url = new URL(request.url);
  const sp = Object.fromEntries(url.searchParams.entries());
  const desk = await leadsDesk(staff, sp);
  const template = url.searchParams.get("template") === "1";

  // Custom fields of the desk (or every desk's, once each, when none is picked).
  const deskList: Desk[] = desk ? [desk] : ["sale", "rent", "buy"];
  const fields: LeadCustomField[] = [];
  for (const d of deskList) for (const f of await fieldsFor(d)) if (!fields.some((x) => x.field_key === f.field_key)) fields.push(f);

  const header = [
    "Name",
    "Phone",
    "Other phone",
    "Email",
    "Client type",
    "Source",
    "Desk",
    "Stage",
    "Temperature",
    "Buy or rent",
    "Property types",
    "Localities",
    "Bedrooms",
    "Budget from",
    "Budget up to",
    "Notes",
    "Tags",
    "Agent email",
    ...(template ? [] : ["Agent", "Lost reason", "Deal value", "Next follow-up", "Last contact", "Added on"]),
    ...fields.map((f) => f.label),
  ];
  const filename = template ? "leads-import-template.csv" : `leads-${desk ? `${desk}-desk-` : ""}${new Date().toISOString().slice(0, 10)}.csv`;
  const headers = {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store",
  };
  if (template) return new Response("﻿" + header.map(csvCell).join(",") + "\r\n", { headers });

  const query = await clientListQuery(staff, desk, sp);
  const [rows, stages, sources] = await Promise.all([
    db.all<Row>(
      `SELECT c.*, u.name AS agent_name, u.email AS agent_email,
              (SELECT GROUP_CONCAT(t.label ORDER BY t.position, t.label SEPARATOR '; ')
                 FROM client_tags ct JOIN lead_tags t ON t.id = ct.tag_id WHERE ct.client_id = c.id) AS tags
         FROM clients c LEFT JOIN users u ON u.id = c.assigned_to
        WHERE ${query.where.join(" AND ")}
        ORDER BY c.created_at DESC LIMIT ${MAX_ROWS}`,
      query.values,
    ),
    stageMap(),
    allSources(),
  ]);

  const typeLabel = (t: string) => CLIENT_TYPES.find((x) => x.value === t)?.label ?? t;
  const propLabel = (t: string) => PROPERTY_TYPES.find((x) => x.value === t)?.label ?? t;
  const lines = rows.map((c) => {
    const d = clientDesk(c);
    const custom = c.custom_json ?? {};
    return [
      c.name,
      // "91 98765 43210": stays text in spreadsheets and imports back as it is.
      c.phone?.length === 12 ? `${c.phone.slice(0, 2)} ${c.phone.slice(2, 7)} ${c.phone.slice(7)}` : (c.phone ?? ""),
      c.alt_phone ?? "",
      c.email ?? "",
      typeLabel(c.type),
      sourceLabel(sources, c.source),
      deskLabel(d),
      stageLabel(stages[d], c.status),
      c.temperature ? c.temperature[0].toUpperCase() + c.temperature.slice(1) : "",
      c.listing_type ?? "",
      (c.property_types ?? []).map(propLabel).join("; "),
      c.localities ?? "",
      c.bedrooms ?? "",
      c.budget_min ?? "",
      c.budget_max ?? "",
      c.notes ?? "",
      c.tags ?? "",
      c.agent_email ?? "",
      c.agent_name ?? "",
      c.lost_reason ?? "",
      c.deal_value ?? "",
      ist(c.next_follow_up),
      ist(c.last_contact_at),
      ist(c.created_at),
      ...fields.map((f) => customValue(custom[f.field_key])),
    ]
      .map(csvCell)
      .join(",");
  });
  const csv = "﻿" + [header.map(csvCell).join(","), ...lines].join("\r\n") + "\r\n";
  return new Response(csv, { headers });
}
