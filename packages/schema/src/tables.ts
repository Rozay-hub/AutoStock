// ============================================
// SQLite Sync Tables (for desktop & mobile)
// ============================================

export const SQLITE_SYNC_TABLES = `
-- Sync outbox: stores events pending upload
CREATE TABLE IF NOT EXISTS sync_outbox (
  event_id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
  retry_count INTEGER DEFAULT 0,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_seq ON sync_outbox(seq);

-- Sync state: tracks cursor and device identity
CREATE TABLE IF NOT EXISTS sync_state (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  device_id TEXT NOT NULL,
  cursor TEXT DEFAULT '',
  last_sync_at TEXT,
  last_seq_sent INTEGER DEFAULT 0
);

-- Applied events: tracks remote events already applied locally
CREATE TABLE IF NOT EXISTS applied_events (
  event_id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- Cached auth: stores encrypted session for offline login
CREATE TABLE IF NOT EXISTS cached_auth (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  user_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  user_profile_json TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  last_online_login TEXT NOT NULL,
  refresh_token_encrypted TEXT,
  access_token_encrypted TEXT,
  token_expires_at TEXT
);
`;

// ============================================
// Postgres Tables (for backend API)
// ============================================

export const POSTGRES_SCHEMA = `
-- Businesses
CREATE TABLE IF NOT EXISTS businesses (
  id UUID PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  address_street VARCHAR(255),
  address_city VARCHAR(255),
  address_state VARCHAR(255),
  phone VARCHAR(50),
  email VARCHAR(255),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES businesses(id),
  full_name VARCHAR(255) NOT NULL,
  email VARCHAR(255),
  phone VARCHAR(50),
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK(role IN ('owner', 'employee')),
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_business ON users(business_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);

-- Refresh tokens
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(255) NOT NULL,
  device_id VARCHAR(255) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hash ON refresh_tokens(token_hash);

-- Invite codes
CREATE TABLE IF NOT EXISTS invite_codes (
  id UUID PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES businesses(id),
  code VARCHAR(20) NOT NULL UNIQUE,
  used_by UUID REFERENCES users(id),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invite_codes_code ON invite_codes(code);

-- Device registry
CREATE TABLE IF NOT EXISTS device_registry (
  device_id VARCHAR(255) PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES businesses(id),
  user_id UUID NOT NULL REFERENCES users(id),
  device_name VARCHAR(255),
  is_revoked BOOLEAN DEFAULT FALSE,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES users(id),
  last_seen_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_registry_business ON device_registry(business_id);

-- Event log (durable sync events)
CREATE TABLE IF NOT EXISTS event_log (
  id SERIAL,
  event_id UUID NOT NULL UNIQUE,
  business_id UUID NOT NULL REFERENCES businesses(id),
  device_id VARCHAR(255) NOT NULL,
  seq INTEGER NOT NULL,
  event_type VARCHAR(50) NOT NULL,
  payload_json JSONB NOT NULL,
  server_seq BIGSERIAL,
  created_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_event_log_business_seq ON event_log(business_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_event_log_device_seq ON event_log(device_id, seq);
CREATE INDEX IF NOT EXISTS idx_event_log_event_id ON event_log(event_id);
`;
