-- WhatsApp live chat (Admin → WhatsApp → Live chat, src/lib/wa-inbox.ts).
--   * wa_conversations: one row per WhatsApp number we chat with: who it's assigned to,
--     open / pending / resolved, unread count, labels, and when they last wrote to us
--     (free-form replies are only allowed for 24 hours after that, Meta's rule).
--   * wa_chat_messages: every message in a chat: what they sent us (text, photos,
--     documents, voice notes, locations, button taps), what the team sent from the chat
--     (text, files, templates, auto-replies) and internal notes the customer never sees.
--     Website notifications and broadcasts stay in `messages` / `broadcast_recipients`
--     and are shown in the same thread.
--   * wa_quick_replies: saved answers, typed with "/" in the chat box.
-- Settings (auto-replies, business hours) live in app_config "wa_inbox_settings".
-- Additive only. Apply after 018_lead_match_drafts.sql:
--   mysql -h HOST -u USER -p DBNAME < db/migrations/019_wa_inbox.sql

SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE TABLE IF NOT EXISTS wa_conversations (
  phone            VARCHAR(20)  CHARACTER SET ascii NOT NULL PRIMARY KEY,  -- digits with country code
  profile_name     VARCHAR(120) NULL,          -- the name on their WhatsApp profile
  client_id        CHAR(36)     CHARACTER SET ascii NULL,
  status           ENUM('open', 'pending', 'resolved') NOT NULL DEFAULT 'open',
  assigned_to      CHAR(36)     CHARACTER SET ascii NULL,
  labels           TEXT         NULL,          -- JSON array of short labels
  starred          TINYINT(1)   NOT NULL DEFAULT 0,
  unread           INT          NOT NULL DEFAULT 0,
  last_message_at  DATETIME(3)  NULL,
  last_inbound_at  DATETIME(3)  NULL,          -- opens Meta's 24-hour reply window
  last_preview     VARCHAR(255) NULL,
  last_direction   ENUM('in', 'out', 'note') NULL,
  welcomed_at      DATETIME(3)  NULL,          -- welcome auto-reply sent
  away_sent_at     DATETIME(3)  NULL,          -- last "we're closed" auto-reply
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY wa_conversations_last_idx (last_message_at),
  KEY wa_conversations_status_idx (status, last_message_at),
  KEY wa_conversations_assigned_idx (assigned_to, status),
  KEY wa_conversations_client_idx (client_id),
  CONSTRAINT wa_conversations_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL,
  CONSTRAINT wa_conversations_assigned_fk FOREIGN KEY (assigned_to) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wa_chat_messages (
  id               CHAR(36)     CHARACTER SET ascii NOT NULL PRIMARY KEY,
  phone            VARCHAR(20)  CHARACTER SET ascii NOT NULL,
  direction        ENUM('in', 'out', 'note') NOT NULL,
  kind             VARCHAR(20)  CHARACTER SET ascii NOT NULL DEFAULT 'text',  -- text, image, document, audio, video, sticker, location, contacts, button, interactive, reaction, template, unsupported
  body             TEXT         NULL,
  media_id         VARCHAR(128) CHARACTER SET ascii NULL,   -- Meta media id (inbound, or uploaded for sending)
  media_mime       VARCHAR(100) NULL,
  media_name       VARCHAR(255) NULL,
  meta             TEXT         NULL,          -- JSON: location, contacts, template name, reply-to…
  wa_message_id    VARCHAR(128) CHARACTER SET ascii NULL,
  status           ENUM('received', 'queued', 'sent', 'delivered', 'read', 'failed') NOT NULL DEFAULT 'received',
  error            VARCHAR(500) NULL,
  source           ENUM('customer', 'agent', 'template', 'auto') NOT NULL DEFAULT 'customer',
  sent_by          CHAR(36)     CHARACTER SET ascii NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY wa_chat_messages_thread_idx (phone, created_at),
  UNIQUE KEY wa_chat_messages_wa_uq (wa_message_id),
  CONSTRAINT wa_chat_messages_conv_fk FOREIGN KEY (phone) REFERENCES wa_conversations (phone) ON DELETE CASCADE,
  CONSTRAINT wa_chat_messages_sender_fk FOREIGN KEY (sent_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wa_quick_replies (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shortcut         VARCHAR(40)  NOT NULL,      -- typed after "/" in the chat box
  body             TEXT         NOT NULL,
  created_by       CHAR(36)     CHARACTER SET ascii NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY wa_quick_replies_shortcut_uq (shortcut),
  CONSTRAINT wa_quick_replies_creator_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO wa_quick_replies (shortcut, body) VALUES
  ('hi', 'Hi {name}, thanks for reaching out to us! How can I help you today?'),
  ('visit', 'Sure {name}, when would you like to visit the property? Please share a day and time that suits you.'),
  ('budget', 'Could you share your budget range and preferred locality, {name}? I''ll send you the best matching options.'),
  ('thanks', 'Thank you, {name}! Feel free to message us here any time.');
