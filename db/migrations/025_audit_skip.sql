-- 025: an admin may approve a new listing without the auditor's site visit ("Skip the
-- site audit"). The listing goes live but is never shown as verified; these columns record
-- who skipped the audit, when and why. A site visit done later clears them (it's verified then).
-- Additive only. MariaDB 10.5+ / MySQL 8.

SET NAMES utf8mb4;

ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS audit_skipped_at DATETIME(3) NULL AFTER verified_by,
  ADD COLUMN IF NOT EXISTS audit_skipped_by CHAR(36) CHARACTER SET ascii NULL AFTER audit_skipped_at,
  ADD COLUMN IF NOT EXISTS audit_skip_reason VARCHAR(255) NULL AFTER audit_skipped_by;
