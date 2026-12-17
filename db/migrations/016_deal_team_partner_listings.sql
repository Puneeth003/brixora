-- Deals money view: several staff can share one deal, each with their own share and payout,
-- and channel partners can hand us properties.
--
--   * deal_staff: the staff on a deal (one row each) with their share of the brokerage fee
--     and whether it has been paid out. deals.agent_id / agent_share_pct stay and mirror the
--     first person on the deal, so older reports and the Sales overview keep working.
--   * properties.partner_id: the channel partner who submitted the property (their own
--     "Submit a property" form). NULL for owners' own listings and staff-added ones.

CREATE TABLE IF NOT EXISTS deal_staff (
  deal_id    CHAR(36)      CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36)      CHARACTER SET ascii NOT NULL,
  share_pct  DECIMAL(5, 2) NULL,
  sort       SMALLINT      NOT NULL DEFAULT 0,
  paid       TINYINT(1)    NOT NULL DEFAULT 0,
  paid_at    DATETIME(3)   NULL,
  created_at DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (deal_id, user_id),
  KEY deal_staff_user_idx (user_id, paid),
  CONSTRAINT deal_staff_deal_fk FOREIGN KEY (deal_id) REFERENCES deals (id) ON DELETE CASCADE,
  CONSTRAINT deal_staff_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every existing deal's agent becomes its first staff row.
INSERT IGNORE INTO deal_staff (deal_id, user_id, share_pct, sort)
  SELECT id, agent_id, agent_share_pct, 0 FROM deals WHERE agent_id IS NOT NULL;

ALTER TABLE properties
  ADD COLUMN partner_id CHAR(36) CHARACTER SET ascii NULL AFTER owner_id,
  ADD KEY properties_partner_idx (partner_id, created_at),
  ADD CONSTRAINT properties_partner_fk FOREIGN KEY (partner_id) REFERENCES users (id) ON DELETE SET NULL;
