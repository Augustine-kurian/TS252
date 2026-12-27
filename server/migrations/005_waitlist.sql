-- Waitlist + invitations. A guest has at most one OPEN request; invitations are single-use, expiring, stored hashed.
CREATE TABLE waitlist_entries (
  id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, guest_id TEXT NOT NULL REFERENCES guests(id),
  status TEXT NOT NULL DEFAULT 'pending', party_size INTEGER NOT NULL DEFAULT 2, preferred_date TEXT, message TEXT,
  source TEXT, qr_ref TEXT, session_id TEXT, origin TEXT NOT NULL DEFAULT 'public', defer_until TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX idx_wl_open ON waitlist_entries(guest_id) WHERE status IN ('pending','approved','deferred','invited','accepted');
CREATE INDEX idx_wl_status ON waitlist_entries(status, created_at);
CREATE TABLE waitlist_decisions (
  id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES waitlist_entries(id), at TEXT NOT NULL,
  user_id TEXT, from_status TEXT, to_status TEXT NOT NULL, note TEXT);
CREATE INDEX idx_wd_entry ON waitlist_decisions(entry_id);
CREATE TABLE invitations (
  id TEXT PRIMARY KEY, guest_id TEXT NOT NULL REFERENCES guests(id), waitlist_id TEXT REFERENCES waitlist_entries(id),
  status TEXT NOT NULL DEFAULT 'issued', token_hash TEXT NOT NULL UNIQUE, party_size_allowed INTEGER NOT NULL,
  expires_at TEXT NOT NULL, issued_by TEXT, issued_at TEXT NOT NULL, accepted_at TEXT, used_at TEXT,
  reservation_id TEXT, revoked_reason TEXT);
CREATE INDEX idx_inv_status ON invitations(status, expires_at);
ALTER TABLE reservations ADD COLUMN invitation_id TEXT;
