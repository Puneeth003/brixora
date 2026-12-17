import "server-only";
import { configValue, db } from "./db";
import { COMMISSION_FALLBACK, type CommissionDefaults } from "./commission-constants";

export { COMMISSION_FALLBACK, type CommissionDefaults } from "./commission-constants";

// Standard brokerage fee and commission split (Settings → Commission). They pre-fill new
// deals and the "Won" deal pop-up; every figure can still be changed per deal. Stored in
// app_config as JSON under "commission".

const KEY = "commission";

const num = (v: unknown, max: number, fallback: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : fallback;
};

export async function commissionDefaults(): Promise<CommissionDefaults> {
  const raw = await configValue(KEY).catch(() => null);
  let v: Record<string, unknown> = {};
  try {
    v = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    v = {};
  }
  const f = COMMISSION_FALLBACK;
  return {
    sale_fee_pct: num(v.sale_fee_pct, 100, f.sale_fee_pct),
    rent_fee_months: num(v.rent_fee_months, 24, f.rent_fee_months),
    staff_share_pct: num(v.staff_share_pct, 100, f.staff_share_pct),
    partner_share_pct: num(v.partner_share_pct, 100, f.partner_share_pct),
  };
}

export async function saveCommissionDefaults(d: CommissionDefaults) {
  await db.run("INSERT INTO app_config (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [KEY, JSON.stringify(d)]);
}
