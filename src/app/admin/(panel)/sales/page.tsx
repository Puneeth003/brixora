import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { deskLabel, isDesk, type Desk } from "@/lib/desks";
import { activeDesk, canSwitchDesk } from "@/lib/desks-server";
import { istDayKey, loadSalesDashboard, resolvePeriod } from "@/lib/sales-dashboard";
import { nowMs } from "@/lib/time";
import { formatDuration, money, percent } from "@/components/sales/format";
import { KPI_ICONS, KpiTile } from "@/components/sales/KpiTile";
import { HotList, Leaderboard, Panel, SlaList, SourceTable, TemperatureGauge } from "@/components/sales/Panels";
import { RecentLeads } from "@/components/sales/RecentLeads";
import { SalesFilters } from "@/components/sales/SalesFilters";
import { StageChart } from "@/components/sales/StageChart";
import { TrendChart } from "@/components/sales/TrendChart";
import "@/styles/sales-overview.css";

export const metadata: Metadata = { title: "Sales overview" };

// Leads → Sales dashboard, laid out like Luca's "Sales Overview": header with period and
// desk filters, KPI cards, Leads by Stage + Lead Temperature, Recent leads, then the
// Brixora extras (trend, sources, leaderboard, over-the-limit and hot leads). Admins see
// every desk and agent (desk filter, defaulting to the sidebar's Sale / Rent choice);
// team managers / TLs their team; agents their own leads on their desk. Read-only.

export default async function SalesDashboardPage({ searchParams }: PageProps<"/admin/sales">) {
  const staff = await requireStaff();
  await connection();
  const now = nowMs();
  const sp = await searchParams;

  const isAdmin = staff.role === "admin";
  const canPickDesk = canSwitchDesk(staff);
  const deskParam = typeof sp.desk === "string" ? sp.desk : undefined;
  const desk: Desk | null = canPickDesk
    ? deskParam === "all"
      ? null
      : isDesk(deskParam)
        ? deskParam
        : await activeDesk(staff)
    : await activeDesk(staff);

  const period = resolvePeriod(sp, now);
  const data = await loadSalesDashboard(staff, desk, period, now);
  const { current: cur, previous: prev, pipeline } = data;

  const deskValue = desk ?? "all";
  const cmp = (current: number, previous: number) => ({ current, previous, label: "Previous period" });
  const closed = cur.won + cur.lost;
  const prevClosed = prev.won + prev.lost;
  const winRate = closed ? Math.round((cur.won / closed) * 100) : 0;
  const prevWinRate = prevClosed ? Math.round((prev.won / prevClosed) * 100) : 0;

  const who = isAdmin ? "the whole team" : "your leads (and your team's, if you lead one)";
  const showDesk = desk === null;
  const scopeLabel = desk ? deskLabel(desk) : isAdmin ? "All desks" : null;

  return (
    <div className="so-wrap">
      <div className="so-head">
        <div>
          <h1>Sales Overview</h1>
          <div className="so-sub">
            {period.label}
            {scopeLabel && ` · ${scopeLabel}`} · CRM summary and pipeline activity for {who}.
          </div>
        </div>
        <SalesFilters
          period={period.key}
          periodLabel={period.label}
          fromDay={period.fromDay}
          toDay={period.toDay}
          today={istDayKey(now)}
          desk={deskValue}
          canPickDesk={canPickDesk}
        />
      </div>

      <div className="so-kpis">
        <KpiTile
          featured
          label="New leads"
          value={cur.newLeads.toLocaleString("en-IN")}
          icon={KPI_ICONS.users}
          compare={cmp(cur.newLeads, prev.newLeads)}
          hint={
            <>
              Open pipeline: <b>{pipeline.open.toLocaleString("en-IN")} leads</b>
            </>
          }
          href="/admin/clients"
        />
        <KpiTile
          label="Contacted"
          value={cur.contacted.toLocaleString("en-IN")}
          icon={KPI_ICONS.phone}
          color="#6941c6"
          tint="#f4f3ff"
          compare={cmp(cur.contacted, prev.contacted)}
          hint={
            cur.newLeads ? (
              <>
                <b>{percent(cur.newContacted, cur.newLeads)}</b> of new leads contacted
              </>
            ) : (
              "First call, WhatsApp, email or meeting"
            )
          }
        />
        <KpiTile
          label="Site visits done"
          value={cur.visitsDone.toLocaleString("en-IN")}
          icon={KPI_ICONS.visit}
          color="#0e9384"
          tint="#f0fdf9"
          compare={cmp(cur.visitsDone, prev.visitsDone)}
          hint="Buyer and tenant visits marked done"
          href="/admin/visits"
        />
        <KpiTile
          label="Deals closed"
          value={cur.dealsClosed.toLocaleString("en-IN")}
          icon={KPI_ICONS.handshake}
          color="#067647"
          tint="#ecfdf3"
          compare={cmp(cur.dealsClosed, prev.dealsClosed)}
          hint={
            pipeline.dealsInProgress ? (
              <>
                <b>{pipeline.dealsInProgress}</b> in progress · <b>{money(pipeline.expectedFee)}</b> fee expected
              </>
            ) : (
              <>
                Deal value <b>{money(cur.dealValue)}</b>
              </>
            )
          }
          href={isAdmin ? `/admin/deals?tab=closed&desk=${deskValue}` : undefined}
        />
        <KpiTile
          label="Conversion"
          value={closed ? `${winRate}%` : "—"}
          icon={KPI_ICONS.percent}
          color="#c11574"
          tint="#fdf2fa"
          compare={closed && prevClosed ? cmp(winRate, prevWinRate) : null}
          hint={
            closed ? (
              <>
                Won <b>{cur.won}</b> of <b>{closed}</b> closed · {cur.lost} lost
              </>
            ) : (
              "No leads won or lost in this period"
            )
          }
        />
        <KpiTile
          label="Pipeline value"
          value={money(pipeline.value)}
          icon={KPI_ICONS.rupee}
          color="#175cd3"
          tint="#eff8ff"
          badge={{ text: `${pipeline.open.toLocaleString("en-IN")} open`, tone: "neutral" }}
          hint={
            pipeline.valued ? (
              <>
                <b>{pipeline.valued}</b> of {pipeline.open} open leads have a deal value
              </>
            ) : (
              "Add a deal value on open leads to see this"
            )
          }
        />
        <KpiTile
          label="Fee earned"
          value={money(cur.feeEarned)}
          icon={KPI_ICONS.wallet}
          color="#b54708"
          tint="#fffaeb"
          compare={cmp(Math.round(cur.feeEarned), Math.round(prev.feeEarned))}
          hint={
            <>
              Received <b>{money(cur.feeReceived)}</b> on deals closed
            </>
          }
        />
        <KpiTile
          label="First response"
          value={formatDuration(cur.avgFirstContactSec)}
          icon={KPI_ICONS.clock}
          color="#d92d20"
          tint="#fef3f2"
          goodWhen="down"
          compare={
            cur.avgFirstContactSec !== null && prev.avgFirstContactSec !== null
              ? cmp(Math.round(cur.avgFirstContactSec / 60), Math.round(prev.avgFirstContactSec / 60))
              : null
          }
          badge={pipeline.overdue ? { text: `${pipeline.overdue} overdue`, tone: "down" } : undefined}
          hint={
            pipeline.notContacted || pipeline.overdue ? (
              <>
                <b>{pipeline.notContacted}</b> not contacted · <b>{pipeline.overdue}</b> follow-ups overdue
              </>
            ) : (
              "Average from arrival to first contact"
            )
          }
          href={pipeline.overdue ? "/admin/clients?tab=due" : undefined}
        />
      </div>

      <div className="so-main">
        <StageChart bars={data.stages} funnel={data.funnel} periodLabel={period.key === "custom" ? "Period" : period.label} />
        <TemperatureGauge mix={data.temperature} />
      </div>

      <RecentLeads leads={data.recent} showDesk={showDesk} />

      <Panel
        title="Trend"
        description={`New leads, first contacts and wins ${period.bucket === "week" ? "per week" : "per day"}, India time.`}
      >
        <TrendChart points={data.trend} />
      </Panel>

      <Panel
        title="Leads by source"
        description="Leads that came in this period: how many were contacted and won so far."
        action={<span className="so-tag">{data.sources.length} {data.sources.length === 1 ? "source" : "sources"}</span>}
        flush
      >
        <SourceTable rows={data.sources} />
      </Panel>

      <Panel
        title="Leaderboard"
        description="Leads assigned and first contacted, visits done, wins and deals closed in this period. Avg response is from a lead arriving to its first contact; overdue is follow-ups past due now."
        flush
      >
        <Leaderboard rows={data.agents} me={staff.userId} showDesk={showDesk} />
      </Panel>

      <div className="so-two">
        <Panel
          title="Over the time limit"
          description="Open leads that have sat in a stage longer than the stage allows."
          action={data.sla.total > 0 ? <span className="so-tag so-tag-red">{data.sla.total}</span> : undefined}
          flush
        >
          <SlaList rows={data.sla.rows} total={data.sla.total} showDesk={showDesk} />
          {isAdmin && (
            <p className="so-foot">
              <span>
                Time limits are set per stage in{" "}
                <Link href="/admin/settings/lead-stages" className="so-link">
                  Settings → Lead stages
                </Link>
                .
              </span>
            </p>
          )}
        </Panel>

        <Panel
          title="Hot leads"
          description="Open leads marked hot, closest to closing first."
          action={data.hot.total > 0 ? <span className="so-tag so-tag-amber">{data.hot.total}</span> : undefined}
          flush
        >
          <HotList rows={data.hot.rows} total={data.hot.total} now={now} showDesk={showDesk} />
        </Panel>
      </div>
    </div>
  );
}
