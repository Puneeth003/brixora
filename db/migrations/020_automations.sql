-- 020: Automations (More → Automations). Make.com / Zapier style journeys built in the
-- admin: one trigger (new lead, stage changed, WhatsApp message received, tag added) and
-- a tree of steps (send template / message, wait, wait for reply, if / else, change stage,
-- assign, tags, reminder, note, chat status). Run by src/lib/automations.ts from the
-- every-minute cron (/api/cron/broadcasts) and straight away on WhatsApp messages.
--
--   automations      one journey: trigger_config and steps are JSON (TEXT, parsed by hand)
--   automation_runs  one lead going through a journey; step_id = the next step to run,
--                    resume_at = when a waiting run continues. (automation_id, event_key)
--                    is unique, so the same event never starts a journey twice.
--   app_config "automation_marks": how far the event scan has read (JSON).
--
-- Additive only. MariaDB 10.5+ / MySQL 8.

CREATE TABLE IF NOT EXISTS automations (
  id             CHAR(36)      CHARACTER SET ascii NOT NULL PRIMARY KEY,
  name           VARCHAR(120)  NOT NULL,
  description    VARCHAR(300)  NULL,
  enabled        TINYINT(1)    NOT NULL DEFAULT 0,
  enabled_at     DATETIME(3)   NULL,  -- events before this never start it
  trigger_type   VARCHAR(40)   CHARACTER SET ascii NOT NULL,
  trigger_config TEXT          NULL,
  steps          MEDIUMTEXT    NULL,
  once_per_lead  TINYINT(1)    NOT NULL DEFAULT 1,
  runs_total     INT UNSIGNED  NOT NULL DEFAULT 0,
  last_run_at    DATETIME(3)   NULL,
  created_by     CHAR(36)      CHARACTER SET ascii NULL,
  created_at     DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY automations_trigger_idx (enabled, trigger_type),
  CONSTRAINT automations_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS automation_runs (
  id            CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  automation_id CHAR(36)     CHARACTER SET ascii NOT NULL,
  event_key     VARCHAR(120) CHARACTER SET ascii NOT NULL,
  client_id     CHAR(36)     CHARACTER SET ascii NULL,
  phone         VARCHAR(20)  CHARACTER SET ascii NULL,
  status        ENUM('running', 'waiting', 'done', 'failed', 'stopped') NOT NULL DEFAULT 'running',
  step_id       VARCHAR(40)  CHARACTER SET ascii NULL,
  waiting_reply TINYINT(1)   NOT NULL DEFAULT 0,
  resume_at     DATETIME(3)  NULL,
  context       TEXT         NULL,
  log           MEDIUMTEXT   NULL,
  error         VARCHAR(500) NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY automation_runs_event_uq (automation_id, event_key),
  KEY automation_runs_due_idx (status, resume_at),
  KEY automation_runs_phone_idx (phone, status),
  KEY automation_runs_client_idx (automation_id, client_id),
  KEY automation_runs_recent_idx (automation_id, created_at),
  CONSTRAINT automation_runs_automation_fk FOREIGN KEY (automation_id) REFERENCES automations (id) ON DELETE CASCADE,
  CONSTRAINT automation_runs_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
