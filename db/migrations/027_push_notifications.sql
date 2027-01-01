-- 027: Staff notifications on phones and PCs (web push, the installed "Brixora Admin" app).
-- Customers and sellers are never subscribed here: they get WhatsApp.
--   push_subscriptions  one row per staff device that turned notifications on
--   push_prefs          the events a staff member switched off (everything is on by default)
--   push_sent           one row per timed notification already sent (reminders, visits), so a
--                       scheduled run never sends the same one twice
-- Additive only. MariaDB 10.5+ / MySQL 8.

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           CHAR(36)      CHARACTER SET ascii NOT NULL PRIMARY KEY,
  user_id      CHAR(36)      CHARACTER SET ascii NOT NULL,
  endpoint     VARCHAR(1000) CHARACTER SET ascii NOT NULL,
  endpoint_key CHAR(64)      CHARACTER SET ascii NOT NULL,
  p256dh       VARCHAR(200)  CHARACTER SET ascii NOT NULL,
  auth         VARCHAR(100)  CHARACTER SET ascii NOT NULL,
  device       VARCHAR(120)  NULL,
  failures     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  last_error   VARCHAR(255)  NULL,
  last_sent_at DATETIME(3)   NULL,
  created_at   DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY push_subscriptions_endpoint_uq (endpoint_key),
  KEY push_subscriptions_user_idx (user_id),
  CONSTRAINT push_subscriptions_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS push_prefs (
  user_id    CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  off_events VARCHAR(500) CHARACTER SET ascii NOT NULL DEFAULT '',
  updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT push_prefs_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS push_sent (
  sent_key   VARCHAR(120) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY push_sent_created_idx (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
