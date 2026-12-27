-- Guest/member accounts (email + password). Separate from staff users: no roles, no admin access.
-- email_verified stays 0 until staff confirm the person (no email provider is connected, so no emailed link exists).
CREATE TABLE member_accounts (
  id TEXT PRIMARY KEY, guest_id TEXT NOT NULL UNIQUE REFERENCES guests(id), email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, verified_by TEXT, verified_at TEXT,
  active INTEGER NOT NULL DEFAULT 1, failed_logins INTEGER NOT NULL DEFAULT 0, locked_until TEXT,
  created_at TEXT NOT NULL, last_login_at TEXT);
CREATE TABLE member_sessions (
  token_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES member_accounts(id),
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX idx_msess_member ON member_sessions(member_id);
