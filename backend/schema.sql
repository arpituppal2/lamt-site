CREATE TABLE IF NOT EXISTS subscribers (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  consent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unsubscribed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY,
  title TEXT,
  body TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS schedule_items (
  id SERIAL PRIMARY KEY,
  time TEXT NOT NULL,
  "end" TEXT NOT NULL,
  event TEXT NOT NULL,
  location TEXT NOT NULL,
  original_time TEXT,
  original_end TEXT,
  adjustment_reason TEXT,
  position INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE schedule_items ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schedule_items ADD COLUMN IF NOT EXISTS original_end TEXT;

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  resolved BOOLEAN NOT NULL DEFAULT false,
  replies JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS used_unsubscribe_tokens (
  token_hash TEXT PRIMARY KEY,
  used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS live_chats (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  status TEXT NOT NULL DEFAULT 'waiting',
  claimed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ
);

ALTER TABLE live_chats ADD COLUMN IF NOT EXISTS claimed_by TEXT;
ALTER TABLE live_chats ADD COLUMN IF NOT EXISTS push_endpoint TEXT;

CREATE INDEX IF NOT EXISTS idx_live_chats_status ON live_chats(status);
CREATE INDEX IF NOT EXISTS idx_live_chats_created_at ON live_chats(created_at DESC);

CREATE TABLE IF NOT EXISTS live_chat_messages (
  id SERIAL PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES live_chats(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  staff_name TEXT,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE live_chat_messages ADD COLUMN IF NOT EXISTS staff_name TEXT;

CREATE INDEX IF NOT EXISTS idx_live_chat_messages_chat_id ON live_chat_messages(chat_id, created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'volunteer',
  permanent BOOLEAN NOT NULL DEFAULT false,
  session_version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS revoked_sessions (
  token_hash TEXT PRIMARY KEY,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id SERIAL PRIMARY KEY,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student',
  topic_tournament BOOLEAN NOT NULL DEFAULT true,
  topic_daily BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'student';
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS audience_role TEXT NOT NULL DEFAULT 'all';
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS topic_tournament BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS topic_daily BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS site_config (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  mode TEXT NOT NULL DEFAULT 'OFFSEASON' CHECK (mode IN ('OFFSEASON', 'PRE_LAUNCH', 'LIVE_DAY', 'POST_EVENT')),
  event_name TEXT NOT NULL DEFAULT 'LAMT Gold 2027',
  target_timestamp TEXT NOT NULL DEFAULT '',
  offseason_subtitle TEXT NOT NULL DEFAULT '',
  show_arrival_prompt BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE site_config ADD COLUMN IF NOT EXISTS show_arrival_prompt BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS arrival_plans (
  id SERIAL PRIMARY KEY,
  role TEXT NOT NULL,
  arrival_method TEXT NOT NULL,
  arrival_window TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO site_config (id, mode, event_name, target_timestamp, offseason_subtitle)
SELECT
  1,
  CASE COALESCE((SELECT value FROM settings WHERE key = 'site_mode'), 'offseason')
    WHEN 'countdown' THEN 'PRE_LAUNCH'
    WHEN 'tournament' THEN 'LIVE_DAY'
    WHEN 'post_event' THEN 'POST_EVENT'
    ELSE 'OFFSEASON'
  END,
  'LAMT Gold 2027',
  '',
  ''
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS push_config (
  id INTEGER PRIMARY KEY DEFAULT 1,
  public_key TEXT NOT NULL,
  private_key TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO users (name, role, permanent) VALUES ('Arpit Uppal', 'admin', true) ON CONFLICT (name) DO NOTHING;
INSERT INTO users (name, role, permanent) VALUES ('Vicky Zhang', 'admin', true) ON CONFLICT (name) DO NOTHING;