-- Lead matches waiting for approval (Leads → Matches to approve, src/lib/lead-matches.ts).
--   * lead_match_drafts: listings the site picked for a lead (a new lead's best matches, or
--     a newly approved listing that suits an existing lead). Nothing reaches the client until
--     the lead owner or an admin sends it; sending makes a lead_shortlists link.
--   * lead_match_dismissed: listings a lead said "Not interested" to, never suggested again.
-- Additive only (does not depend on 017). Apply with:
--   mysql -h HOST -u USER -p DBNAME < db/migrations/018_lead_match_drafts.sql

SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE TABLE IF NOT EXISTS lead_match_drafts (
  id           CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  client_id    CHAR(36)     CHARACTER SET ascii NOT NULL,
  kind         ENUM('new_lead', 'new_listing', 'more') NOT NULL,
  property_ids TEXT         NOT NULL,  -- JSON array of property ids, best first
  status       ENUM('pending', 'sent', 'dismissed') NOT NULL DEFAULT 'pending',
  shortlist_id CHAR(36)     CHARACTER SET ascii NULL,  -- the link made when sent
  send_error   VARCHAR(500) NULL,
  reminded_at  DATETIME(3)  NULL,  -- owner reminded that it is still waiting
  decided_by   CHAR(36)     CHARACTER SET ascii NULL,
  decided_at   DATETIME(3)  NULL,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY lead_match_drafts_status_idx (status, created_at),
  KEY lead_match_drafts_client_idx (client_id, created_at),
  CONSTRAINT lead_match_drafts_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT lead_match_drafts_shortlist_fk FOREIGN KEY (shortlist_id) REFERENCES lead_shortlists (id) ON DELETE SET NULL,
  CONSTRAINT lead_match_drafts_decider_fk FOREIGN KEY (decided_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_match_dismissed (
  client_id   CHAR(36)    CHARACTER SET ascii NOT NULL,
  property_id CHAR(36)    CHARACTER SET ascii NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (client_id, property_id),
  CONSTRAINT lead_match_dismissed_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT lead_match_dismissed_property_fk FOREIGN KEY (property_id) REFERENCES properties (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
