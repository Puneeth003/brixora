// Periods for the Deals money view. India dates; a period is [from, to) in UTC instants,
// null on a side = open. Plain module so client components can read the preset list.

export const PERIODS = [
  { value: "month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "3m", label: "Last 3 months" },
  { value: "fy", label: "This financial year" },
  { value: "all", label: "All time" },
  { value: "custom", label: "Custom dates" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["value"];

export type Period = { key: PeriodKey; from: Date | null; to: Date | null; label: string; fromDay: string; toDay: string };

const IST = 5.5 * 3_600_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Midnight at the start of an India day (UTC instant). */
const istMidnight = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d) - IST);
const dayText = (date: Date) => new Date(date.getTime() + IST).toISOString().slice(0, 10);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Reads ?period= (and ?from= / ?to= for custom) into a range. Default: this month. */
export function parsePeriod(sp: Record<string, string | string[] | undefined>, now = Date.now()): Period {
  const key = (PERIODS.some((p) => p.value === sp.period) ? sp.period : "month") as PeriodKey;
  const ist = new Date(now + IST);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const label: string = PERIODS.find((p) => p.value === key)!.label;
  const make = (from: Date | null, to: Date | null, text = label): Period => ({
    key,
    from,
    to,
    label: text,
    fromDay: from ? dayText(from) : "",
    toDay: to ? dayText(new Date(to.getTime() - 1)) : "",
  });
  switch (key) {
    case "last_month":
      return make(istMidnight(y, m - 1, 1), istMidnight(y, m, 1));
    case "3m":
      return make(istMidnight(y, m - 2, 1), null);
    case "fy": {
      // Indian financial year: 1 April to 31 March.
      const start = m >= 3 ? y : y - 1;
      return make(istMidnight(start, 3, 1), null, `FY ${start}–${String(start + 1).slice(2)}`);
    }
    case "all":
      return make(null, null);
    case "custom": {
      const f = str(sp.from);
      const t = str(sp.to);
      const from = DAY.test(f) ? new Date(`${f}T00:00:00+05:30`) : null;
      const toStart = DAY.test(t) ? new Date(`${t}T00:00:00+05:30`) : null;
      const to = toStart ? new Date(toStart.getTime() + 86_400_000) : null;
      const valid = (d: Date | null) => d === null || !Number.isNaN(d.getTime());
      if (!valid(from) || !valid(to)) return make(null, null, "All time");
      const text = from && to ? `${f} to ${t}` : from ? `From ${f}` : to ? `Up to ${t}` : "All time";
      return make(from, to, text);
    }
    default:
      return make(istMidnight(y, m, 1), null);
  }
}

/** SQL condition for a datetime column inside the period, with its values. */
export function periodSql(col: string, p: Pick<Period, "from" | "to">) {
  const where: string[] = [];
  const values: unknown[] = [];
  if (p.from) {
    where.push(`${col} >= ?`);
    values.push(p.from);
  }
  if (p.to) {
    where.push(`${col} < ?`);
    values.push(p.to);
  }
  return { sql: where.length ? where.join(" AND ") : "1 = 1", values };
}
