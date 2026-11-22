import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { deskLabel } from "@/lib/desks";
import { formatDateTime } from "@/lib/format";
import { sourceLabel } from "@/lib/lead-sources";
import { listWebhooks } from "@/lib/lead-integrations";
import { Tabs } from "@/components/admin/ui";
import { SettingsFrame } from "../SettingsNav";
import { LeadSourcesManager, type SourceRow } from "./LeadSourcesManager";
import { NewWebhookPanel } from "./WebhookForms";
import { webhookFormOptions } from "./data";

export const metadata: Metadata = { title: "Lead sources & integrations" };

type SourceDbRow = { id: number; source_key: string; label: string; is_active: number; is_system: number; leads: number };

// Settings → Lead sources & integrations: the source list (where leads come from) and
// inbound webhooks for property portals, website forms and Zapier.
export default async function LeadSourcesSettingsPage({ searchParams }: PageProps<"/admin/settings/lead-sources">) {
  await requireAdmin();
  const sp = await searchParams;
  const tab = sp.tab === "webhooks" ? "webhooks" : "sources";

  const [rows, webhooks, leadCounts, options] = await Promise.all([
    db.all<SourceDbRow>(
      `SELECT s.id, s.source_key, s.label, s.is_active, s.is_system,
              (SELECT COUNT(*) FROM clients c WHERE c.source = s.source_key) AS leads
         FROM lead_sources s ORDER BY s.position, s.id`,
    ),
    listWebhooks(),
    db.all<{ integration_id: number; n: number }>("SELECT integration_id, COUNT(*) AS n FROM clients WHERE integration_id IS NOT NULL AND deleted_at IS NULL GROUP BY integration_id"),
    webhookFormOptions(),
  ]);
  const sources: SourceRow[] = rows.map((r) => ({ id: r.id, key: r.source_key, label: r.label, isActive: Boolean(Number(r.is_active)), isSystem: Boolean(Number(r.is_system)), leads: Number(r.leads) }));
  const leadsBy = new Map(leadCounts.map((r) => [r.integration_id, Number(r.n)]));

  return (
    <SettingsFrame active="lead-sources" title="Lead sources & integrations" description="Where leads come from, and webhooks that bring leads in from property portals, your website forms and Zapier.">
      <Tabs
        active={tab}
        tabs={[
          { key: "sources", label: "Sources", href: "/admin/settings/lead-sources", count: sources.filter((s) => s.isActive).length },
          { key: "webhooks", label: "Webhooks", href: "/admin/settings/lead-sources?tab=webhooks", count: webhooks.length },
        ]}
      />

      {tab === "sources" ? (
        <LeadSourcesManager sources={sources} />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-sm text-[var(--s-muted)]">
              Each webhook has its own private URL. Paste it into the portal&apos;s lead-forwarding settings, your website form or a Zapier “Webhooks by Zapier” step. Leads are matched by
              phone number, so a repeat enquiry updates the existing lead instead of creating a duplicate.
            </p>
            <NewWebhookPanel sources={options.sourceOptions} stages={options.stageOptions} startOpen={sp.new === "1" && webhooks.length === 0} />
          </div>

          {webhooks.length ? (
            <ul className="grid gap-3">
              {webhooks.map((w) => {
                const failing = Boolean(w.last_error && (!w.last_received_at || (w.last_error_at && w.last_error_at > w.last_received_at)));
                const leads = leadsBy.get(w.id) ?? 0;
                return (
                  <li key={w.id}>
                    <Link
                      href={`/admin/settings/lead-sources/webhooks/${w.id}`}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-3xl bg-white p-4 shadow-[var(--s-shadow)] transition-colors hover:bg-[var(--s-hover)] sm:p-5"
                    >
                      <span className={`grid size-10 shrink-0 place-items-center rounded-2xl ${w.is_active ? "bg-[var(--s-brand-soft)] text-[var(--brand)]" : "bg-[var(--s-seg)] text-[var(--s-muted)]"}`} aria-hidden>
                        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                          <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
                        </svg>
                      </span>
                      <span className="min-w-0 flex-1 basis-56">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[var(--s-text)]">{w.name}</span>
                          <span className={`badge ${w.is_active ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-600"}`}>{w.is_active ? "On" : "Paused"}</span>
                          {failing && <span className="badge bg-red-50 text-red-700">Last delivery failed</span>}
                        </span>
                        <span className="mt-0.5 block text-xs text-[var(--s-muted)]">
                          {sourceLabel(options.sources, w.default_source)} · {w.desk ? deskLabel(w.desk) : "Desk per lead"}
                          {w.require_signature ? " · Signed" : ""}
                        </span>
                      </span>
                      <span className="text-right text-xs text-[var(--s-muted)]">
                        <span className="block font-bold text-[var(--s-text)] tabular-nums">
                          {leads.toLocaleString("en-IN")} lead{leads === 1 ? "" : "s"}
                        </span>
                        {w.last_received_at ? `Last lead ${formatDateTime(w.last_received_at)}` : "No leads yet"}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="rounded-3xl border border-dashed border-[var(--s-border-strong)] bg-white p-10 text-center">
              <p className="text-sm font-bold text-[var(--s-text)]">No webhooks yet</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-[var(--s-muted)]">
                Create one for each portal (99acres, MagicBricks, Housing.com, NoBroker), website form or Zap. Leads arrive in Clients, get assigned automatically and show on the timeline.
              </p>
            </div>
          )}
        </div>
      )}
    </SettingsFrame>
  );
}
