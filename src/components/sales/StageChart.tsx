"use client";

import { useState } from "react";
import type { FunnelStep, StageBar } from "@/lib/sales-dashboard";
import { percent } from "./format";

// "Leads by Stage" in Luca's vertical-bar look. Two views of the desk's stages:
// Pipeline = open leads in each stage right now; This period = how far the leads that
// came in this period got (funnel: each lead counts at every stage up to its furthest).

export function StageChart({
  bars,
  funnel,
  periodLabel,
}: {
  bars: StageBar[];
  funnel: { steps: FunnelStep[]; cohort: number; lost: number };
  periodLabel: string;
}) {
  const [view, setView] = useState<"pipeline" | "period">("pipeline");
  const openTotal = bars.reduce((s, b) => s + b.count, 0);

  const cols =
    view === "pipeline"
      ? bars.map((b) => ({ key: b.key, label: b.label, color: b.color, value: b.count, sub: null as string | null }))
      : funnel.steps.map((s, i) => ({
          key: s.key,
          label: s.label,
          color: s.color,
          value: s.reached,
          sub: i === 0 ? null : percent(s.reached, funnel.steps[0].reached || funnel.cohort),
        }));
  const max = Math.max(1, ...cols.map((c) => c.value));
  const empty = view === "pipeline" ? openTotal === 0 : funnel.cohort === 0;

  return (
    <section className="so-card">
      <div className="so-ph">
        <h2>Leads by Stage</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="so-mini-seg" role="tablist" aria-label="Stage view">
            <button type="button" role="tab" aria-selected={view === "pipeline"} className={view === "pipeline" ? "is-on" : ""} onClick={() => setView("pipeline")}>
              Pipeline
            </button>
            <button type="button" role="tab" aria-selected={view === "period"} className={view === "period" ? "is-on" : ""} onClick={() => setView("period")}>
              {periodLabel}
            </button>
          </div>
          <span className="so-tag">
            {view === "pipeline"
              ? `${openTotal.toLocaleString("en-IN")} open`
              : `${funnel.cohort.toLocaleString("en-IN")} new`}
          </span>
        </div>
      </div>
      {empty ? (
        <div className="so-empty">{view === "pipeline" ? "No open leads right now." : "No new leads in this period."}</div>
      ) : (
        <div className="bars" key={view}>
          {cols.map((c, i) => {
            const h = Math.round((c.value * 100) / max);
            return (
              <div className="bar-col" key={c.key} title={`${c.label}: ${c.value}`}>
                <div className="bar-track">
                  <div
                    className="bar"
                    style={{ height: `${Math.max(h, c.value ? 4 : 1)}%`, background: c.value ? c.color : "#e4e7ec", animationDelay: `${i * 60}ms` }}
                  >
                    {c.value > 0 && <span className="bar-cap">{c.value.toLocaleString("en-IN")}</span>}
                  </div>
                </div>
                <div className="bar-lbl">{c.label}</div>
                {c.sub && <div className="bar-pct">{c.sub}</div>}
              </div>
            );
          })}
        </div>
      )}
      <p className="so-note">
        {view === "pipeline"
          ? "Open leads by the stage they are in now."
          : `Of the leads that came in, how many reached each stage (percent of the first).${funnel.lost ? ` ${funnel.lost} lost since.` : ""}`}
      </p>
    </section>
  );
}
