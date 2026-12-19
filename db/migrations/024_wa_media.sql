-- 024: WhatsApp → Media. Every image / video / document uploaded for a template header
-- (new broadcast, live chat, automations, or on the Media screen itself) is listed here,
-- to copy its link, reuse it or delete it. The file: storage bucket "broadcast-media",
-- public at /wa-media/<file_key> (lib/broadcast-media-store).
-- Additive only. MariaDB 10.5+ / MySQL 8.

CREATE TABLE IF NOT EXISTS wa_media (
  id          CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  file_key    VARCHAR(60)  CHARACTER SET ascii NOT NULL,
  kind        ENUM('IMAGE', 'VIDEO', 'DOCUMENT') NOT NULL,
  mime        VARCHAR(120) CHARACTER SET ascii NOT NULL,
  filename    VARCHAR(200) NOT NULL,
  size_bytes  INT UNSIGNED NOT NULL,
  uploaded_by CHAR(36)     CHARACTER SET ascii NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY wa_media_key_uq (file_key),
  KEY wa_media_kind_idx (kind, created_at),
  CONSTRAINT wa_media_user_fk FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
