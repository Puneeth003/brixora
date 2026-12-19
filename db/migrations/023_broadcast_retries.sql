-- 023: Broadcasts send slowly and retry by themselves (lib/broadcast).
--   attempts  how many times this recipient was sent to
--   retry_at  a failed send waiting to go again (status back to 'pending'); the runner
--             only picks rows whose retry_at has passed
--   Retried: Meta's rate limits and temporary errors (minutes later), and "not delivered to
--   maintain healthy ecosystem engagement" (131049, a day later). Not retried: numbers
--   that aren't on WhatsApp, opted out, bad template data.
-- Additive only. MariaDB 10.5+ / MySQL 8.

ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS attempts TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER status,
  ADD COLUMN IF NOT EXISTS retry_at DATETIME(3) NULL AFTER attempts;
