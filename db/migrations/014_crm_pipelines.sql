-- CRM pipelines: per-desk lead stages and custom fields, tags, temperature and flags,
-- reminders, files, soft delete (trash), configurable lead sources, teams, assignment
-- rules, inbound lead integrations (webhooks, Facebook / Instagram Lead Ads) and stage
-- history for the sales dashboard.
--
--   * lead_stages: each desk's pipeline. clients.status holds a stage_key of the client's
--     desk. Every desk has the system stages 'new' (entry), 'won' (kind won) and 'lost'
--     (kind lost): renameable, never deletable, so deals / reports / assignment keep
--     working with "status NOT IN ('won', 'lost')" = open. Other stages are kind 'open'.
--   * clients.status ENUM → VARCHAR(40), clients.source ENUM → VARCHAR(60) (keys of
--     lead_sources). Existing values are kept as they are.
--   * clients.stage_changed_at: when the lead entered its current stage (SLA timer).
--     Kept by trigger clients_stage_bu; every stage change is also written to
--     client_stage_changes by trigger clients_stage_au (funnels, time in stage).
--   * clients.first_contact_at: first call / WhatsApp / email / meeting / visit logged by
--     staff (set by logClientActivity in src/lib/crm.ts), for "time to first contact".
--   * clients.temperature, is_hot, is_highlighted, about_to_convert, deal_value.
--   * clients.custom_json: { field_key: value } for lead_custom_fields.
--   * clients.deleted_at / deleted_by: Trash. Every lead list excludes deleted rows
--     (clientScope / NOT_DELETED in src/lib/crm.ts). Purged after 30 days by the cron.
--   * clients.integration_id: the lead integration that delivered the lead.
--   * client_activities.type ENUM → VARCHAR(30) (new types: reminder, file, tag,
--     temperature, trash, restore, import, integration, field); edited_at for notes.
--     Notes stay in client_activities (type 'note'); there is no separate notes table.
-- Additive and safe on live data. MariaDB 10.5+ / MySQL 8. Apply after 013:
--   mysql -h HOST -u USER -p DBNAME < db/migrations/014_crm_pipelines.sql

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- ---------------------------------------------------------------------------
-- Stages per desk
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lead_stages (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  desk       ENUM('sale', 'rent', 'buy') NOT NULL,
  stage_key  VARCHAR(40)  CHARACTER SET ascii NOT NULL,  -- stored in clients.status
  label      VARCHAR(60)  NOT NULL,
  color      VARCHAR(20)  CHARACTER SET ascii NOT NULL DEFAULT '#64748b',  -- #rrggbb
  position   INT          NOT NULL DEFAULT 0,
  sla_hours  INT UNSIGNED NULL,                           -- NULL = no time limit
  kind       ENUM('open', 'won', 'lost') NOT NULL DEFAULT 'open',
  is_system  TINYINT(1)   NOT NULL DEFAULT 0,             -- new / won / lost: not deletable
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY lead_stages_desk_key_uq (desk, stage_key),
  KEY lead_stages_desk_pos_idx (desk, position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO lead_stages (desk, stage_key, label, color, position, sla_hours, kind, is_system)
SELECT d.desk, s.stage_key, s.label, s.color, s.position, s.sla_hours, s.kind, s.is_system
  FROM (SELECT 'sale' AS desk UNION ALL SELECT 'rent' UNION ALL SELECT 'buy') d
  CROSS JOIN (
    SELECT 'new' AS stage_key, 'New' AS label, '#3b82f6' AS color, 0 AS position, 24 AS sla_hours, 'open' AS kind, 1 AS is_system
    UNION ALL SELECT 'contacted', 'Contacted', '#6366f1', 1, NULL, 'open', 0
    UNION ALL SELECT 'site_visit', 'Site visit', '#8b5cf6', 2, NULL, 'open', 0
    UNION ALL SELECT 'negotiation', 'Negotiation', '#f59e0b', 3, NULL, 'open', 0
    UNION ALL SELECT 'won', 'Won', '#10b981', 4, NULL, 'won', 1
    UNION ALL SELECT 'lost', 'Lost', '#a1a1aa', 5, NULL, 'lost', 1
  ) s;

-- Stage history (written by trigger; client_id survives a hard delete as NULL so won /
-- lost counts stay, like client_activities since migration 007).
CREATE TABLE IF NOT EXISTS client_stage_changes (
  id         BIGINT      NOT NULL AUTO_INCREMENT PRIMARY KEY,
  client_id  CHAR(36)    CHARACTER SET ascii NULL,
  desk       ENUM('sale', 'rent', 'buy') NULL,
  from_stage VARCHAR(40) CHARACTER SET ascii NULL,
  to_stage   VARCHAR(40) CHARACTER SET ascii NOT NULL,
  changed_by CHAR(36)    CHARACTER SET ascii NULL,  -- set by changeClientStage (crm.ts); NULL = automatic / unknown
  changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY client_stage_changes_client_idx (client_id, changed_at),
  KEY client_stage_changes_to_idx (to_stage, changed_at),
  KEY client_stage_changes_desk_idx (desk, changed_at),
  KEY client_stage_changes_by_idx (changed_by, to_stage, changed_at),
  CONSTRAINT client_stage_changes_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL,
  CONSTRAINT client_stage_changes_by_fk FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Lead sources (clients.source keys)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lead_sources (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  source_key VARCHAR(60)  CHARACTER SET ascii NOT NULL,
  label      VARCHAR(80)  NOT NULL,
  position   INT          NOT NULL DEFAULT 0,
  is_active  TINYINT(1)   NOT NULL DEFAULT 1,
  is_system  TINYINT(1)   NOT NULL DEFAULT 0,  -- written by code (website, broker, other…): not deletable
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY lead_sources_key_uq (source_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO lead_sources (source_key, label, position, is_system) VALUES
  ('website', 'Website enquiry', 0, 1),
  ('walk_in', 'Walk-in', 1, 0),
  ('phone', 'Phone call', 2, 0),
  ('whatsapp', 'WhatsApp', 3, 1),
  ('referral', 'Referral', 4, 0),
  ('broker', 'Broker', 5, 1),
  ('social', 'Social media', 6, 0),
  ('other', 'Other', 7, 1),
  ('99acres', '99acres', 8, 0),
  ('magicbricks', 'MagicBricks', 9, 0),
  ('housing', 'Housing.com', 10, 0),
  ('nobroker', 'NoBroker', 11, 0),
  ('facebook_ads', 'Facebook ads', 12, 1),
  ('instagram_ads', 'Instagram ads', 13, 1),
  ('google_ads', 'Google ads', 14, 0),
  ('website_form', 'Website form', 15, 0),
  ('zapier', 'Zapier', 16, 0),
  ('import', 'CSV import', 17, 1);

-- ---------------------------------------------------------------------------
-- clients: wider status / source, new columns
-- ---------------------------------------------------------------------------

ALTER TABLE clients
  MODIFY status VARCHAR(40) CHARACTER SET ascii NOT NULL DEFAULT 'new',
  MODIFY source VARCHAR(60) CHARACTER SET ascii NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS stage_changed_at DATETIME(3) NULL AFTER status,
  ADD COLUMN IF NOT EXISTS first_contact_at DATETIME(3) NULL AFTER last_contact_at,
  ADD COLUMN IF NOT EXISTS temperature ENUM('hot', 'warm', 'cold') NULL AFTER stage_changed_at,
  ADD COLUMN IF NOT EXISTS is_hot TINYINT(1) NOT NULL DEFAULT 0 AFTER temperature,
  ADD COLUMN IF NOT EXISTS is_highlighted TINYINT(1) NOT NULL DEFAULT 0 AFTER is_hot,
  ADD COLUMN IF NOT EXISTS about_to_convert TINYINT(1) NOT NULL DEFAULT 0 AFTER is_highlighted,
  ADD COLUMN IF NOT EXISTS deal_value BIGINT NULL AFTER budget_max,
  ADD COLUMN IF NOT EXISTS custom_json JSON NULL AFTER notes,
  ADD COLUMN IF NOT EXISTS integration_id INT UNSIGNED NULL AFTER broker_id,
  ADD COLUMN IF NOT EXISTS deleted_at DATETIME(3) NULL AFTER updated_at,
  ADD COLUMN IF NOT EXISTS deleted_by CHAR(36) CHARACTER SET ascii NULL AFTER deleted_at,
  ADD INDEX IF NOT EXISTS clients_deleted_idx (deleted_at),
  ADD INDEX IF NOT EXISTS clients_source_idx (source),
  ADD INDEX IF NOT EXISTS clients_created_idx (created_at),
  ADD INDEX IF NOT EXISTS clients_temperature_idx (temperature);

-- Backfills keep updated_at as it was (updated_at = updated_at stops ON UPDATE).
-- Entered the current stage: the last status change on the timeline, else when added.
UPDATE clients c
   SET c.stage_changed_at = COALESCE(
         (SELECT MAX(a.created_at) FROM client_activities a WHERE a.client_id = c.id AND a.type = 'status'),
         c.created_at),
       c.updated_at = c.updated_at
 WHERE c.stage_changed_at IS NULL;

UPDATE clients c
   SET c.first_contact_at = (
         SELECT MIN(a.created_at) FROM client_activities a
          WHERE a.client_id = c.id AND a.type IN ('call', 'whatsapp', 'email', 'meeting', 'site_visit') AND a.actor_id IS NOT NULL),
       c.updated_at = c.updated_at
 WHERE c.first_contact_at IS NULL;

ALTER TABLE clients
  MODIFY stage_changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- Stage history from the existing timeline ("Contacted → Won (reason)" lines, written
-- with the default labels until now). Only when the history table is still empty.
INSERT INTO client_stage_changes (client_id, desk, from_stage, to_stage, changed_by, changed_at)
SELECT h.client_id, h.desk, h.from_stage, h.to_stage, h.actor_id, h.created_at
  FROM (
    SELECT a.client_id, c.desk, a.actor_id, a.created_at,
           CASE TRIM(SUBSTRING_INDEX(a.body, '→', 1))
             WHEN 'New' THEN 'new' WHEN 'Contacted' THEN 'contacted' WHEN 'Site visit' THEN 'site_visit'
             WHEN 'Negotiation' THEN 'negotiation' WHEN 'Won' THEN 'won' WHEN 'Lost' THEN 'lost' END AS from_stage,
           CASE TRIM(SUBSTRING_INDEX(TRIM(SUBSTRING_INDEX(a.body, '→', -1)), ' (', 1))
             WHEN 'New' THEN 'new' WHEN 'Contacted' THEN 'contacted' WHEN 'Site visit' THEN 'site_visit'
             WHEN 'Negotiation' THEN 'negotiation' WHEN 'Won' THEN 'won' WHEN 'Lost' THEN 'lost' END AS to_stage
      FROM client_activities a
      LEFT JOIN clients c ON c.id = a.client_id
     WHERE a.type = 'status' AND a.body LIKE '%→%'
  ) h
 WHERE h.to_stage IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM client_stage_changes x);

-- Keep stage_changed_at and the history up to date whatever code changes the stage.
-- An UPDATE that sets stage_changed_at itself keeps its own value.
DROP TRIGGER IF EXISTS clients_stage_bu;
CREATE TRIGGER clients_stage_bu BEFORE UPDATE ON clients FOR EACH ROW
  SET NEW.stage_changed_at = IF(NEW.status <> OLD.status AND NEW.stage_changed_at <=> OLD.stage_changed_at, UTC_TIMESTAMP(3), NEW.stage_changed_at);

DROP TRIGGER IF EXISTS clients_stage_au;
CREATE TRIGGER clients_stage_au AFTER UPDATE ON clients FOR EACH ROW
  INSERT INTO client_stage_changes (client_id, desk, from_stage, to_stage, changed_at)
  SELECT NEW.id,
         COALESCE(NEW.desk, CASE WHEN NEW.type = 'seller' THEN 'sale' WHEN NEW.type IN ('landlord', 'tenant') THEN 'rent' WHEN NEW.listing_type = 'rent' THEN 'rent' ELSE 'buy' END),
         OLD.status, NEW.status, UTC_TIMESTAMP(3)
    FROM DUAL WHERE NEW.status <> OLD.status;

-- ---------------------------------------------------------------------------
-- Timeline: open-ended activity types, editable notes
-- ---------------------------------------------------------------------------

ALTER TABLE client_activities
  MODIFY type VARCHAR(30) CHARACTER SET ascii NOT NULL,
  ADD COLUMN IF NOT EXISTS edited_at DATETIME(3) NULL AFTER created_at,
  ADD INDEX IF NOT EXISTS client_activities_type_idx (type, created_at);

-- ---------------------------------------------------------------------------
-- Custom fields per desk (values in clients.custom_json)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lead_custom_fields (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  desk         ENUM('sale', 'rent', 'buy') NULL,  -- NULL = every desk
  field_key    VARCHAR(60)  CHARACTER SET ascii NOT NULL,  -- [a-z0-9_], key in clients.custom_json
  label        VARCHAR(120) NOT NULL,
  field_type   ENUM('text', 'number', 'date', 'select', 'checkbox', 'textarea') NOT NULL DEFAULT 'text',
  options_json JSON         NULL,  -- select: ["Option", …]
  is_required  TINYINT(1)   NOT NULL DEFAULT 0,
  show_in_list TINYINT(1)   NOT NULL DEFAULT 0,
  position     INT          NOT NULL DEFAULT 0,
  is_active    TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY lead_custom_fields_key_uq (field_key),  -- one meaning per key across desks
  KEY lead_custom_fields_desk_idx (desk, position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Tags
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lead_tags (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  label      VARCHAR(40)  NOT NULL,
  color      VARCHAR(20)  CHARACTER SET ascii NOT NULL DEFAULT '#10b981',
  position   INT          NOT NULL DEFAULT 0,
  is_active  TINYINT(1)   NOT NULL DEFAULT 1,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY lead_tags_label_uq (label)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS client_tags (
  client_id  CHAR(36)     CHARACTER SET ascii NOT NULL,
  tag_id     INT UNSIGNED NOT NULL,
  created_by CHAR(36)     CHARACTER SET ascii NULL,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (client_id, tag_id),
  KEY client_tags_tag_idx (tag_id),
  CONSTRAINT client_tags_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT client_tags_tag_fk FOREIGN KEY (tag_id) REFERENCES lead_tags (id) ON DELETE CASCADE,
  CONSTRAINT client_tags_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Reminders and files
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lead_reminders (
  id         CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  client_id  CHAR(36)     CHARACTER SET ascii NOT NULL,
  user_id    CHAR(36)     CHARACTER SET ascii NULL,  -- who is reminded
  remind_at  DATETIME(3)  NOT NULL,
  message    VARCHAR(500) NOT NULL,
  done_at    DATETIME(3)  NULL,
  done_by    CHAR(36)     CHARACTER SET ascii NULL,
  snoozed    SMALLINT     NOT NULL DEFAULT 0,  -- times snoozed
  created_by CHAR(36)     CHARACTER SET ascii NULL,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY lead_reminders_user_idx (user_id, done_at, remind_at),
  KEY lead_reminders_client_idx (client_id, remind_at),
  KEY lead_reminders_due_idx (done_at, remind_at),
  CONSTRAINT lead_reminders_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT lead_reminders_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT lead_reminders_done_by_fk FOREIGN KEY (done_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT lead_reminders_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Files on a lead, stored privately in the 'lead-files' storage bucket (key:
-- <client_id>/<uuid>.<ext>), served only through an authorised admin route.
CREATE TABLE IF NOT EXISTS client_files (
  id            CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  client_id     CHAR(36)     CHARACTER SET ascii NOT NULL,
  storage_path  VARCHAR(255) CHARACTER SET ascii NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime          VARCHAR(100) CHARACTER SET ascii NOT NULL,
  size_bytes    INT UNSIGNED NOT NULL DEFAULT 0,
  uploaded_by   CHAR(36)     CHARACTER SET ascii NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY client_files_path_uq (storage_path),
  KEY client_files_client_idx (client_id, created_at),
  CONSTRAINT client_files_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT client_files_uploader_fk FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Teams
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS teams (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  desk        ENUM('sale', 'rent', 'buy') NULL,  -- NULL = any desk
  description VARCHAR(500) NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_by  CHAR(36)     CHARACTER SET ascii NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY teams_name_uq (name),
  CONSTRAINT teams_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- manager: sees every member's leads; tl: sees the members' (role 'member') leads; member: own.
CREATE TABLE IF NOT EXISTS team_members (
  team_id    INT UNSIGNED NOT NULL,
  user_id    CHAR(36)     CHARACTER SET ascii NOT NULL,
  role       ENUM('manager', 'tl', 'member') NOT NULL DEFAULT 'member',
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (team_id, user_id),
  KEY team_members_user_idx (user_id, role),
  CONSTRAINT team_members_team_fk FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE CASCADE,
  CONSTRAINT team_members_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Inbound lead integrations (webhook, Facebook / Instagram Lead Ads)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lead_integrations (
  id                 INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  type               ENUM('webhook', 'fb_lead_ads') NOT NULL,
  name               VARCHAR(120) NOT NULL,
  desk               ENUM('sale', 'rent', 'buy') NULL,  -- NULL = decided per lead (client type)
  client_type        ENUM('buyer', 'tenant', 'seller', 'landlord', 'investor') NULL,  -- default type of new leads
  default_stage      VARCHAR(40)  CHARACTER SET ascii NOT NULL DEFAULT 'new',
  default_source     VARCHAR(60)  CHARACTER SET ascii NULL,  -- lead_sources.source_key
  token              VARCHAR(64)  CHARACTER SET ascii NOT NULL,  -- random, in the webhook URL
  signing_secret_enc TEXT         NULL,  -- encrypt()ed HMAC key (webhook X-Signature, optional)
  require_signature  TINYINT(1)   NOT NULL DEFAULT 0,
  page_id            VARCHAR(40)  CHARACTER SET ascii NULL,  -- fb_lead_ads: Facebook page id
  config_enc         TEXT         NULL,  -- encrypt()ed JSON: fb page token, app secret, verify token…
  is_active          TINYINT(1)   NOT NULL DEFAULT 1,
  received_count     INT UNSIGNED NOT NULL DEFAULT 0,
  last_received_at   DATETIME(3)  NULL,
  last_error         VARCHAR(255) NULL,
  last_error_at      DATETIME(3)  NULL,
  created_by         CHAR(36)     CHARACTER SET ascii NULL,
  created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY lead_integrations_token_uq (token),
  KEY lead_integrations_type_idx (type, is_active),
  KEY lead_integrations_page_idx (page_id),
  CONSTRAINT lead_integrations_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Recent deliveries (keep the last ~200 per integration; summaries only, never secrets).
CREATE TABLE IF NOT EXISTS lead_integration_events (
  id             BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  integration_id INT UNSIGNED NOT NULL,
  received_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  outcome        ENUM('created', 'merged', 'duplicate', 'rejected', 'error', 'test') NOT NULL,
  external_id    VARCHAR(80)  CHARACTER SET ascii NULL,  -- fb leadgen_id etc.: idempotency
  client_id      CHAR(36)     CHARACTER SET ascii NULL,
  summary        VARCHAR(500) NULL,
  error          VARCHAR(255) NULL,
  ip_hash        CHAR(64)     CHARACTER SET ascii NULL,
  UNIQUE KEY lead_integration_events_ext_uq (integration_id, external_id),
  KEY lead_integration_events_recent_idx (integration_id, received_at),
  CONSTRAINT lead_integration_events_integration_fk FOREIGN KEY (integration_id) REFERENCES lead_integrations (id) ON DELETE CASCADE,
  CONSTRAINT lead_integration_events_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE clients
  ADD INDEX IF NOT EXISTS clients_integration_idx (integration_id),
  ADD CONSTRAINT clients_integration_fk FOREIGN KEY IF NOT EXISTS (integration_id) REFERENCES lead_integrations (id) ON DELETE SET NULL,
  ADD CONSTRAINT clients_deleted_by_fk FOREIGN KEY IF NOT EXISTS (deleted_by) REFERENCES users (id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- Assignment rules (evaluated before the desk round-robin in src/lib/assign.ts)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS assignment_rules (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  desk        ENUM('sale', 'rent', 'buy') NULL,  -- NULL = any desk
  match_type  ENUM('any', 'source', 'integration') NOT NULL DEFAULT 'any',
  match_value VARCHAR(120) NULL,  -- source_key, or lead_integrations.id
  strategy    ENUM('round_robin', 'random', 'first', 'weighted') NOT NULL DEFAULT 'round_robin',
  priority    INT          NOT NULL DEFAULT 100,  -- lower runs first
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  rr_cursor   INT UNSIGNED NOT NULL DEFAULT 0,
  created_by  CHAR(36)     CHARACTER SET ascii NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY assignment_rules_order_idx (is_active, priority),
  CONSTRAINT assignment_rules_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS assignment_rule_targets (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rule_id        INT UNSIGNED NOT NULL,
  target_type    ENUM('user', 'team') NOT NULL DEFAULT 'user',
  user_id        CHAR(36)     CHARACTER SET ascii NULL,
  team_id        INT UNSIGNED NULL,
  weight         INT UNSIGNED NOT NULL DEFAULT 1,  -- share when strategy = 'weighted'
  team_mode      ENUM('round_robin', 'manager') NOT NULL DEFAULT 'round_robin',
  team_rr_cursor INT UNSIGNED NOT NULL DEFAULT 0,
  position       INT          NOT NULL DEFAULT 0,
  KEY assignment_rule_targets_rule_idx (rule_id, position),
  CONSTRAINT assignment_rule_targets_rule_fk FOREIGN KEY (rule_id) REFERENCES assignment_rules (id) ON DELETE CASCADE,
  CONSTRAINT assignment_rule_targets_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT assignment_rule_targets_team_fk FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
