-- 025: Broadcast drafts. New broadcast saves what's been entered as it goes (name, template,
-- audience, variables, timing) so a half-made broadcast shows under Broadcasts → Drafts for
-- the whole team, can be carried on later, or deleted. `data` is the wizard's own JSON
-- (validated again when the broadcast is actually created).
-- Additive only. MariaDB 10.5+ / MySQL 8.

CREATE TABLE IF NOT EXISTS broadcast_drafts (
  id            CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  name          VARCHAR(200) NOT NULL DEFAULT '',
  template_name VARCHAR(512) NULL,
  data          MEDIUMTEXT   NOT NULL,
  created_by    CHAR(36)     CHARACTER SET ascii NULL,
  updated_by    CHAR(36)     CHARACTER SET ascii NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY broadcast_drafts_updated_idx (updated_at),
  CONSTRAINT broadcast_drafts_created_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT broadcast_drafts_updated_fk FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
