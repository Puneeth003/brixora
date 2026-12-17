-- The bin: everything deleted in the admin waits here for 30 days, then goes for good.
-- Admins can restore it or delete it for good before then.
--
--   * bin_items: one row per thing in the bin.
--       - Leads, staff accounts and listings stay in their own tables, marked with
--         deleted_at (leads already had it), so links from other records survive.
--       - Everything else (deals, notes, reminders, files, documents, tags, lead sources,
--         teams, routing rules, custom fields) is copied into payload and its row deleted;
--         restoring puts the rows back. storage_json lists files to remove from storage
--         when the item is finally deleted.
--   * users.deleted_at / properties.deleted_at: in the bin (with users.is_active = 0 and the
--     listing archived, so neither can be used meanwhile).

CREATE TABLE IF NOT EXISTS bin_items (
  id           CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  kind         VARCHAR(32)  CHARACTER SET ascii NOT NULL,
  entity_id    VARCHAR(64)  CHARACTER SET ascii NOT NULL,
  label        VARCHAR(200) NOT NULL,
  detail       VARCHAR(255) NULL,
  payload      JSON         NULL,
  storage_json JSON         NULL,
  deleted_by   CHAR(36)     CHARACTER SET ascii NULL,
  deleted_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY bin_items_kind_idx (kind, deleted_at),
  KEY bin_items_age_idx (deleted_at),
  KEY bin_items_entity_idx (kind, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE users
  ADD COLUMN deleted_at DATETIME(3) NULL,
  ADD COLUMN deleted_by CHAR(36) CHARACTER SET ascii NULL,
  ADD KEY users_deleted_idx (deleted_at);

ALTER TABLE properties
  ADD COLUMN deleted_at DATETIME(3) NULL,
  ADD COLUMN deleted_by CHAR(36) CHARACTER SET ascii NULL,
  ADD KEY properties_deleted_idx (deleted_at);

-- Leads already in Trash join the bin, keeping their original date.
INSERT INTO bin_items (id, kind, entity_id, label, detail, deleted_by, deleted_at)
  SELECT UUID(), 'lead', c.id, LEFT(c.name, 200), NULL, c.deleted_by, c.deleted_at
    FROM clients c WHERE c.deleted_at IS NOT NULL;
