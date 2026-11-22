-- Desks, lead assignment, shortlists, deals, channel partners and listing views.
--   * users.desk: the desk a staff ID works (sale = owners selling, rent = rentals,
--     buy = buyers looking for sale property). NULL = no desk (admins: all desks).
--   * users.last_assigned_at: when the lead auto-assigner last gave this person a lead
--     (round-robin tie-break).
--   * clients.desk: the desk a lead belongs to, set by the assigner (NULL = not decided).
--   * client_activities.type gains 'shortlist' (sent / first opened) and 'deal'.
--   * lead_shortlists (+ items, views): a hand-picked list of listings sent to a lead as
--     a private link (/s/<token>); views record when it was opened and what was looked at.
--   * enquiries.shortlist_id: an enquiry made from a shortlist page.
--   * deals: a closed or in-progress deal with the brokerage fee and the agent's and
--     channel partner's shares.
--   * property_view_stats: public listing views per day.
--   * app_config auto_assign_leads: '1' = new leads are assigned round-robin.
-- Additive only. Apply after 011_user_2fa_switch.sql:
--   mysql -h HOST -u USER -p DBNAME < db/migrations/012_desks_partners_deals.sql

SET NAMES utf8mb4;
SET time_zone = '+00:00';

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS desk ENUM('sale', 'rent', 'buy') NULL AFTER agent_type,
  ADD COLUMN IF NOT EXISTS last_assigned_at DATETIME(3) NULL AFTER desk;

ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS desk ENUM('sale', 'rent', 'buy') NULL AFTER type,
  ADD INDEX IF NOT EXISTS clients_desk_idx (desk, status),
  ADD INDEX IF NOT EXISTS clients_broker_status_idx (broker_id, status);

ALTER TABLE client_activities
  MODIFY type ENUM('note', 'call', 'whatsapp', 'email', 'meeting', 'site_visit', 'status', 'assigned', 'enquiry', 'shortlist', 'deal') NOT NULL;

CREATE TABLE IF NOT EXISTS lead_shortlists (
  id         CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  token      VARCHAR(48)  CHARACTER SET ascii NOT NULL,  -- random, 22+ chars, in the /s/<token> link
  client_id  CHAR(36)     CHARACTER SET ascii NOT NULL,
  created_by CHAR(36)     CHARACTER SET ascii NULL,
  title      VARCHAR(160) NULL,
  note       TEXT         NULL,
  sent_at    DATETIME(3)  NULL,  -- when the link was shared (copied / WhatsApp)
  first_viewed_at DATETIME(3) NULL,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3)  NULL,
  UNIQUE KEY lead_shortlists_token_uq (token),
  KEY lead_shortlists_client_idx (client_id, created_at),
  CONSTRAINT lead_shortlists_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT lead_shortlists_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_shortlist_items (
  shortlist_id CHAR(36) CHARACTER SET ascii NOT NULL,
  property_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  sort_order   SMALLINT NOT NULL DEFAULT 0,
  PRIMARY KEY (shortlist_id, property_id),
  KEY lead_shortlist_items_property_idx (property_id),
  CONSTRAINT lead_shortlist_items_list_fk FOREIGN KEY (shortlist_id) REFERENCES lead_shortlists (id) ON DELETE CASCADE,
  CONSTRAINT lead_shortlist_items_property_fk FOREIGN KEY (property_id) REFERENCES properties (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_shortlist_views (
  id           BIGINT      NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shortlist_id CHAR(36)    CHARACTER SET ascii NOT NULL,
  property_id  CHAR(36)    CHARACTER SET ascii NULL,  -- NULL = the list itself was opened
  viewed_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ip_hash      CHAR(64)    CHARACTER SET ascii NULL,
  KEY lead_shortlist_views_list_idx (shortlist_id, viewed_at),
  CONSTRAINT lead_shortlist_views_list_fk FOREIGN KEY (shortlist_id) REFERENCES lead_shortlists (id) ON DELETE CASCADE,
  CONSTRAINT lead_shortlist_views_property_fk FOREIGN KEY (property_id) REFERENCES properties (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE enquiries
  ADD COLUMN IF NOT EXISTS shortlist_id CHAR(36) CHARACTER SET ascii NULL,
  ADD INDEX IF NOT EXISTS enquiries_shortlist_idx (shortlist_id);

CREATE TABLE IF NOT EXISTS deals (
  id                CHAR(36)      CHARACTER SET ascii NOT NULL PRIMARY KEY,
  client_id         CHAR(36)      CHARACTER SET ascii NULL,
  property_id       CHAR(36)      CHARACTER SET ascii NULL,
  desk              ENUM('sale', 'rent', 'buy') NOT NULL,
  deal_type         ENUM('sale', 'rent') NOT NULL,
  title             VARCHAR(160)  NOT NULL,
  deal_value        BIGINT        NOT NULL DEFAULT 0,  -- sale price, or monthly rent
  fee_pct           DECIMAL(5, 2) NULL,
  fee_amount        BIGINT        NOT NULL DEFAULT 0,  -- brokerage fee due to us
  agent_id          CHAR(36)      CHARACTER SET ascii NULL,
  agent_share_pct   DECIMAL(5, 2) NULL,
  partner_id        CHAR(36)      CHARACTER SET ascii NULL,  -- channel partner (agent_type 'broker')
  partner_share_pct DECIMAL(5, 2) NULL,
  status            ENUM('in_progress', 'closed', 'cancelled') NOT NULL DEFAULT 'in_progress',
  fee_status        ENUM('pending', 'partly_paid', 'paid') NOT NULL DEFAULT 'pending',
  fee_received      BIGINT        NOT NULL DEFAULT 0,
  partner_paid      TINYINT(1)    NOT NULL DEFAULT 0,
  partner_paid_at   DATETIME(3)   NULL,
  closed_at         DATETIME(3)   NULL,
  notes             TEXT          NULL,
  created_by        CHAR(36)      CHARACTER SET ascii NULL,
  created_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY deals_status_idx (status, closed_at),
  KEY deals_desk_idx (desk, status),
  KEY deals_agent_idx (agent_id, status),
  KEY deals_partner_idx (partner_id, status),
  KEY deals_client_idx (client_id),
  KEY deals_property_idx (property_id),
  CONSTRAINT deals_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL,
  CONSTRAINT deals_property_fk FOREIGN KEY (property_id) REFERENCES properties (id) ON DELETE SET NULL,
  CONSTRAINT deals_agent_fk FOREIGN KEY (agent_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT deals_partner_fk FOREIGN KEY (partner_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT deals_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS property_view_stats (
  property_id CHAR(36) CHARACTER SET ascii NOT NULL,
  day         DATE     NOT NULL,  -- India date
  views       INT      NOT NULL DEFAULT 0,
  PRIMARY KEY (property_id, day),
  KEY property_view_stats_day_idx (day),
  CONSTRAINT property_view_stats_property_fk FOREIGN KEY (property_id) REFERENCES properties (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO app_config (name, value) VALUES ('auto_assign_leads', '1');
