CREATE TABLE message_templates (
  id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'email',
  category TEXT NOT NULL DEFAULT 'transactional', subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0, approved_by TEXT, approved_at TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE communication_campaigns (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, template_id TEXT REFERENCES message_templates(id), channel TEXT NOT NULL DEFAULT 'email',
  subject TEXT NOT NULL, body TEXT NOT NULL, audience_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'draft',
  scheduled_at TEXT, approved_by TEXT, approved_at TEXT, sent_at TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_camp_status ON communication_campaigns(status, scheduled_at);
-- One row per recipient attempt. status: test_logged (recorded by the test provider, NOT delivered), sent, delivered, bounced, failed, skipped.
CREATE TABLE communication_logs (
  id TEXT PRIMARY KEY, campaign_id TEXT REFERENCES communication_campaigns(id), guest_id TEXT, template_key TEXT, channel TEXT NOT NULL,
  to_address TEXT, subject TEXT, body TEXT, status TEXT NOT NULL, reason TEXT, provider TEXT, provider_ref TEXT, kind TEXT NOT NULL DEFAULT 'campaign',
  at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX idx_log_once ON communication_logs(campaign_id, guest_id) WHERE campaign_id IS NOT NULL AND guest_id IS NOT NULL;
CREATE INDEX idx_log_status ON communication_logs(status, at);
CREATE TABLE suppressions (id TEXT PRIMARY KEY, address TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'email', reason TEXT NOT NULL, user_id TEXT, at TEXT NOT NULL, UNIQUE(address, channel));
CREATE TABLE notifications (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT, at TEXT NOT NULL, read_at TEXT);
CREATE INDEX idx_notif_at ON notifications(at);
