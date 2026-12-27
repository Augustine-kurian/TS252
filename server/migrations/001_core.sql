-- TS252 core schema (SQLite). Timestamps are UTC ISO-8601 text. Money is integer cents.
CREATE TABLE roles (id TEXT PRIMARY KEY, label TEXT NOT NULL);
CREATE TABLE permissions (id TEXT PRIMARY KEY);
CREATE TABLE role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id), permission_id TEXT NOT NULL REFERENCES permissions(id),
  PRIMARY KEY (role_id, permission_id));
CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles(id),
  active INTEGER NOT NULL DEFAULT 1, failed_logins INTEGER NOT NULL DEFAULT 0, locked_until TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, remember INTEGER NOT NULL DEFAULT 0);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, user_id TEXT, user_email TEXT, action TEXT NOT NULL,
  entity TEXT, entity_id TEXT, outcome TEXT NOT NULL, before_json TEXT, after_json TEXT);
CREATE INDEX idx_audit_at ON audit_logs(at);

CREATE TABLE guests (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, full_name TEXT NOT NULL, phone TEXT,
  city TEXT, state TEXT, country TEXT, category TEXT NOT NULL DEFAULT 'public',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT);
CREATE TABLE guest_consents (
  id TEXT PRIMARY KEY, guest_id TEXT NOT NULL REFERENCES guests(id), kind TEXT NOT NULL,
  granted INTEGER NOT NULL, source TEXT, at TEXT NOT NULL);
CREATE INDEX idx_consents_guest ON guest_consents(guest_id);
CREATE TABLE guest_notes (
  id TEXT PRIMARY KEY, guest_id TEXT NOT NULL REFERENCES guests(id), user_id TEXT,
  body TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE registrations (
  id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, guest_id TEXT NOT NULL UNIQUE REFERENCES guests(id),
  status TEXT NOT NULL DEFAULT 'new', source TEXT, medium TEXT, campaign TEXT, qr_ref TEXT,
  session_id TEXT, tags TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_reg_status ON registrations(status);
CREATE INDEX idx_reg_created ON registrations(created_at);

CREATE TABLE website_sessions (
  id TEXT PRIMARY KEY, started_at TEXT NOT NULL, landing_path TEXT, referrer_host TEXT,
  source TEXT, medium TEXT, campaign TEXT, qr_ref TEXT, device TEXT);
CREATE INDEX idx_ws_started ON website_sessions(started_at);
CREATE TABLE analytics_events (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES website_sessions(id),
  at TEXT NOT NULL, name TEXT NOT NULL, path TEXT, props_json TEXT);
CREATE INDEX idx_ev_name ON analytics_events(name, at);

CREATE TABLE enquiries (
  id TEXT PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL,
  source TEXT, status TEXT NOT NULL DEFAULT 'new', assigned_to TEXT, created_at TEXT NOT NULL);

CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE business_mode_history (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, user_id TEXT, config_json TEXT NOT NULL, note TEXT);
