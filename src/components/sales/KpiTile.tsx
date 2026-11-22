import Link from "next/link";
import { change } from "./format";

// One KPI card on the Sales Overview, in Luca's style: label with an icon circle on the
// right, a big number with a change pill beside it, and a short line underneath.
// `goodWhen` says which direction is good news, so a slower response shows red when it
// went up. `featured` is the green gradient card that leads the row.

export function KpiTile({
  label,
  value,
  hint,
  compare,
  goodWhen = "up",
  badge,
  href,
  color = "#175cd3",
  tint,
  icon,
  featured = false,
}: {
  label: string;
  value: string | number;
  hint?: React.ReactNode;
  compare?: { current: number; previous: number; label: string } | null;
  goodWhen?: "up" | "down";
  /** Shown instead of the change pill (e.g. "12 open"). */
  badge?: { text: string; tone?: "up" | "down" | "neutral" };
  href?: string;
  color?: string;
  tint?: string;
  /** SVG path data (24×24, stroked). */
  icon: string;
  featured?: boolean;
}) {
  const delta = compare ? change(compare.current, compare.previous) : null;
  const good = delta && delta.dir !== "flat" && delta.dir === goodWhen;
  const bad = delta && delta.dir !== "flat" && delta.dir !== goodWhen;
  const body = (
    <>
      <div className="kpi-row1">
        <span className="kpi-label">{label}</span>
        <span className="kpi-ic" aria-hidden style={featured ? undefined : { background: tint ?? `color-mix(in srgb, ${color} 10%, #fff)`, color }}>
          <svg fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <path d={icon} />
          </svg>
        </span>
      </div>
      <div className="kpi-mid">
        <span className="kpi-val">{value}</span>
        {delta ? (
          <span
            className={`kpi-delta ${good ? "kpi-up" : bad ? "kpi-down" : "kpi-flat"}`}
            title={compare ? `${compare.label}: ${compare.previous.toLocaleString("en-IN")}` : undefined}
          >
            {delta.dir !== "flat" && (
              <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                {delta.dir === "up" ? <path d="M6 10V2M2.5 5.5 6 2l3.5 3.5" /> : <path d="M6 2v8M2.5 6.5 6 10l3.5-3.5" />}
              </svg>
            )}
            {delta.text}
          </span>
        ) : (
          badge && <span className={`kpi-delta kpi-${badge.tone ?? "neutral"}`}>{badge.text}</span>
        )}
      </div>
      {hint && <div className="kpi-foot">{hint}</div>}
    </>
  );
  const cls = `so-card kpi${featured ? " feat" : ""}`;
  return href ? (
    <Link href={href} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export const KPI_ICONS = {
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  visit: "M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  percent: "M19 5 5 19M7.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM16.5 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
  pipeline: "M3 5h18l-7 8v6l-4 2v-8z",
  rupee: "M6 4h12M6 9h12M13.5 20 6 13h3a4.5 4.5 0 0 0 0-9",
  wallet: "M3 7h15a3 3 0 0 1 3 3v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l2-3h11l2 3M16 14h2",
  handshake: "M3 12l4-4 5 3 5-3 4 4-9 7zM7 8l5-3 5 3",
};
