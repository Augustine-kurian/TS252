-- Marketing campaigns, tracked links/QR codes (short code never changes once printed), and scan log (no raw IPs).
CREATE TABLE marketing_campaigns (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, objective TEXT, channel TEXT NOT NULL DEFAULT 'other',
  status TEXT NOT NULL DEFAULT 'draft', starts_on TEXT, ends_on TEXT, budget_cents INTEGER, notes TEXT,
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE tracking_links (
  id TEXT PRIMARY KEY, campaign_id TEXT REFERENCES marketing_campaigns(id), code TEXT NOT NULL UNIQUE, kind TEXT NOT NULL DEFAULT 'qr',
  label TEXT NOT NULL, location TEXT, destination TEXT NOT NULL DEFAULT '/home', utm_source TEXT NOT NULL, utm_medium TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_tl_campaign ON tracking_links(campaign_id);
CREATE TABLE link_scans (
  id TEXT PRIMARY KEY, link_id TEXT NOT NULL REFERENCES tracking_links(id), at TEXT NOT NULL,
  outcome TEXT NOT NULL, device TEXT, visitor_hash TEXT);
CREATE INDEX idx_ls_link ON link_scans(link_id, at);
