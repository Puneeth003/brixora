"use client";

import { useEffect, useRef, useState } from "react";
import type { TrendPoint } from "@/lib/sales-dashboard";

// Inline SVG line chart (no chart library): new leads, first contacts and wins per day
// or week. Drawn in real pixels for the card's width (ResizeObserver) so labels stay
// readable on phones; hovering / tapping a column shows that bucket's numbers.

const SERIES = [
  { key: "newLeads", label: "New leads", color: "#2563eb" },
  { key: "contacted", label: "Contacted", color: "#8b5cf6" },
  { key: "won", label: "Won", color: "#10b981" },
] as const;

const HEIGHT = 230;
const PAD = { top: 14, right: 12, bottom: 30, left: 34 };

function niceMax(v: number) {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

export function TrendChart({ points }: { points: TrendPoint[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const total = points.reduce((s, p) => s + p.newLeads + p.contacted + p.won, 0);
  const max = niceMax(Math.max(0, ...points.flatMap((p) => [p.newLeads, p.contacted, p.won])));
  const innerW = width - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const step = points.length > 1 ? innerW / (points.length - 1) : 0;
  const x = (i: number) => PAD.left + (points.length > 1 ? i * step : innerW / 2);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  // Room for roughly one label per 70px.
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(innerW / 70))));
  const colW = points.length > 1 ? step : innerW;
  const active = hover !== null ? points[hover] : null;

  return (
    <div>
      <div className="so-legend">
        {SERIES.map((s) => (
          <span key={s.key}>
            <i aria-hidden style={{ background: s.color }} />
            {s.label}
            <b>{points.reduce((sum, p) => sum + p[s.key], 0)}</b>
          </span>
        ))}
      </div>
      <div ref={ref} className="relative w-full">
        {total === 0 && (
          <p className="absolute inset-0 grid place-items-center text-[13px] text-[#98a2b3]">Nothing in this period yet.</p>
        )}
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`Trend: ${SERIES.map((s) => `${s.label} ${points.reduce((sum, p) => sum + p[s.key], 0)}`).join(", ")}`}
          className="block max-w-full"
          onMouseLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="#eef0f3" strokeDasharray={t === 0 ? undefined : "3 4"} />
              <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#98a2b3" className="tabular-nums">
                {Number.isInteger(t) ? t : t.toFixed(1)}
              </text>
            </g>
          ))}
          {points.map((p, i) => {
            const last = points.length - 1;
            // Every labelEvery-th bucket, plus the last one when it isn't crowding the one before.
            const show = i % labelEvery === 0 || (i === last && last % labelEvery >= labelEvery * 0.6);
            return show ? (
              <text key={p.key} x={x(i)} y={HEIGHT - 9} textAnchor="middle" fontSize={11} fill="#98a2b3">
                {p.label.replace(/^Week of /, "")}
              </text>
            ) : null;
          })}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} stroke="#d0d5dd" strokeDasharray="3 3" />}
          <defs>
            <linearGradient id="soTrendArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2563eb" stopOpacity={0.16} />
              <stop offset="100%" stopColor="#2563eb" stopOpacity={0} />
            </linearGradient>
          </defs>
          {points.length > 1 && (
            <polygon
              fill="url(#soTrendArea)"
              points={`${x(0)},${y(0)} ${points.map((p, i) => `${x(i)},${y(p.newLeads)}`).join(" ")} ${x(points.length - 1)},${y(0)}`}
            />
          )}
          {SERIES.map((s) => (
            <g key={s.key}>
              <polyline
                fill="none"
                stroke={s.color}
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={points.map((p, i) => `${x(i)},${y(p[s.key])}`).join(" ")}
              />
              {(points.length <= 35 || hover !== null) &&
                points.map((p, i) =>
                  points.length <= 35 || i === hover ? (
                    <circle key={p.key} cx={x(i)} cy={y(p[s.key])} r={i === hover ? 4 : 2.5} fill="#fff" stroke={s.color} strokeWidth={2} />
                  ) : null,
                )}
            </g>
          ))}
          {points.map((p, i) => (
            <rect
              key={p.key}
              x={x(i) - colW / 2}
              y={PAD.top}
              width={colW}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onClick={() => setHover(i)}
            >
              <title>{`${p.label}: ${p.newLeads} new, ${p.contacted} contacted, ${p.won} won`}</title>
            </rect>
          ))}
        </svg>
        {active && hover !== null && (
          <div
            className="so-tip"
            style={{ left: Math.min(Math.max(0, x(hover) + 10), width - 176) }}
          >
            <p className="mb-1 font-bold text-[#101828]">{active.label}</p>
            {SERIES.map((s) => (
              <p key={s.key} className="flex items-center justify-between gap-2 text-[#475467]">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="size-2 rounded-full" style={{ background: s.color }} />
                  {s.label}
                </span>
                <span className="font-bold tabular-nums">{active[s.key]}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
