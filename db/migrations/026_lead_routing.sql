-- Lead routing, second version (Automations → Lead routing).
--
--   * Departments: teams.kind = 'department' groups teams (teams.parent_id). A rule can give
--     leads to a whole department (its own people plus everyone in its teams).
--   * assignment_rules gain:
--       conditions    JSON list of checks that must all hold (lead type, category, area,
--                     budget, BHK, source, Facebook form / campaign / ad, day and time…)
--       distribution  single = one person (strategy picks), claim = offered to everyone in
--                     the rule at once, first to take it wins, shared = one owner plus every
--                     other person in the rule as co-owners
--       claim_minutes / claim_fallback / claim_fallback_user_id: what happens when nobody
--                     takes an offered lead in time
--       only_on_duty / respect_caps: skip people off duty, on leave or at their lead cap
--       reassign_*    if the owner logs no call / WhatsApp / email / meeting / visit within
--                     N minutes, move the lead on (next person, their manager, or one person)
--   * assignment_rule_targets.target_type 'everyone': every in-house agent who can take it.
--   * staff_availability: working days and hours (India time), leave, lead caps, on/off.
--   * lead_offers (+ recipients): leads waiting to be claimed.
--   * client_owners: co-owners of a shared lead (they see and work it; assigned_to stays the
--     main owner for reports and commission).
--   * lead_routing: per lead, the rule that routed it and the not-contacted timer.
--   * lead_routing_log: every hand-out (daily caps count these).
--   * lead_form_profiles: each Facebook / Instagram form seen, with the category admins set
--     for it (residential / commercial / plot, sale / rent, client type).
--   * clients.property_category and clients.source_meta (form, campaign, ad) for conditions.

ALTER TABLE teams
  ADD COLUMN kind ENUM('department', 'team') NOT NULL DEFAULT 'team' AFTER name,
  ADD COLUMN parent_id INT UNSIGNED NULL AFTER kind,
  ADD KEY teams_parent_idx (parent_id),
  ADD CONSTRAINT teams_parent_fk FOREIGN KEY (parent_id) REFERENCES teams (id) ON DELETE SET NULL;

ALTER TABLE assignment_rules
  ADD COLUMN conditions JSON NULL AFTER match_value,
  ADD COLUMN distribution ENUM('single', 'claim', 'shared') NOT NULL DEFAULT 'single' AFTER strategy,
  ADD COLUMN claim_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 10 AFTER distribution,
  ADD COLUMN claim_fallback ENUM('in_turn', 'user', 'unassigned') NOT NULL DEFAULT 'in_turn' AFTER claim_minutes,
  ADD COLUMN claim_fallback_user_id CHAR(36) CHARACTER SET ascii NULL AFTER claim_fallback,
  ADD COLUMN only_on_duty TINYINT(1) NOT NULL DEFAULT 1 AFTER claim_fallback_user_id,
  ADD COLUMN respect_caps TINYINT(1) NOT NULL DEFAULT 1 AFTER only_on_duty,
  ADD COLUMN reassign_minutes SMALLINT UNSIGNED NULL AFTER respect_caps,
  ADD COLUMN reassign_to ENUM('next', 'manager', 'user') NOT NULL DEFAULT 'next' AFTER reassign_minutes,
  ADD COLUMN reassign_user_id CHAR(36) CHARACTER SET ascii NULL AFTER reassign_to,
  ADD COLUMN reassign_max TINYINT UNSIGNED NOT NULL DEFAULT 2 AFTER reassign_user_id;

ALTER TABLE assignment_rule_targets
  MODIFY target_type ENUM('user', 'team', 'everyone') NOT NULL DEFAULT 'user';

CREATE TABLE IF NOT EXISTS staff_availability (
  user_id       CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  accepts_leads TINYINT(1)   NOT NULL DEFAULT 1,
  work_days     VARCHAR(20)  CHARACTER SET ascii NOT NULL DEFAULT '1,2,3,4,5,6',  -- ISO weekdays, 1 = Monday
  work_start    CHAR(5)      CHARACTER SET ascii NULL,  -- 'HH:MM' India time; NULL = any time
  work_end      CHAR(5)      CHARACTER SET ascii NULL,
  away_from     DATETIME(3)  NULL,
  away_until    DATETIME(3)  NULL,
  away_note     VARCHAR(200) NULL,
  daily_cap     SMALLINT UNSIGNED NULL,  -- new leads per day (India time)
  open_cap      SMALLINT UNSIGNED NULL,  -- open leads held at once
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT staff_availability_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_offers (
  id          CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  client_id   CHAR(36)     CHARACTER SET ascii NOT NULL,
  rule_id     INT UNSIGNED NULL,
  status      ENUM('open', 'claimed', 'expired', 'cancelled') NOT NULL DEFAULT 'open',
  expires_at  DATETIME(3)  NOT NULL,
  claimed_by  CHAR(36)     CHARACTER SET ascii NULL,
  claimed_at  DATETIME(3)  NULL,
  outcome     VARCHAR(200) NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY lead_offers_open_idx (status, expires_at),
  KEY lead_offers_client_idx (client_id),
  CONSTRAINT lead_offers_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT lead_offers_rule_fk FOREIGN KEY (rule_id) REFERENCES assignment_rules (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_offer_recipients (
  offer_id CHAR(36) CHARACTER SET ascii NOT NULL,
  user_id  CHAR(36) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (offer_id, user_id),
  KEY lead_offer_recipients_user_idx (user_id),
  CONSTRAINT lead_offer_recipients_offer_fk FOREIGN KEY (offer_id) REFERENCES lead_offers (id) ON DELETE CASCADE,
  CONSTRAINT lead_offer_recipients_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS client_owners (
  client_id  CHAR(36)    CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36)    CHARACTER SET ascii NOT NULL,
  added_by   CHAR(36)    CHARACTER SET ascii NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (client_id, user_id),
  KEY client_owners_user_idx (user_id),
  CONSTRAINT client_owners_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT client_owners_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_routing (
  client_id       CHAR(36)    CHARACTER SET ascii NOT NULL PRIMARY KEY,
  rule_id         INT UNSIGNED NULL,
  owner_id        CHAR(36)    CHARACTER SET ascii NULL,
  assigned_at     DATETIME(3) NULL,
  reassign_due_at DATETIME(3) NULL,
  reassign_count  TINYINT UNSIGNED NOT NULL DEFAULT 0,
  tried           JSON        NULL,  -- user ids this lead was already given to
  KEY lead_routing_due_idx (reassign_due_at),
  CONSTRAINT lead_routing_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_routing_log (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  client_id  CHAR(36)    CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36)    CHARACTER SET ascii NOT NULL,
  rule_id    INT UNSIGNED NULL,
  how        ENUM('rule', 'round_robin', 'claim', 'shared', 'reassign', 'fallback') NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY lead_routing_log_user_idx (user_id, created_at),
  KEY lead_routing_log_client_idx (client_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_form_profiles (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  integration_id INT UNSIGNED NOT NULL,
  form_id        VARCHAR(64)  CHARACTER SET ascii NOT NULL,
  form_name      VARCHAR(200) NULL,
  category       ENUM('residential', 'commercial', 'plot') NULL,
  listing_type   ENUM('sale', 'rent') NULL,
  client_type    ENUM('buyer', 'tenant', 'seller', 'landlord', 'investor') NULL,
  leads_count    INT UNSIGNED NOT NULL DEFAULT 0,
  last_seen_at   DATETIME(3)  NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY lead_form_profiles_uq (integration_id, form_id),
  CONSTRAINT lead_form_profiles_integration_fk FOREIGN KEY (integration_id) REFERENCES lead_integrations (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE clients
  ADD COLUMN property_category ENUM('residential', 'commercial', 'plot') NULL AFTER property_types,
  ADD COLUMN source_meta JSON NULL AFTER integration_id;
