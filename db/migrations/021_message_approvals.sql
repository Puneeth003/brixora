-- 021: Messages to approve (Automations → Messages to approve). A message set to
-- "Review first" waits here instead of going out:
--   journey  a journey's WhatsApp / email step (the run waits on that step until someone
--            sends or skips it; then the journey goes on)
--   welcome  the thank-you to a new lead (New-lead messages → Thank-you: Review first)
-- payload is JSON (TEXT, parsed by hand): for 'welcome' the template params.
--
-- Additive only. MariaDB 10.5+ / MySQL 8.

CREATE TABLE IF NOT EXISTS message_approvals (
  id          CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  kind        ENUM('journey', 'welcome') NOT NULL,
  run_id      CHAR(36)     CHARACTER SET ascii NULL,
  step_id     VARCHAR(40)  CHARACTER SET ascii NULL,
  client_id   CHAR(36)     CHARACTER SET ascii NULL,
  phone       VARCHAR(20)  CHARACTER SET ascii NULL,
  channel     ENUM('whatsapp', 'email') NOT NULL,
  title       VARCHAR(200) NOT NULL,
  preview     TEXT         NOT NULL,
  payload     TEXT         NULL,
  status      ENUM('pending', 'sent', 'skipped', 'failed') NOT NULL DEFAULT 'pending',
  error       VARCHAR(500) NULL,
  decided_by  CHAR(36)     CHARACTER SET ascii NULL,
  decided_at  DATETIME(3)  NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY message_approvals_status_idx (status, created_at),
  KEY message_approvals_run_idx (run_id, step_id),
  CONSTRAINT message_approvals_run_fk FOREIGN KEY (run_id) REFERENCES automation_runs (id) ON DELETE CASCADE,
  CONSTRAINT message_approvals_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL,
  CONSTRAINT message_approvals_decider_fk FOREIGN KEY (decided_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
