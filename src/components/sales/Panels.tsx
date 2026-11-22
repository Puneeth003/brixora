import Link from "next/link";
import { deskLabel } from "@/lib/desks";
import { formatDateTime, formatPrice } from "@/lib/format";
import type { AgentRow, HotRow, SlaRow, SourceRow, TemperatureMix } from "@/lib/sales-dashboard";
import { avatarColor, formatDuration, formatHours, initials, leadHref, money, percent } from "./format";

// Sales Overview panels (server components) in Luca's card style: lead temperature
// gauge, sources, leaderboard, leads over their stage's time limit and hot leads.
// Data comes from src/lib/sales-dashboard.ts.

export function Panel({
  title,
  description,
  action,
  children,
  className = "",
  flush = false,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Children run edge to edge (tables, lists) instead of inside the padded body. */
  flush?: boolean;
}) {
  return (
    <section className={`so-card ${className}`}>
      <div className="so-ph">
        <div className="min-w-0">
          <h2>{title}</h2>
          {description && <p className="so-ph-sub">{description}</p>}
        </div>
        {action}
      </div>
      {flush ? <div className="mt-3.5">{children}</div> : <div className="so-body">{children}</div>}
    </section>
  );
}

function Stage({ label, color }: { label: string; color: string }) {
  return (
    <span className="so-stage" style={{ "--c": color } as React.CSSProperties}>
      <span className="so-stage-dot" />
      {label}
    </span>
  );
}

const stageOf = (r: { stage?: { label: string; color: string }; status: string }) => ({
  label: r.stage?.label ?? r.status.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
  color: r.stage?.color ?? "#475467",
});

// ---------------------------------------------------------------------------
// Lead temperature (semicircle gauge of the hot share)
// ---------------------------------------------------------------------------

const GR = 80;
const GLEN = Math.PI * GR;

export function TemperatureGauge({ mix }: { mix: TemperatureMix }) {
  const hotShare = mix.total ? Math.round((mix.hot * 100) / mix.total) : 0;
  const fill = GLEN * (1 - Math.max(0, Math.min(100, hotShare)) / 100);
  return (
    <section className="so-card">
      <div className="so-ph">
        <h2>Lead Temperature</h2>
        <span className="so-tag">Hot share</span>
      </div>
      <div className="gauge-wrap">
        <div className="gauge">
          <svg viewBox="0 0 200 112" role="img" aria-label={`${hotShare}% of open leads are hot`}>
            <defs>
              <linearGradient id="soGauge" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#fca5a5" />
                <stop offset="100%" stopColor="#dc2626" />
              </linearGradient>
            </defs>
            <path d="M20 100 A 80 80 0 0 1 180 100" fill="none" stroke="#eef0f3" strokeWidth={16} strokeLinecap="round" />
            {mix.hot > 0 && (
              <path
                d="M20 100 A 80 80 0 0 1 180 100"
                fill="none"
                stroke="url(#soGauge)"
                strokeWidth={16}
                strokeLinecap="round"
                strokeDasharray={GLEN.toFixed(1)}
                strokeDashoffset={fill.toFixed(1)}
              />
            )}
          </svg>
          <div className="gauge-center">
            <div className="gauge-pct">{hotShare}%</div>
            <div className="gauge-cap">
              {mix.hot.toLocaleString("en-IN")} hot {mix.hot === 1 ? "lead" : "leads"}
            </div>
          </div>
        </div>
      </div>
      <div className="gauge-sub">
        <Link className="gsub" href="/admin/clients?temp=warm">
          <div className="gsub-lbl">Warm</div>
          <div className="gsub-val" style={{ color: "#d97706" }}>
            {mix.warm.toLocaleString("en-IN")}
          </div>
        </Link>
        <Link className="gsub" href="/admin/clients?temp=cold">
          <div className="gsub-lbl">Cold</div>
          <div className="gsub-val" style={{ color: "#2563eb" }}>
            {mix.cold.toLocaleString("en-IN")}
          </div>
        </Link>
      </div>
      <p className="gauge-foot">
        Of {mix.total.toLocaleString("en-IN")} open {mix.total === 1 ? "lead" : "leads"}
        {mix.unset > 0 && `; ${mix.unset.toLocaleString("en-IN")} not rated yet`}.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

export function SourceTable({ rows }: { rows: SourceRow[] }) {
  if (!rows.length) return <div className="so-empty">No new leads in this period.</div>;
  const max = Math.max(...rows.map((r) => r.leads));
  return (
    <div className="so-scroll">
      <table className="so-table" style={{ minWidth: 620 }}>
        <thead>
          <tr>
            <th>Source</th>
            <th className="r">Leads</th>
            <th className="r">Contacted</th>
            <th className="r">Won</th>
            <th className="r">Conversion</th>
            <th className="r">First contact</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td style={{ width: "34%" }}>
                <div className="truncate font-semibold">{r.label}</div>
                <div className="mtrack">
                  <span style={{ width: `${(r.leads / max) * 100}%` }} />
                </div>
              </td>
              <td className="r num strong">{r.leads}</td>
              <td className="r num">
                {r.contacted} <span style={{ color: "#667085", fontSize: 12 }}>{percent(r.contacted, r.leads)}</span>
              </td>
              <td className="r num">{r.won}</td>
              <td className="r num">
                <span className="pill" style={{ background: r.won ? "#ecfdf3" : "#f2f4f7", color: r.won ? "#067647" : "#475467" }}>
                  {percent(r.won, r.leads)}
                </span>
              </td>
              <td className="r num whitespace-nowrap">{formatDuration(r.avgFirstContactSec)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

const MEDALS = ["#d4a017", "#9ca3af", "#b87333"];

export function Leaderboard({ rows, me, showDesk }: { rows: AgentRow[]; me: string; showDesk: boolean }) {
  if (!rows.length) return <div className="so-empty">No team members to show.</div>;
  const ranked = rows.filter((x) => x.id);
  return (
    <div className="so-scroll">
      <table className="so-table" style={{ minWidth: 860 }}>
        <thead>
          <tr>
            <th style={{ width: 48 }}>#</th>
            <th>Agent</th>
            <th className="r">Leads</th>
            <th className="r">Contacted</th>
            <th className="r">Avg response</th>
            <th className="r">Visits done</th>
            <th className="r">Won</th>
            <th className="r">Deals</th>
            <th className="r">Fee</th>
            <th className="r">Overdue</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const rank = r.id ? ranked.indexOf(r) : -1;
            const scored = r.fee + r.deals + r.won > 0;
            return (
              <tr key={r.id ?? "none"} className={r.id === me ? "is-me" : undefined}>
                <td>
                  {rank >= 0 && rank < 3 && scored ? (
                    <span className="so-rank" style={{ background: MEDALS[rank] }} aria-label={`Rank ${rank + 1}`}>
                      {rank + 1}
                    </span>
                  ) : (
                    <span className="so-rank-plain">{r.id ? rank + 1 : "—"}</span>
                  )}
                </td>
                <td>
                  <div className="so-lead">
                    <span className="avatar avatar-sm" style={{ background: r.id ? avatarColor(r.name) : "#cbd5e1" }} aria-hidden>
                      {r.id ? initials(r.name) : "?"}
                    </span>
                    <div className="so-lead-main">
                      <Link href={`/admin/clients?agent=${r.id ?? "none"}`} className="so-lead-name" style={r.id ? undefined : { fontStyle: "italic", color: "#667085" }}>
                        {r.name}
                        {r.id === me && <span style={{ marginLeft: 6, fontSize: 12, fontWeight: 500, color: "#667085" }}>(you)</span>}
                      </Link>
                      <div className="so-lead-sub">
                        {r.open} open
                        {showDesk && r.desk && ` · ${deskLabel(r.desk)}`}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="r num">{r.leads}</td>
                <td className="r num">{r.contacted}</td>
                <td className="r num whitespace-nowrap">{formatDuration(r.avgFirstContactSec)}</td>
                <td className="r num">{r.visits}</td>
                <td className="r num">{r.won}</td>
                <td className="r num strong">{r.deals}</td>
                <td className="r num strong whitespace-nowrap">{r.fee ? money(r.fee) : <span className="so-dash">—</span>}</td>
                <td className={`r num ${r.overdue ? "so-late" : ""}`}>{r.overdue}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Over the stage time limit, and hot leads
// ---------------------------------------------------------------------------

function Owner({ name }: { name: string | null }) {
  return name ? <span>{name}</span> : <span className="so-unassigned">Unassigned</span>;
}

export function SlaList({ rows, total, showDesk }: { rows: SlaRow[]; total: number; showDesk: boolean }) {
  if (!rows.length) return <div className="so-empty">Every lead is within its stage&apos;s time limit.</div>;
  return (
    <>
      <ul className="so-list">
        {rows.map((r) => {
          const s = stageOf(r);
          return (
            <li key={r.id}>
              <span className="avatar avatar-sm" style={{ background: avatarColor(r.name) }} aria-hidden>
                {initials(r.name)}
              </span>
              <div className="min-w-0 flex-1">
                <Link href={leadHref(r.id)} className="so-lead-name">
                  {r.name}
                </Link>
                <div className="so-list-meta">
                  <Stage label={s.label} color={s.color} />
                  {showDesk && <span>{deskLabel(r.desk)}</span>}
                  <Owner name={r.agent} />
                </div>
              </div>
              <div className="so-list-right">
                <div className="so-late num" style={{ fontSize: 13 }}>
                  {formatHours(r.overHours)} over
                </div>
                {r.stage?.slaHours && <div style={{ fontSize: 11, color: "#667085" }}>limit {formatHours(r.stage.slaHours)}</div>}
              </div>
            </li>
          );
        })}
      </ul>
      {total > rows.length && <p className="so-foot">and {total - rows.length} more over the limit.</p>}
    </>
  );
}

export function HotList({ rows, total, now, showDesk }: { rows: HotRow[]; total: number; now: number; showDesk: boolean }) {
  return (
    <>
      {rows.length === 0 ? (
        <div className="so-empty">No hot leads right now. Mark a lead hot from its page.</div>
      ) : (
        <ul className="so-list">
          {rows.map((r) => {
            const s = stageOf(r);
            const due = r.nextFollowUp ? Date.parse(r.nextFollowUp) : null;
            return (
              <li key={r.id}>
                <span className="avatar avatar-sm" style={{ background: avatarColor(r.name) }} aria-hidden>
                  {initials(r.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Link href={leadHref(r.id)} className="so-lead-name">
                      {r.name}
                    </Link>
                    {r.aboutToConvert && (
                      <span className="pill shrink-0" style={{ background: "#ecfdf3", color: "#067647" }}>
                        Closing soon
                      </span>
                    )}
                  </div>
                  <div className="so-list-meta">
                    <Stage label={s.label} color={s.color} />
                    {showDesk && <span>{deskLabel(r.desk)}</span>}
                    <Owner name={r.agent} />
                    {due !== null && (
                      <span className={due < now ? "so-late" : undefined}>
                        {due < now ? "Overdue · " : "Follow-up "}
                        {formatDateTime(r.nextFollowUp)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="so-list-right num" style={{ fontSize: 13, fontWeight: 800 }}>
                  {r.dealValue ? formatPrice(r.dealValue, r.listingType ?? undefined) : <span className="so-dash">—</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="so-foot">
        {total > rows.length && <span>and {total - rows.length} more hot leads.</span>}
        <Link href="/admin/clients?temp=hot" className="so-link">
          See hot leads in Leads →
        </Link>
      </p>
    </>
  );
}
