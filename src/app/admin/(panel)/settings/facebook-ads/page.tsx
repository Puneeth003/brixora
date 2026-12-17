import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { Empty, Table } from "@/components/admin/ui";
import { authSecretConfigured } from "@/lib/crypto";
import { deskLabel } from "@/lib/desks";
import { formatDateTime } from "@/lib/format";
import { DEFAULT_GRAPH_VERSION, FB_WEBHOOK_PATH, fbIntegrations, fbSetupGaps, PROCESSING_MARK, readFbConfig, recentFbEvents, type FbEventRow } from "@/lib/fb-lead-ads";
import { allSources, sourceLabel, sourceOptions } from "@/lib/lead-sources";
import { stageLabel, stageMap as loadStageMap, mergedStages } from "@/lib/lead-stages";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import { site } from "@/lib/site";
import type { LeadIntegration, LeadIntegrationOutcome } from "@/lib/types";
import { SettingsFrame } from "../SettingsNav";
import { AddFbPage, ConnectFbAccount, CopyField, FbAccountList, FbPageCard, RetryLeadButton, type FbAccountView, type FbPageView } from "./FbAdsManager";

export const metadata: Metadata = { title: "Facebook & Instagram ads" };

const OUTCOME: Record<LeadIntegrationOutcome, { label: string; tone: string }> = {
  created: { label: "New lead", tone: "bg-emerald-100 text-emerald-800" },
  merged: { label: "Existing lead", tone: "bg-sky-100 text-sky-800" },
  duplicate: { label: "Duplicate", tone: "bg-[var(--s-seg)] text-[var(--s-text-2)]" },
  rejected: { label: "Refused", tone: "bg-amber-100 text-amber-800" },
  error: { label: "Failed", tone: "bg-red-100 text-red-700" },
  test: { label: "Check", tone: "bg-[var(--s-seg)] text-[var(--s-text-2)]" },
};

// Settings → Facebook & Instagram ads (feature: Facebook / Instagram Lead Ads). Admin only.
export default async function FacebookAdsSettingsPage() {
  await requireAdmin();
  await connection();

  let rows: LeadIntegration[] = [];
  let events: FbEventRow[] = [];
  let dbError = false;
  try {
    [rows, events] = await Promise.all([fbIntegrations(), recentFbEvents(50)]);
  } catch (err) {
    console.error("[fb-lead-ads] settings load failed", err);
    dbError = true;
  }
  const [sources, stages] = await Promise.all([allSources(), loadStageMap()]);
  const callbackUrl = `${site.url}${FB_WEBHOOK_PATH}`;
  const localUrl = /localhost|127\.0\.0\.1/.test(site.url);
  const secretOk = authSecretConfigured();
  const typeLabel = (t: string | null) => CLIENT_TYPES.find((x) => x.value === t)?.label ?? null;

  const pages: FbPageView[] = rows.map((r) => {
    const cfg = readFbConfig(r);
    const stageName = stageLabel(r.desk ? stages[r.desk] : mergedStages(stages), r.default_stage);
    const summary = [
      r.desk ? deskLabel(r.desk) : "Desk per lead",
      typeLabel(r.client_type) ? `${typeLabel(r.client_type)}s` : "Type from answers",
      `starts in ${stageName}`,
      sourceLabel(sources, r.default_source ?? "facebook_ads"),
    ].join(" · ");
    return {
      id: r.id,
      name: r.name,
      pageId: r.page_id ?? "",
      desk: r.desk,
      clientType: r.client_type,
      stage: r.default_stage,
      source: r.default_source ?? "facebook_ads",
      isActive: Boolean(r.is_active),
      hasToken: Boolean(cfg?.pageAccessToken),
      hasSecret: Boolean(cfg?.appSecret),
      verifyToken: cfg?.verifyToken || null,
      graphVersion: cfg?.graphVersion ?? "",
      gaps: fbSetupGaps(r),
      summary,
      receivedCount: Number(r.received_count) || 0,
      lastReceived: r.last_received_at,
      lastError: r.last_error,
      lastErrorWhen: r.last_error_at,
      accountName: cfg?.accountName ?? null,
      accountId: cfg?.accountId ?? null,
    };
  });
  const pageName = new Map(rows.map((r) => [r.id, r.name]));
  const srcOptions = sourceOptions(sources, null);
  const connected = pages.some((p) => p.isActive && !p.gaps.length);
  const hasSavedSecret = rows.some((r) => Boolean(readFbConfig(r)?.appSecret));
  const accountMap = new Map<string, FbAccountView>();
  for (const p of pages) {
    if (!p.accountId) continue;
    const a = accountMap.get(p.accountId) ?? { id: p.accountId, name: p.accountName ?? "Facebook account", pages: [] };
    a.pages.push(p.name);
    accountMap.set(p.accountId, a);
  }
  const accountList = [...accountMap.values()];
  const accounts = accountList.map((a) => a.name);

  return (
    <SettingsFrame
      active="facebook-ads"
      title="Facebook & Instagram ads"
      description="Lead Ads form fills arrive in the CRM within seconds, on the right desk, assigned and on the timeline."
    >
      {!secretOk && (
        <section className="rounded-3xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
          <p className="font-bold">AUTH_SECRET isn&apos;t set on the server.</p>
          <p className="mt-1">Keys can&apos;t be stored encrypted until it is. Set it under Settings → Environment variables, then come back.</p>
        </section>
      )}
      {dbError && (
        <section className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <p className="font-bold">The lead integrations tables aren&apos;t ready yet.</p>
          <p className="mt-1">Run database migration 014 (CRM pipelines), then reload this page.</p>
        </section>
      )}

      {!dbError && (
        <section className="card p-6 sm:p-7">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-extrabold text-[var(--s-text)]">Status</h2>
            <span className={`badge ${connected ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{connected ? "Connected" : "Not connected"}</span>
          </div>
          <p className="mt-1 text-sm text-[var(--s-muted)]">
            {connected
              ? `${pages.filter((p) => p.isActive && !p.gaps.length).length} of ${pages.length} page${pages.length === 1 ? "" : "s"} ready to receive leads${accounts.length ? `, from ${accounts.length} Facebook account${accounts.length === 1 ? "" : "s"} (${accounts.join(", ")})` : ""}.`
              : pages.length
                ? "Finish the setup below: each page needs its page access token and the app secret."
                : "No Facebook page connected yet. Connect a Facebook account to pick its pages, or add a page by hand."}
          </p>
          <FbAccountList accounts={accountList} />
        </section>
      )}

      {!dbError && (
        <>
          {pages.map((p) => (
            <FbPageCard
              key={p.id}
              page={p}
              stageMap={stages}
              sources={sourceOptions(sources, p.source)}
              lastReceivedText={p.lastReceived ? formatDateTime(p.lastReceived) : "None yet"}
              lastErrorText={formatDateTime(p.lastErrorWhen)}
            />
          ))}
          {secretOk && (
            <div className="flex flex-col gap-4">
              <ConnectFbAccount sources={srcOptions} hasSavedSecret={hasSavedSecret} startOpen={!pages.length} />
              <AddFbPage key={pages.length} stageMap={stages} sources={srcOptions} startOpen={false} />
            </div>
          )}
        </>
      )}

      <section className="card p-6 sm:p-7">
        <h2 className="text-lg font-extrabold text-[var(--s-text)]">How to connect</h2>
        <p className="mt-1 text-sm text-[var(--s-muted)]">Once, in your Meta developer app (developers.facebook.com). Takes about ten minutes.</p>
        <div className="mt-5 grid gap-4">
          <CopyField label="Callback URL" value={callbackUrl} hint={localUrl ? "This is a local address. Meta can only reach the live site, so set this up from the live admin panel." : undefined} />
        </div>
        <ol className="mt-5 list-decimal space-y-3 pl-5 text-sm text-[var(--s-text-2)]">
          <li>
            In the Meta app, add the <b>Webhooks</b> product. Choose <b>Page</b>, press <b>Subscribe to this object</b>, paste the callback URL above and the <b>verify token</b> (shown on each page card after you connect a page; pages on the same app share one), then <b>Verify and save</b>. One callback serves every page and account.
          </li>
          <li>
            In the Page webhook fields, subscribe to <b>leadgen</b>.
          </li>
          <li>
            Copy the <b>App ID</b> and <b>app secret</b> from App settings → Basic. Get an <b>access token for each Facebook account</b> that manages your pages, with leads_retrieval,
            pages_show_list, pages_manage_metadata, pages_read_engagement and ads_management: Graph API Explorer → your app → Get User Access Token, or a system user in Business
            Settings → Users → System users (its token doesn&apos;t expire).
          </li>
          <li>
            Press <b>Connect a Facebook account</b>, paste the token, App ID and app secret, tick the pages and press <b>Connect</b>. Each page is subscribed to leads for you. Do the same
            for every other account. (Or add a single page by hand with its page ID and page access token.)
          </li>
          <li>
            In Business Settings → Integrations → <b>Leads access</b>, make sure this app (or its system user) is allowed to read the page&apos;s leads.
          </li>
          <li>
            Send a test lead with Meta&apos;s{" "}
            <a href="https://developers.facebook.com/tools/lead-ads-testing" target="_blank" rel="noopener noreferrer" className="font-bold text-[var(--brand)] underline">
              Lead Ads testing tool
            </a>
            . It shows up below and in{" "}
            <Link href="/admin/clients?source=facebook_ads" className="font-bold text-[var(--brand)] underline">
              Leads
            </Link>
            .
          </li>
        </ol>
        <div className="mt-5 rounded-2xl bg-[var(--s-seg)] px-4 py-3 text-xs text-[var(--s-text-2)]">
          <p className="font-bold text-[var(--s-text)]">What happens to each form fill</p>
          <p className="mt-1">
            Name, phone and email fill the lead. Answers about budget, BHK, property type, locality and buy / rent fill the requirement; answers whose question matches a custom lead field fill
            that field; every answer goes on the timeline. A phone number already in the CRM adds to that lead instead of making a new one (and brings it back from Trash or reopens it if
            closed). New leads are assigned by your rules in Teams &amp; assignment, then the desk round-robin. Only Indian mobile numbers are accepted. Default Graph API version:{" "}
            {DEFAULT_GRAPH_VERSION}.
          </p>
        </div>
      </section>

      {!dbError && (
        <section>
          <h2 className="mb-3 text-lg font-extrabold text-[var(--s-text)]">Recent deliveries</h2>
          {events.length ? (
            <Table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Page</th>
                  <th>Result</th>
                  <th>Details</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {events.map((e) => {
                  const processing = e.outcome === "error" && e.error === PROCESSING_MARK;
                  const o = processing ? { label: "Working", tone: "bg-sky-100 text-sky-800" } : OUTCOME[e.outcome];
                  return (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap text-[var(--s-muted)]">{formatDateTime(e.received_at)}</td>
                      <td className="whitespace-nowrap">{pageName.get(e.integration_id) ?? "—"}</td>
                      <td>
                        <span className={`badge ${o.tone}`}>{o.label}</span>
                      </td>
                      <td className="min-w-[16rem]">
                        <p className="text-[var(--s-text)]">{e.summary ?? "—"}</p>
                        {e.error && !processing && <p className="mt-0.5 text-xs text-[var(--s-late)]">{e.error}</p>}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        {e.client_id ? (
                          <Link href={`/admin/clients/${e.client_id}`} className="text-xs font-bold text-[var(--brand)] hover:underline">
                            {e.client_name ? `Open ${e.client_name.split(" ")[0]}` : "Open lead"}
                          </Link>
                        ) : e.outcome === "error" && e.external_id ? (
                          <RetryLeadButton eventId={e.id} />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          ) : (
            <Empty>No deliveries yet. Leads from your ads, Meta&apos;s verification and any refused deliveries show up here.</Empty>
          )}
        </section>
      )}
    </SettingsFrame>
  );
}
