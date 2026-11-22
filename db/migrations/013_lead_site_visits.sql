-- Buyer / tenant site visits (Leads → Site visits). Not the same as the auditor's site
-- audit (site_verifications): this is a lead going to see a property.
--   * A visit time chosen on the enquiry form (listing page or shortlist) becomes a
--     'requested' visit; staff confirm it, or book one themselves from the client page.
--   * status: requested → confirmed → done / no_show, or cancelled at any point.
--   * outcome is recorded when the visit is done.
-- Apply after 012_desks_partners_deals.sql:
--   mysql -h HOST -u USER -p DBNAME < db/migrations/013_lead_site_visits.sql

SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE TABLE lead_visits (
  id           CHAR(36)    CHARACTER SET ascii NOT NULL PRIMARY KEY,
  client_id    CHAR(36)    CHARACTER SET ascii NOT NULL,
  property_id  CHAR(36)    CHARACTER SET ascii NULL,
  enquiry_id   CHAR(36)    CHARACTER SET ascii NULL,
  scheduled_at DATETIME(3) NOT NULL,
  status       ENUM('requested', 'confirmed', 'done', 'no_show', 'cancelled') NOT NULL DEFAULT 'requested',
  outcome      ENUM('interested', 'not_interested', 'offer', 'thinking') NULL,
  notes        TEXT        NULL,
  assigned_to  CHAR(36)    CHARACTER SET ascii NULL,
  created_by   CHAR(36)    CHARACTER SET ascii NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY lead_visits_status_idx (status, scheduled_at),
  KEY lead_visits_client_idx (client_id, scheduled_at),
  CONSTRAINT lead_visits_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT lead_visits_property_fk FOREIGN KEY (property_id) REFERENCES properties (id) ON DELETE SET NULL,
  CONSTRAINT lead_visits_enquiry_fk FOREIGN KEY (enquiry_id) REFERENCES enquiries (id) ON DELETE SET NULL,
  CONSTRAINT lead_visits_assignee_fk FOREIGN KEY (assigned_to) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT lead_visits_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
