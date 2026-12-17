// Plain module (no server-only) so client components can share the shape.

export type CommissionDefaults = {
  /** Brokerage fee on a sale, % of the sale price. */
  sale_fee_pct: number;
  /** Brokerage fee on a rental, in months of rent. */
  rent_fee_months: number;
  /** Share of the fee for the staff member handling the lead, %. */
  staff_share_pct: number;
  /** Share of the fee for the channel partner who brought the client or listing, %. */
  partner_share_pct: number;
};

/** Used until an admin saves Settings → Commission. */
export const COMMISSION_FALLBACK: CommissionDefaults = { sale_fee_pct: 2, rent_fee_months: 1, staff_share_pct: 20, partner_share_pct: 25 };
