import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { sourceLabel } from "@/lib/lead-sources";
import { KEEP_EVENTS, MAX_BODY_BYTES, RATE_LIMIT_PER_MINUTE, deliveryStats, getWebhook, recentDeliveries, webhookUrl } from "@/lib/lead-integrations";
import type { LeadIntegrationOutcome } from "@/lib/types";
import { SettingsFrame } from "../../../SettingsNav";
import { CopyField } from "../../bits";
import { DeleteWebhookButton, SigningSecretPanel, TestPanel, WebhookActiveSwitch, WebhookSettingsForm, WebhookUrlPanel } from "../../WebhookForms";
import { webhookFormOptions } from "../../data";

export const metadata: Metadata = { title: "Webhook · Lead sources & integrations" };

const OUTCOME: Record<LeadIntegrationOutcome, { label: string; className: string }> = {
  created: { label: "New lead", className: "bg-emerald-50 text-emerald-700" },
  merged: { label: "Existing lead", className: "bg-sky-50 text-sky-700" },
  duplicate: { label: "Repeat, skipped", className: "bg-zinc-100 text-zinc-600" },
  rejected: { label: "Refused", className: "bg-amber-50 text-amber-800" },
  error: { label: "Failed", className: "bg-red-50 text-red-700" },
  test: { label: "Test", className: "bg-violet-50 text-violet-700" },
};

const FIELDS: [string, string][] = [
  ["name", "Full name; or first_name + last_name, full_name, contact_name"],
  ["phone", "Required. Indian mobile in any format (+91, 0, spaces); or mobile, contact_number, whatsapp"],
  ["email", "Email address"],
  ["message", "What they asked; or requirement, enquiry, comments, notes"],
  ["budget", "“45 lakh”, “1.2 Cr”, “40-50 L”, “25k”; or budget_min + budget_max"],
  ["locality", "Area they want; or location, area, preferred_location"],
  ["property_type", "Apartment, villa, house, plot, office, shop…"],
  ["bedrooms", "“2”, “3 BHK”; or bhk, configuration"],
  ["purpose", "Buy, rent, sell, rent out, invest"],
  ["property_ref", "A Brixora listing reference (e.g. BRX-2026-0038) to link the lead to it"],
  ["lead_id", "The sender's own id: repeats of the same id are skipped"],
  ["source", "Optional: a source name or key from the Sources tab, to override the default"],
];

function Card({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl bg-white p-5 shadow-[var(--s-shadow)] sm:p-6">
      <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-[var(--s-muted)]">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "bad" }) {
  return (
    <div className="rounded-2xl bg-[var(--s-seg)] px-4 py-3">
      <p className="text-xs font-bold text-[var(--s-muted)]">{label}</p>
      <p className={`mt-0.5 text-sm font-extrabold tabular-nums ${tone === "bad" ? "text-[var(--s-late)]" : "text-[var(--s-text)]"}`}>{value}</p>
    </div>
  );
}

export default async function WebhookPage({ params, searchParams }: PageProps<"/admin/settings/lead-sources/webhooks/[id]">) {
  await requireAdmin();
  const [{ id: idParam }, sp] = await Promise.all([params, searchParams]);
  const id = Number(idParam);
  const w = await getWebhook(id);
  if (!w) notFound();

  const [deliveries, stats, leads, options] = await Promise.all([
    recentDeliveries(w.id, 50),
    deliveryStats(w.id),
    db.count("SELECT COUNT(*) FROM clients WHERE integration_id = ? AND deleted_at IS NULL", [w.id]),
    webhookFormOptions(w.default_source),
  ]);
  const url = webhookUrl(w.token);
  const failing = Boolean(w.last_error && (!w.last_received_at || (w.last_error_at && w.last_error_at > w.last_received_at)));

  const sampleJson = `curl -X POST '${url}' \\
  -H 'Content-Type: application/json' \\
  -d '{"name":"Ravi Kumar","phone":"9845012345","email":"ravi@example.com","message":"2 BHK near Kadri","budget":"60-75 lakh","locality":"Kadri","property_type":"Apartment","purpose":"Buy","lead_id":"abc-123"}'`;
  const sampleForm = `curl -X POST '${url}?test=1' \\
  -d 'full_name=Asha Rao' -d 'mobile=098450 12345' -d 'requirement=1 BHK for rent' -d 'budget=25k'`;

  return (
    <SettingsFrame
      active="lead-sources"
      title={w.name}
      description={`Webhook · ${sourceLabel(options.sources, w.default_source)} · created ${formatDateTime(w.created_at)}`}
      actions={<WebhookActiveSwitch id={w.id} on={w.is_active} />}
    >
      <Link href="/admin/settings/lead-sources?tab=webhooks" className="inline-flex items-center gap-1 text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m15 18-6-6 6-6" />
        </svg>
        All webhooks
      </Link>

      {sp.created === "1" && (
        <p role="status" className="rounded-2xl bg-[var(--s-brand-soft)] px-4 py-3 text-sm font-bold text-[var(--brand)]">
          Webhook created. Copy the URL below into the portal, website form or Zap, then send a test lead.
        </p>
      )}
      {!w.is_active && <p className="rounded-2xl bg-zinc-100 px-4 py-3 text-sm font-bold text-zinc-700">Paused: deliveries are refused until you switch it back on.</p>}

      <Card title="Webhook URL" description="Send each lead as a POST request to this address.">
        <WebhookUrlPanel id={w.id} url={url} />
      </Card>

      <Card title="Activity">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Leads received" value={w.received_count.toLocaleString("en-IN")} />
          <Stat label="Leads now in CRM" value={leads.toLocaleString("en-IN")} />
          <Stat label="Last lead" value={w.last_received_at ? formatDateTime(w.last_received_at) : "Never"} />
          <Stat label="Refused / failed (7 days)" value={((stats.rejected ?? 0) + (stats.error ?? 0)).toLocaleString("en-IN")} tone={(stats.rejected ?? 0) + (stats.error ?? 0) ? "bad" : undefined} />
        </div>
        {failing && (
          <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
            <span className="font-bold">Last problem{w.last_error_at ? ` (${formatDateTime(w.last_error_at)})` : ""}:</span> {w.last_error}
          </p>
        )}
      </Card>

      <Card title="Test it" description="Runs a lead through this webhook's settings and shows what would be saved. Nothing is added to Clients.">
        <TestPanel id={w.id} sources={options.sourceOptions} />
      </Card>

      <Card title="Sending leads" description={`JSON, form fields (x-www-form-urlencoded) or multipart are all fine, up to ${MAX_BODY_BYTES / 1024} KB and ${RATE_LIMIT_PER_MINUTE} leads a minute.`}>
        <div className="space-y-4">
          <div>
            <p className="mb-1.5 text-xs font-bold text-[var(--s-muted)]">Example: JSON</p>
            <CopyField value={sampleJson} label="Sample curl with JSON" block />
          </div>
          <div>
            <p className="mb-1.5 text-xs font-bold text-[var(--s-muted)]">Example: form fields, as a dry run (?test=1 checks without creating a lead)</p>
            <CopyField value={sampleForm} label="Sample curl with form fields" block />
          </div>
          <details className="group">
            <summary className="cursor-pointer text-sm font-bold text-[var(--s-text)]">Fields that are understood</summary>
            <p className="mt-2 text-xs text-[var(--s-muted)]">Names are matched loosely (“Full Name”, “full_name” and “fullName” are the same). Nested objects and Facebook-style answer lists are read too. Anything else is kept on the lead&apos;s timeline under “Other details”, except anything that looks like a password or key.</p>
            <dl className="mt-3 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
              {FIELDS.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="font-mono text-xs font-bold text-[var(--s-text)] sm:pt-0.5">{k}</dt>
                  <dd className="mb-2 text-[var(--s-muted)] sm:mb-0">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-[var(--s-muted)]">
              Replies: <code className="font-mono">200 {`{"ok":true,"status":"received"}`}</code>; 422 when the phone number is missing or invalid; 401 for a bad signature; 410 while paused; 429 when
              sending too fast.
            </p>
          </details>
        </div>
      </Card>

      <Card title="Lead settings" description="How leads from this webhook are filed. Assignment rules (Automations → Lead routing) run first, then the desk's round-robin.">
        <WebhookSettingsForm
          v={{ id: w.id, name: w.name, desk: w.desk ?? "", clientType: w.client_type ?? "", stage: w.default_stage, source: w.default_source ?? "", requireSignature: w.require_signature }}
          sources={options.sourceOptions}
          stages={options.stageOptions}
          hasSecret={w.has_secret}
        />
      </Card>

      <Card title="Signing secret">
        <SigningSecretPanel id={w.id} hasSecret={w.has_secret} required={w.require_signature} url={url} />
      </Card>

      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-lg font-extrabold tracking-tight text-[var(--s-text)]">Recent deliveries</h2>
          <p className="text-xs text-[var(--s-muted)]">Newest first · the last {KEEP_EVENTS} are kept · phone numbers are masked</p>
        </div>
        {deliveries.length ? (
          <div className="overflow-hidden rounded-3xl bg-white shadow-[var(--s-shadow)]">
            <ul className="divide-y divide-[var(--s-border)]">
              {deliveries.map((d) => {
                const o = OUTCOME[d.outcome] ?? OUTCOME.error;
                return (
                  <li key={d.id} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:gap-4 sm:px-5">
                    <div className="flex shrink-0 items-center gap-2 sm:w-52">
                      <span className={`badge ${o.className}`}>{o.label}</span>
                      <span className="text-xs whitespace-nowrap text-[var(--s-muted)] tabular-nums">{formatDateTime(d.received_at)}</span>
                    </div>
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="break-words text-[var(--s-text)]">{d.summary ?? "—"}</p>
                      {d.error && <p className="text-xs font-bold text-[var(--s-late)]">{d.error}</p>}
                    </div>
                    {d.client_id && d.client_name && (
                      <Link href={`/admin/clients/${d.client_id}`} className="shrink-0 text-xs font-bold text-[var(--brand)] hover:underline">
                        {d.client_deleted ? "Lead (in Trash)" : "Open lead"} →
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <div className="rounded-3xl border border-dashed border-[var(--s-border-strong)] bg-white p-10 text-center text-sm font-semibold text-[var(--s-muted)]">
            Nothing received yet. Send a test lead above, or post to the URL from the portal.
          </div>
        )}
      </section>

      <Card title="Delete webhook" description="Removes the URL and its delivery log. Leads it brought in stay in Clients.">
        <DeleteWebhookButton id={w.id} name={w.name} leads={leads} />
      </Card>
    </SettingsFrame>
  );
}
