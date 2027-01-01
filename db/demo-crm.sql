-- Sample CRM data: staff on each desk (agents, a field auditor, a channel partner), leads
-- in every stage with timelines, tags, reminders and site visits, deals (closed, in
-- progress, commission pending), a shortlist link, matches waiting for approval, WhatsApp
-- live chats, a sent broadcast, teams, the audit flow (visit booked, audit passed, audit
-- skipped) and a partner's listing. Every name starts with "Sample".
--
-- ONLY for a demo / staging database, never the live one: live automations, match alerts and
-- WhatsApp notifications would act on these rows. Every sample phone number is put on the
-- WhatsApp opt-out list, but some alerts don't check it.
--
-- Needs every migration up to 025. Apply after db/seed.sql and db/demo-workflow.sql:
--   mysql -h HOST -u USER -p DBNAME < db/demo-crm.sql
-- Sample staff have @example.com emails and no password: set one from Admin → Users to
-- sign in as them. Safe to re-run: names are refreshed, nothing is duplicated.
-- Remove before launch (in this order):
--   DELETE FROM broadcasts WHERE id LIKE '00000000-0000-4000-c960-%';
--   DELETE FROM wa_conversations WHERE phone IN (SELECT phone FROM clients WHERE id LIKE '00000000-0000-4000-c100-%');
--   DELETE FROM deals WHERE id LIKE '00000000-0000-4000-c500-%';
--   DELETE FROM clients WHERE id LIKE '00000000-0000-4000-c100-%';
--   DELETE FROM teams WHERE name LIKE 'Sample %';
--   DELETE FROM lead_tags WHERE label LIKE 'Sample %';
--   DELETE FROM properties WHERE id IN ('00000000-0000-4000-a000-000000000035', '00000000-0000-4000-a000-000000000036');
--   DELETE FROM site_verifications WHERE id LIKE '00000000-0000-4000-c400-%';
--   DELETE FROM users WHERE id LIKE '00000000-0000-4000-8000-0000000000b_' OR id = '00000000-0000-4000-8000-0000000000a5';
--   DELETE FROM wa_optouts WHERE source = 'admin' AND phone IN (<the sample numbers below>);

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET @now = UTC_TIMESTAMP(3);

SET @priya   = '00000000-0000-4000-8000-0000000000b2';  -- agent, Buy desk
SET @karthik = '00000000-0000-4000-8000-0000000000b3';  -- agent, Rent desk
SET @ashwin  = '00000000-0000-4000-8000-0000000000b4';  -- channel partner (broker)
SET @nikhil  = '00000000-0000-4000-8000-0000000000b5';  -- field auditor
SET @reshma  = '00000000-0000-4000-8000-0000000000b6';  -- agent, Sale desk (owners selling)

-- ---------------------------------------------------------------------------
-- Staff (no phone numbers, so no team alerts go out for them)
-- ---------------------------------------------------------------------------
INSERT INTO users (id, role, is_active, agent_type, desk, name, email, company, rera_no, commission_pct, notes, wa_opt_out, created_at) VALUES
  (@priya,   'agent', 1, 'agent',   'buy',  'Sample Priya Shenoy',  'sample.priya@example.com',   NULL, 'PRM/KA/RERA/1257/AG/0101', 1.00, 'Buyers, Kadri–Bejai belt.', 1, @now - INTERVAL 90 DAY),
  (@karthik, 'agent', 1, 'agent',   'rent', 'Sample Karthik Rai',   'sample.karthik@example.com', NULL, NULL, 1.00, 'Rentals and commercial.', 1, @now - INTERVAL 60 DAY),
  (@ashwin,  'agent', 1, 'broker',  NULL,   'Sample Ashwin Mendon', 'sample.ashwin@example.com',  'Sample Coastline Realty', 'PRM/KA/RERA/1257/AG/0442', 0.50, 'Channel partner for Surathkal / Mulki.', 1, @now - INTERVAL 45 DAY),
  (@nikhil,  'agent', 1, 'auditor', NULL,   'Sample Nikhil Salian', 'sample.nikhil@example.com',  NULL, NULL, NULL, 'Field auditor: site visits before approval.', 1, @now - INTERVAL 30 DAY),
  (@reshma,  'agent', 1, 'agent',   'sale', 'Sample Reshma Alva',   'sample.reshma@example.com',  NULL, NULL, 1.00, 'Owners selling; takes seller leads.', 1, @now - INTERVAL 20 DAY)
ON DUPLICATE KEY UPDATE name = VALUES(name), email = VALUES(email), agent_type = VALUES(agent_type), desk = VALUES(desk), company = VALUES(company), wa_opt_out = 1;

-- ---------------------------------------------------------------------------
-- Leads: website enquirers (linked to their enquiries) and walk-in / phone / partner leads
-- ---------------------------------------------------------------------------
INSERT INTO clients (id, name, phone, email, type, desk, status, source, listing_type, property_types, localities, bedrooms,
  budget_min, budget_max, deal_value, temperature, notes, lost_reason, property_id, assigned_to, broker_id,
  next_follow_up, last_contact_at, first_contact_at, stage_changed_at, created_by, created_at) VALUES
  -- Website enquirers
  ('00000000-0000-4000-c100-000000000011', 'Sample Prakash Rao', '919845011111', NULL, 'buyer', 'buy', 'contacted', 'website', 'sale',
   '["apartment"]', 'Kadri, Bejai', 3, 7000000, 9000000, NULL, 'warm', 'Wants east-facing, ready to move.', NULL,
   '00000000-0000-4000-8000-000000000001', @priya, NULL, @now - INTERVAL 2 HOUR, @now - INTERVAL 1 DAY, @now - INTERVAL 30 MINUTE, @now - INTERVAL 1 DAY, NULL, @now - INTERVAL 40 MINUTE),
  ('00000000-0000-4000-c100-000000000012', 'Sample Divya Nayak', '919845022222', 'divya.n@example.com', 'tenant', 'rent', 'site_visit', 'website', 'rent',
   '["apartment"]', 'Bejai, Kodialbail', 2, NULL, 25000, NULL, 'hot', 'Family of three, 2-year lease.', NULL,
   '00000000-0000-4000-8000-000000000002', @karthik, NULL, @now + INTERVAL 1 DAY, @now - INTERVAL 3 HOUR, @now - INTERVAL 160 MINUTE, @now - INTERVAL 3 HOUR, NULL, @now - INTERVAL 3 HOUR),
  ('00000000-0000-4000-c100-000000000013', 'Sample Arjun Bhat', '919845033333', NULL, 'tenant', 'rent', 'new', 'website', 'rent',
   '["office"]', 'Hampankatta', NULL, NULL, 160000, NULL, NULL, 'Office for 25 people.', NULL,
   '00000000-0000-4000-8000-000000000006', @karthik, NULL, @now + INTERVAL 3 HOUR, NULL, NULL, @now - INTERVAL 5 HOUR, NULL, @now - INTERVAL 5 HOUR),
  ('00000000-0000-4000-c100-000000000014', 'Sample Meera D''Souza', '919845044444', NULL, 'buyer', 'buy', 'negotiation', 'website', 'sale',
   '["villa","independent_house"]', 'Derebail, Kottara', 4, 25000000, 35000000, NULL, 'hot', 'Second visit with parents on Sunday.', NULL,
   '00000000-0000-4000-8000-000000000003', @priya, NULL, @now + INTERVAL 2 DAY, @now - INTERVAL 2 DAY, @now - INTERVAL 23 HOUR, @now - INTERVAL 2 DAY, NULL, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c100-000000000015', 'Sample Imran Sheikh', '919845055555', NULL, 'buyer', 'buy', 'won', 'website', 'sale',
   '["apartment"]', 'Lalbagh', 3, 14000000, 17000000, 16000000, NULL, 'NRI buyer, closed via video walkthrough.', NULL,
   '00000000-0000-4000-8000-000000000009', @priya, @ashwin, NULL, @now - INTERVAL 12 DAY, @now - INTERVAL 2 DAY, @now - INTERVAL 12 DAY, NULL, @now - INTERVAL 30 DAY),
  ('00000000-0000-4000-c100-000000000016', 'Sample Kavya Hegde', '919845066666', NULL, 'tenant', 'rent', 'lost', 'website', 'rent',
   '["apartment"]', 'Kankanady', 1, NULL, 12000, NULL, 'cold', NULL, 'Found a flat through a relative',
   '00000000-0000-4000-8000-000000000010', @karthik, NULL, NULL, @now - INTERVAL 2 DAY, @now - INTERVAL 3 DAY, @now - INTERVAL 2 DAY, NULL, @now - INTERVAL 3 DAY),
  ('00000000-0000-4000-c100-000000000017', 'Sample Suresh Poojary', '919845077777', NULL, 'investor', 'buy', 'new', 'website', 'sale',
   '["plot"]', 'Surathkal', NULL, 4000000, 7000000, NULL, NULL, 'Asked for survey number and RTC.', NULL,
   '00000000-0000-4000-8000-000000000005', NULL, NULL, NULL, NULL, NULL, @now - INTERVAL 4 DAY, NULL, @now - INTERVAL 4 DAY),
  ('00000000-0000-4000-c100-000000000018', 'Sample Nisha Kotian', '919845088888', NULL, 'buyer', 'buy', 'new', 'website', 'sale',
   '["apartment"]', 'Kadri', 2, NULL, 7000000, NULL, NULL, 'Similar flats in Kadri under 70 L.', NULL,
   '00000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, NULL, @now - INTERVAL 6 DAY, NULL, @now - INTERVAL 6 DAY),
  ('00000000-0000-4000-c100-000000000019', 'Sample Lavanya Kamath', '919811100006', NULL, 'buyer', 'buy', 'won', 'facebook_ads', 'sale',
   '["independent_house"]', 'Urwa', 3, 9000000, 10000000, 9800000, NULL, 'Came from the Facebook lead form. Agreement signed.', NULL,
   '00000000-0000-4000-8000-000000000007', @priya, NULL, NULL, @now - INTERVAL 1 DAY, @now - INTERVAL 20 DAY, @now - INTERVAL 1 DAY, NULL, @now - INTERVAL 21 DAY),
  -- Walk-in, phone, partner and referral leads
  ('00000000-0000-4000-c100-000000000001', 'Sample Ganesh Acharya', '919811100001', 'ganesh.a@example.com', 'buyer', 'buy', 'new', 'walk_in', 'sale',
   '["apartment"]', 'Kodialbail, Lalbagh', 3, 9000000, 13000000, NULL, 'warm', 'Walked into the office, wants ready-to-move.', NULL,
   NULL, @priya, NULL, @now + INTERVAL 5 HOUR, NULL, NULL, @now - INTERVAL 1 DAY, @priya, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c100-000000000002', 'Sample Sowmya Bhandary', '919811100002', NULL, 'seller', 'sale', 'contacted', 'phone', 'sale',
   '["independent_house"]', 'Urwa', NULL, NULL, NULL, NULL, 'warm', 'Selling her parents'' house in Urwa. Photos next week.', NULL,
   NULL, @reshma, NULL, @now - INTERVAL 1 DAY, @now - INTERVAL 4 DAY, @now - INTERVAL 6 DAY, @now - INTERVAL 4 DAY, @reshma, @now - INTERVAL 6 DAY),
  ('00000000-0000-4000-c100-000000000003', 'Sample Mohammed Arif', '919811100003', NULL, 'investor', 'buy', 'negotiation', 'broker', 'sale',
   '["plot"]', 'Surathkal, Mulki', NULL, 4000000, 8000000, NULL, 'hot', 'Plots near NITK for rental cottages.', NULL,
   '00000000-0000-4000-8000-000000000005', @priya, @ashwin, @now + INTERVAL 1 DAY, @now - INTERVAL 1 DAY, @now - INTERVAL 14 DAY, @now - INTERVAL 1 DAY, @ashwin, @now - INTERVAL 15 DAY),
  ('00000000-0000-4000-c100-000000000004', 'Sample Deepa & Vinay Pai', '919811100004', NULL, 'tenant', 'rent', 'new', 'whatsapp', 'rent',
   '["apartment"]', 'Kadri', 2, 15000, 22000, NULL, NULL, 'Moving from Bengaluru next month.', NULL,
   NULL, NULL, NULL, NULL, NULL, NULL, @now - INTERVAL 3 HOUR, NULL, @now - INTERVAL 3 HOUR),
  ('00000000-0000-4000-c100-000000000005', 'Sample Ramesh Kotian', '919811100005', NULL, 'landlord', 'rent', 'won', 'referral', 'rent',
   '["shop"]', 'Falnir', NULL, NULL, NULL, 180000, NULL, 'Let his Falnir showroom through us.', NULL,
   '00000000-0000-4000-8000-000000000008', @karthik, NULL, NULL, @now - INTERVAL 20 DAY, @now - INTERVAL 39 DAY, @now - INTERVAL 20 DAY, @karthik, @now - INTERVAL 40 DAY)
ON DUPLICATE KEY UPDATE name = VALUES(name);

UPDATE enquiries SET client_id = '00000000-0000-4000-c100-000000000011' WHERE id = '00000000-0000-4000-e000-000000000001';
UPDATE enquiries SET client_id = '00000000-0000-4000-c100-000000000012' WHERE id = '00000000-0000-4000-e000-000000000002';
UPDATE enquiries SET client_id = '00000000-0000-4000-c100-000000000013' WHERE id = '00000000-0000-4000-e000-000000000003';
UPDATE enquiries SET client_id = '00000000-0000-4000-c100-000000000014' WHERE id = '00000000-0000-4000-e000-000000000004';
UPDATE enquiries SET client_id = '00000000-0000-4000-c100-000000000015' WHERE id = '00000000-0000-4000-e000-000000000005';
UPDATE enquiries SET client_id = '00000000-0000-4000-c100-000000000016' WHERE id = '00000000-0000-4000-e000-000000000006';
UPDATE enquiries SET client_id = '00000000-0000-4000-c100-000000000017' WHERE id = '00000000-0000-4000-e000-000000000007';
UPDATE enquiries SET client_id = '00000000-0000-4000-c100-000000000018' WHERE id = '00000000-0000-4000-e000-000000000008';

-- Sample numbers never get WhatsApp messages (broadcasts, matches and automations check this list).
INSERT IGNORE INTO wa_optouts (phone, source) VALUES
  ('919845011111', 'admin'), ('919845022222', 'admin'), ('919845033333', 'admin'), ('919845044444', 'admin'),
  ('919845055555', 'admin'), ('919845066666', 'admin'), ('919845077777', 'admin'), ('919845088888', 'admin'),
  ('919811100001', 'admin'), ('919811100002', 'admin'), ('919811100003', 'admin'), ('919811100004', 'admin'),
  ('919811100005', 'admin'), ('919811100006', 'admin');

-- ---------------------------------------------------------------------------
-- Timelines
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO client_activities (id, client_id, type, body, property_id, actor_id, created_at) VALUES
  ('00000000-0000-4000-c200-000000000001', '00000000-0000-4000-c100-000000000011', 'call',
   'Spoke for 10 min. Budget firm at 85–90 L, wants east-facing. Sent a shortlist.', '00000000-0000-4000-8000-000000000001', @priya, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c200-000000000002', '00000000-0000-4000-c100-000000000012', 'site_visit',
   'Visited the Bejai flat with family. Liked it, asking if the owner will do 20k.', '00000000-0000-4000-8000-000000000002', @karthik, @now - INTERVAL 3 HOUR),
  ('00000000-0000-4000-c200-000000000003', '00000000-0000-4000-c100-000000000014', 'meeting',
   'Met at the office. Shortlisted the Derebail villa; second visit with parents on Sunday.', '00000000-0000-4000-8000-000000000003', @priya, @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-c200-000000000004', '00000000-0000-4000-c100-000000000001', 'note',
   'Walk-in. Prefers 3 BHK near schools, ready to move.', NULL, @priya, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c200-000000000005', '00000000-0000-4000-c100-000000000002', 'call',
   'Discussed expected price (~95 L). She will share the khata and tax receipts.', NULL, @reshma, @now - INTERVAL 4 DAY),
  ('00000000-0000-4000-c200-000000000006', '00000000-0000-4000-c100-000000000003', 'site_visit',
   'Walked the Surathkal plot with Sample Ashwin (partner). Offered 55 L; owner asking 60 L.', '00000000-0000-4000-8000-000000000005', @priya, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c200-000000000007', '00000000-0000-4000-c100-000000000005', 'status',
   'Negotiation → Won', NULL, @karthik, @now - INTERVAL 20 DAY),
  ('00000000-0000-4000-c200-000000000008', '00000000-0000-4000-c100-000000000015', 'deal',
   'Deal closed: ₹1.6 Cr, fee ₹1.6 L received.', '00000000-0000-4000-8000-000000000009', @priya, @now - INTERVAL 12 DAY),
  ('00000000-0000-4000-c200-000000000009', '00000000-0000-4000-c100-000000000019', 'status',
   'Negotiation → Won. Deal waiting for the admin to check the fee (commission pending).', '00000000-0000-4000-8000-000000000007', @priya, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c200-000000000010', '00000000-0000-4000-c100-000000000016', 'status',
   'Contacted → Lost: found a flat through a relative.', NULL, @karthik, @now - INTERVAL 2 DAY);

-- ---------------------------------------------------------------------------
-- Tags, reminders, site visits with leads
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO lead_tags (label, color, position) VALUES
  ('Sample NRI', '#8b5cf6', 90), ('Sample Home loan', '#f59e0b', 91), ('Sample Ready to move', '#10b981', 92);
INSERT IGNORE INTO client_tags (client_id, tag_id, created_by)
  SELECT c.id, t.id, c.assigned_to FROM clients c JOIN lead_tags t ON
    (c.id = '00000000-0000-4000-c100-000000000015' AND t.label = 'Sample NRI')
    OR (c.id IN ('00000000-0000-4000-c100-000000000011', '00000000-0000-4000-c100-000000000019') AND t.label = 'Sample Home loan')
    OR (c.id IN ('00000000-0000-4000-c100-000000000011', '00000000-0000-4000-c100-000000000001') AND t.label = 'Sample Ready to move');

INSERT IGNORE INTO lead_reminders (id, client_id, user_id, remind_at, message, done_at, done_by, created_by, created_at) VALUES
  ('00000000-0000-4000-c700-000000000001', '00000000-0000-4000-c100-000000000011', @priya, @now + INTERVAL 1 HOUR,
   'Call Sample Prakash about the shortlist', NULL, NULL, @priya, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c700-000000000002', '00000000-0000-4000-c100-000000000012', @karthik, @now - INTERVAL 30 MINUTE,
   'Send the rental agreement draft to Sample Divya', NULL, NULL, @karthik, @now - INTERVAL 3 HOUR),
  ('00000000-0000-4000-c700-000000000003', '00000000-0000-4000-c100-000000000002', @reshma, @now - INTERVAL 2 DAY,
   'Collect khata copy from Sample Sowmya', @now - INTERVAL 1 DAY, @reshma, @reshma, @now - INTERVAL 4 DAY);

INSERT IGNORE INTO lead_visits (id, client_id, property_id, enquiry_id, scheduled_at, status, outcome, notes, assigned_to, created_by, created_at) VALUES
  ('00000000-0000-4000-c600-000000000001', '00000000-0000-4000-c100-000000000012', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-e000-000000000002',
   @now - INTERVAL 4 HOUR, 'done', 'interested', 'Liked the flat; asked for 20k rent.', @karthik, @karthik, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c600-000000000002', '00000000-0000-4000-c100-000000000014', '00000000-0000-4000-8000-000000000003', NULL,
   @now + INTERVAL 1 DAY, 'confirmed', NULL, 'Second visit with her parents.', @priya, @priya, @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-c600-000000000003', '00000000-0000-4000-c100-000000000011', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-e000-000000000001',
   @now + INTERVAL 2 DAY, 'requested', NULL, NULL, @priya, NULL, @now - INTERVAL 30 MINUTE),
  ('00000000-0000-4000-c600-000000000004', '00000000-0000-4000-c100-000000000003', '00000000-0000-4000-8000-000000000005', NULL,
   @now - INTERVAL 1 DAY, 'done', 'offer', 'Offered 55 L.', @priya, @ashwin, @now - INTERVAL 3 DAY),
  ('00000000-0000-4000-c600-000000000005', '00000000-0000-4000-c100-000000000016', '00000000-0000-4000-8000-000000000010', NULL,
   @now - INTERVAL 2 DAY, 'no_show', NULL, 'Didn''t turn up; later said she found a flat.', @karthik, @karthik, @now - INTERVAL 3 DAY);

-- ---------------------------------------------------------------------------
-- Deals: closed (paid), closed rent (part paid), in progress, commission pending
-- ---------------------------------------------------------------------------
INSERT INTO deals (id, client_id, property_id, desk, deal_type, title, deal_value, fee_pct, fee_amount, agent_id, agent_share_pct,
  partner_id, partner_share_pct, status, fee_status, fee_received, partner_paid, partner_paid_at, closed_at, notes, created_by, created_at) VALUES
  ('00000000-0000-4000-c500-000000000001', '00000000-0000-4000-c100-000000000015', '00000000-0000-4000-8000-000000000009', 'buy', 'sale',
   'Sample deal: Premium 3 BHK in Lalbagh', 16000000, 1.00, 160000, @priya, 40.00, @ashwin, 20.00,
   'closed', 'paid', 160000, 1, @now - INTERVAL 5 DAY, @now - INTERVAL 12 DAY, 'NRI buyer; partner referral.', @priya, @now - INTERVAL 14 DAY),
  ('00000000-0000-4000-c500-000000000002', '00000000-0000-4000-c100-000000000005', '00000000-0000-4000-8000-000000000008', 'rent', 'rent',
   'Sample deal: Falnir showroom let', 180000, NULL, 180000, @karthik, 50.00, NULL, NULL,
   'closed', 'partly_paid', 90000, 0, NULL, @now - INTERVAL 20 DAY, 'One month''s rent as fee; second half due.', @karthik, @now - INTERVAL 22 DAY),
  ('00000000-0000-4000-c500-000000000003', '00000000-0000-4000-c100-000000000014', '00000000-0000-4000-8000-000000000003', 'buy', 'sale',
   'Sample deal: 4 BHK villa in Derebail', 32500000, 1.00, 325000, @priya, 40.00, NULL, NULL,
   'in_progress', 'pending', 0, 0, NULL, NULL, 'Negotiating; owner at 3.25 Cr.', @priya, @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-c500-000000000004', '00000000-0000-4000-c100-000000000019', '00000000-0000-4000-8000-000000000007', 'buy', 'sale',
   'Sample deal: House with garden in Urwa', 9800000, 1.00, 98000, @priya, 40.00, NULL, NULL,
   'in_progress', 'pending', 0, 0, NULL, NULL, 'Lead is Won: an admin checks the fee and shares, then closes it.', @priya, @now - INTERVAL 1 DAY)
ON DUPLICATE KEY UPDATE title = VALUES(title);

INSERT IGNORE INTO deal_staff (deal_id, user_id, share_pct, sort, paid, paid_at) VALUES
  ('00000000-0000-4000-c500-000000000001', @priya, 40.00, 0, 1, @now - INTERVAL 5 DAY),
  ('00000000-0000-4000-c500-000000000002', @karthik, 50.00, 0, 0, NULL),
  ('00000000-0000-4000-c500-000000000003', @priya, 40.00, 0, 0, NULL),
  ('00000000-0000-4000-c500-000000000004', @priya, 30.00, 0, 0, NULL),
  ('00000000-0000-4000-c500-000000000004', @reshma, 10.00, 1, 0, NULL);

-- ---------------------------------------------------------------------------
-- Shortlist link (viewed) and matches waiting for approval
-- ---------------------------------------------------------------------------
INSERT INTO lead_shortlists (id, token, client_id, created_by, title, note, sent_at, first_viewed_at, created_at, expires_at) VALUES
  ('00000000-0000-4000-c800-000000000001', 'SampleShortlistPrakash01', '00000000-0000-4000-c100-000000000011', @priya,
   'Sample picks for Prakash', 'Three east-facing options in your budget.', @now - INTERVAL 1 DAY, @now - INTERVAL 20 HOUR, @now - INTERVAL 1 DAY, @now + INTERVAL 29 DAY)
ON DUPLICATE KEY UPDATE title = VALUES(title);
INSERT IGNORE INTO lead_shortlist_items (shortlist_id, property_id, sort_order) VALUES
  ('00000000-0000-4000-c800-000000000001', '00000000-0000-4000-8000-000000000001', 0),
  ('00000000-0000-4000-c800-000000000001', '00000000-0000-4000-8000-000000000009', 1),
  ('00000000-0000-4000-c800-000000000001', '00000000-0000-4000-8000-000000000004', 2);

-- reminded_at is set so the 4-hour "still waiting" reminder never fires for sample matches.
INSERT IGNORE INTO lead_match_drafts (id, client_id, kind, property_ids, status, reminded_at, created_at) VALUES
  ('00000000-0000-4000-c900-000000000001', '00000000-0000-4000-c100-000000000018', 'new_lead',
   '["00000000-0000-4000-8000-000000000001","00000000-0000-4000-8000-000000000004"]', 'pending', @now, @now - INTERVAL 6 DAY),
  ('00000000-0000-4000-c900-000000000002', '00000000-0000-4000-c100-000000000017', 'new_listing',
   '["00000000-0000-4000-8000-000000000005"]', 'pending', @now, @now - INTERVAL 5 HOUR);

-- ---------------------------------------------------------------------------
-- WhatsApp live chat (Chats) and a sent broadcast
-- ---------------------------------------------------------------------------
INSERT INTO wa_conversations (phone, profile_name, client_id, status, assigned_to, labels, starred, unread, last_message_at, last_inbound_at, last_preview, last_direction, created_at) VALUES
  ('919845022222', 'Sample Divya', '00000000-0000-4000-c100-000000000012', 'open', @karthik, '["Sample rent"]', 1, 1,
   @now - INTERVAL 40 MINUTE, @now - INTERVAL 40 MINUTE, 'Can the owner do 20,000 if we sign for 2 years?', 'in', @now - INTERVAL 1 DAY),
  ('919811100004', 'Sample Deepa Pai', '00000000-0000-4000-c100-000000000004', 'pending', NULL, NULL, 0, 2,
   @now - INTERVAL 3 HOUR, @now - INTERVAL 3 HOUR, 'Any 2 BHK in Kadri around 20k?', 'in', @now - INTERVAL 3 HOUR),
  ('919845055555', 'Sample Imran', '00000000-0000-4000-c100-000000000015', 'resolved', @priya, NULL, 0, 0,
   @now - INTERVAL 11 DAY, @now - INTERVAL 11 DAY, 'Thank you, all the best!', 'out', @now - INTERVAL 20 DAY)
ON DUPLICATE KEY UPDATE profile_name = VALUES(profile_name);

INSERT IGNORE INTO wa_chat_messages (id, phone, direction, kind, body, status, source, sent_by, created_at) VALUES
  ('00000000-0000-4000-c950-000000000001', '919845022222', 'in',  'text', 'Hi, is the Bejai flat still available from the 15th?', 'received', 'customer', NULL, @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-c950-000000000002', '919845022222', 'out', 'text', 'Hi Sample Divya, yes it is. Shall we fix a visit tomorrow at 5 pm?', 'read', 'agent', @karthik, @now - INTERVAL 23 HOUR),
  ('00000000-0000-4000-c950-000000000003', '919845022222', 'note','text', 'Owner may agree to 20k for a 2-year lease. Check before replying.', 'received', 'agent', @karthik, @now - INTERVAL 2 HOUR),
  ('00000000-0000-4000-c950-000000000004', '919845022222', 'in',  'text', 'Can the owner do 20,000 if we sign for 2 years?', 'received', 'customer', NULL, @now - INTERVAL 40 MINUTE),
  ('00000000-0000-4000-c950-000000000005', '919811100004', 'in',  'text', 'Hello! We are moving from Bengaluru.', 'received', 'customer', NULL, @now - INTERVAL 190 MINUTE),
  ('00000000-0000-4000-c950-000000000006', '919811100004', 'in',  'text', 'Any 2 BHK in Kadri around 20k?', 'received', 'customer', NULL, @now - INTERVAL 3 HOUR),
  ('00000000-0000-4000-c950-000000000007', '919845055555', 'out', 'text', 'Thank you, all the best!', 'read', 'agent', @priya, @now - INTERVAL 11 DAY);

INSERT INTO broadcasts (id, name, template_name, template_lang, template_category, config, audience, status, scheduled_at, started_at, finished_at, created_at) VALUES
  ('00000000-0000-4000-c960-000000000001', 'Sample New listings this week', 'new_listing_alert', 'en', 'MARKETING',
   '{"body":"Hi {{1}}, new homes in {{2}} this week. Reply to see them.","header":null,"headerFormat":null,"footer":"Sample broadcast","buttons":[],"headerMedia":null,"variables":[{"kind":"field","field":"name","fallback":"there"},{"kind":"text","value":"Mangalore"}],"headerVariables":[]}',
   '{"picked":["00000000-0000-4000-c100-000000000011","00000000-0000-4000-c100-000000000014","00000000-0000-4000-c100-000000000001"]}', 'done', @now - INTERVAL 3 DAY, @now - INTERVAL 3 DAY, @now - INTERVAL 3 DAY, @now - INTERVAL 3 DAY)
ON DUPLICATE KEY UPDATE name = VALUES(name);
INSERT IGNORE INTO broadcast_recipients (broadcast_id, phone, name, params, status, sent_at, replied_at) VALUES
  ('00000000-0000-4000-c960-000000000001', '919845011111', 'Sample Prakash Rao', '{"body":["Sample Prakash","Mangalore"],"header":[]}', 'read', @now - INTERVAL 3 DAY, @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-c960-000000000001', '919845044444', 'Sample Meera D''Souza', '{"body":["Sample Meera","Mangalore"],"header":[]}', 'delivered', @now - INTERVAL 3 DAY, NULL),
  ('00000000-0000-4000-c960-000000000001', '919811100001', 'Sample Ganesh Acharya', '{"body":["Sample Ganesh","Mangalore"],"header":[]}', 'failed', NULL, NULL);

-- ---------------------------------------------------------------------------
-- Teams
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO teams (name, desk, description) VALUES
  ('Sample Buy team', 'buy', 'Sample team: buyers and investors.'),
  ('Sample Rent team', 'rent', 'Sample team: tenants and landlords.');
INSERT IGNORE INTO team_members (team_id, user_id, role)
  SELECT t.id, u.id, IF(u.id = @priya OR u.id = @karthik, 'tl', 'member') FROM teams t JOIN users u ON
    (t.name = 'Sample Buy team' AND u.id IN (@priya, @reshma)) OR (t.name = 'Sample Rent team' AND u.id = @karthik);

-- ---------------------------------------------------------------------------
-- Member account: a visitor (no listings) who made enquiries and saved properties
-- ---------------------------------------------------------------------------
INSERT INTO users (id, role, name, phone, email, phone_verified_at, last_login_at, wa_opt_out, created_at) VALUES
  ('00000000-0000-4000-8000-0000000000a5', 'owner', 'Sample Divya Nayak', '919845022222', 'divya.n@example.com',
   @now - INTERVAL 3 DAY, @now - INTERVAL 2 HOUR, 1, @now - INTERVAL 3 DAY)
ON DUPLICATE KEY UPDATE name = VALUES(name), wa_opt_out = 1;
UPDATE users SET last_login_at = @now - INTERVAL 1 DAY WHERE id IN ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a3');
UPDATE users SET last_login_at = @now - INTERVAL 5 DAY WHERE id IN ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a4');

UPDATE enquiries SET user_id = '00000000-0000-4000-8000-0000000000a5' WHERE id = '00000000-0000-4000-e000-000000000002';

INSERT IGNORE INTO saved_properties (user_id, property_id, created_at) VALUES
  ('00000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-000000000002', @now - INTERVAL 3 DAY),
  ('00000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-000000000010', @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-a000-000000000034', @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000009', @now - INTERVAL 4 DAY);

-- Conversation on her enquiry: our reply, then her follow-up (unread by staff).
INSERT IGNORE INTO enquiry_messages (id, enquiry_id, sender, author_id, body, read_at, created_at) VALUES
  ('00000000-0000-4000-c300-000000000001', '00000000-0000-4000-e000-000000000002', 'staff', @karthik,
   'Hi Divya, yes it is available from the 15th. The owner prefers a family. Shall we fix a visit tomorrow at 5 pm?', @now - INTERVAL 150 MINUTE, @now - INTERVAL 160 MINUTE),
  ('00000000-0000-4000-c300-000000000002', '00000000-0000-4000-e000-000000000002', 'member', '00000000-0000-4000-8000-0000000000a5',
   'Thanks! We visited today and liked it. Can the owner do 20,000 if we sign for 2 years?', NULL, @now - INTERVAL 40 MINUTE),
  -- A reply on a guest enquiry (they'll see it once they sign up with that number).
  ('00000000-0000-4000-c300-000000000003', '00000000-0000-4000-e000-000000000001', 'staff', @priya,
   'Hello Prakash, the price has a little room. I have shared two similar options on WhatsApp too.', NULL, @now - INTERVAL 20 MINUTE);

-- ---------------------------------------------------------------------------
-- Listing approval: visit booked, audit passed (ready to approve), audit skipped, partner listing
-- ---------------------------------------------------------------------------
-- BRX-2026-0025 (pending): the auditor's visit is booked for tomorrow.
INSERT INTO site_verifications (id, property_id, status, scheduled_at, assigned_to, notes, created_at) VALUES
  ('00000000-0000-4000-c400-000000000001', '00000000-0000-4000-a000-000000000025', 'scheduled', @now + INTERVAL 1 DAY,
   @nikhil, 'Owner will meet at the gate. Check parking and water supply.', @now - INTERVAL 1 HOUR)
ON DUPLICATE KEY UPDATE assigned_to = VALUES(assigned_to);

-- BRX-2026-0028 (under review): audit passed, waiting for the final approval.
INSERT IGNORE INTO site_verifications (id, property_id, status, result, scheduled_at, assigned_to, visited_at, checklist, notes, created_at) VALUES
  ('00000000-0000-4000-c400-000000000002', '00000000-0000-4000-a000-000000000028', 'completed', 'verified', @now - INTERVAL 1 DAY,
   @nikhil, @now - INTERVAL 20 HOUR, '{"owner_met":true,"address_matches":true,"photos_match":true,"details_match":true,"documents_seen":true,"access_ok":true}', 'All as listed. 15 workstations confirmed.', @now - INTERVAL 2 DAY);
UPDATE properties SET verified_at = @now - INTERVAL 20 HOUR, verified_by = @nikhil
  WHERE id = '00000000-0000-4000-a000-000000000028' AND verified_at IS NULL;

-- BRX-2026-0035 (live): an admin skipped the site audit. Shows "Audit skipped", never Verified.
-- BRX-2026-0036 (pending): submitted by the channel partner for their client.
INSERT INTO properties (id, reference_no, status, listing_type, property_type, title, description, price, price_negotiable,
  locality, city, private_address, bedrooms, bathrooms, area_sqft, furnishing, floor, property_age, amenities, featured,
  owner_id, partner_id, submitted_at, approved_at, expires_at, audit_skipped_at, audit_skip_reason, original_submission, created_at) VALUES
  ('00000000-0000-4000-a000-000000000035', 'BRX-2026-0035', 'approved', 'sale', 'apartment',
   'Sample 2 BHK in our own project at Kadri',
   'Ready 2 BHK in a completed building inspected by the team. Lift, covered parking and power backup.',
   6800000, 1, 'Kadri', 'Mangalore', 'Flat 501, Coastal Greens, Kadri', 2, 2, 1120, 'semi_furnished', '5 of 8', 'New', '["Car parking","Lift","Power backup"]', 0,
   '00000000-0000-4000-8000-0000000000a1', NULL, @now - INTERVAL 2 DAY, @now - INTERVAL 1 DAY, @now + INTERVAL 89 DAY,
   @now - INTERVAL 1 DAY, 'Sample: our own project, already inspected by the team', NULL, @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-a000-000000000036', 'BRX-2026-0036', 'pending', 'sale', 'plot',
   'Sample 8 cents plot near Mulki beach road',
   'Residential plot with clear title on a 20 ft road, 1 km from Mulki beach. Submitted by our channel partner.',
   3900000, 1, 'Mulki', 'Mangalore', 'Sy. No. 45/2, Karnad, Mulki', NULL, NULL, 3485, NULL, NULL, NULL, '[]', 0,
   '00000000-0000-4000-8000-0000000000a4', @ashwin, @now - INTERVAL 8 HOUR, NULL, NULL,
   NULL, NULL, '{"title":"Sample 8 cents plot near Mulki beach road","price":3900000}', @now - INTERVAL 8 HOUR)
ON DUPLICATE KEY UPDATE title = VALUES(title);

INSERT IGNORE INTO property_images (id, property_id, storage_path, watermarked_path, sort_order, is_cover, is_visible, approved, created_at) VALUES
  ('00000000-0000-4000-b000-000000003501', '00000000-0000-4000-a000-000000000035', 'demo/samples/kadri-1.webp', '/samples/kadri-1.webp', 0, 1, 1, 1, @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-b000-000000003502', '00000000-0000-4000-a000-000000000035', 'demo/samples/kadri-2.webp', '/samples/kadri-2.webp', 1, 0, 1, 1, @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-b000-000000003503', '00000000-0000-4000-a000-000000000035', 'demo/samples/kadri-3.webp', '/samples/kadri-3.webp', 2, 0, 1, 1, @now - INTERVAL 2 DAY),
  ('00000000-0000-4000-b000-000000003601', '00000000-0000-4000-a000-000000000036', 'demo/samples/surathkal-2.webp', '/samples/surathkal-2.webp', 0, 1, 1, 0, @now - INTERVAL 8 HOUR),
  ('00000000-0000-4000-b000-000000003602', '00000000-0000-4000-a000-000000000036', 'demo/samples/surathkal-3.webp', '/samples/surathkal-3.webp', 1, 0, 1, 0, @now - INTERVAL 8 HOUR),
  ('00000000-0000-4000-b000-000000003603', '00000000-0000-4000-a000-000000000036', 'demo/samples/surathkal-1.webp', '/samples/surathkal-1.webp', 2, 0, 1, 0, @now - INTERVAL 8 HOUR);

UPDATE app_config SET value = GREATEST(CAST(value AS UNSIGNED), 36) WHERE name = 'ref_seq';

INSERT IGNORE INTO activity_log (id, entity_type, entity_id, action, actor_type, actor_id, diff, created_at) VALUES
  ('00000000-0000-4000-d000-000000000010', 'property', '00000000-0000-4000-a000-000000000035', 'approved_audit_skipped', 'admin', NULL,
   '{"reason":"Sample: our own project, already inspected by the team"}', @now - INTERVAL 1 DAY),
  ('00000000-0000-4000-d000-000000000011', 'property', '00000000-0000-4000-a000-000000000036', 'submitted', 'admin', @ashwin, NULL, @now - INTERVAL 8 HOUR);
