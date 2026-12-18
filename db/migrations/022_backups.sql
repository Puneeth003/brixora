-- Settings → Backup: admins download the whole database as an .sql file, after a
-- one-time code (emailed to them, or from their authenticator app).
--
--   * backup_requests: one row per code sent. code_hash is an HMAC of the code; after a
--     right code, token_hash (sha256 of a one-time download token) is set and the row
--     expires 10 minutes later. downloaded_at marks the download, so each code gives one
--     file. The rows double as the "Recent backups" log on the page.

CREATE TABLE IF NOT EXISTS backup_requests (
  id            CHAR(36)    CHARACTER SET ascii NOT NULL PRIMARY KEY,
  user_id       CHAR(36)    CHARACTER SET ascii NOT NULL,
  code_hash     CHAR(64)    CHARACTER SET ascii NULL,
  attempts      TINYINT     NOT NULL DEFAULT 0,
  token_hash    CHAR(64)    CHARACTER SET ascii NULL,
  expires_at    DATETIME(3) NOT NULL,
  used_at       DATETIME(3) NULL,
  downloaded_at DATETIME(3) NULL,
  ip            VARCHAR(64) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY backup_requests_user_idx (user_id, created_at),
  KEY backup_requests_token_idx (token_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
