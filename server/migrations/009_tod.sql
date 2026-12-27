-- TOD: customer codes, organization profiles, membership card inventory, activation, booking engine, slot waiting list, imports.
-- Extends existing tables (guests, corporate_accounts, reservations, member_accounts); nothing is dropped or rewritten.
ALTER TABLE guests ADD COLUMN customer_code TEXT;
CREATE UNIQUE INDEX idx_guest_code ON guests(customer_code) WHERE customer_code IS NOT NULL;

ALTER TABLE corporate_accounts ADD COLUMN org_code TEXT;
CREATE UNIQUE INDEX idx_org_code ON corporate_accounts(org_code) WHERE org_code IS NOT NULL;
ALTER TABLE corporate_accounts ADD COLUMN org_type TEXT NOT NULL DEFAULT 'corporate';
ALTER TABLE corporate_accounts ADD COLUMN logo TEXT;
ALTER TABLE corporate_accounts ADD COLUMN booking_priority INTEGER NOT NULL DEFAULT 0;
ALTER TABLE corporate_accounts ADD COLUMN segment_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE corporate_accounts ADD COLUMN max_seats_per_slot INTEGER;
ALTER TABLE corporate_accounts ADD COLUMN valid_from TEXT;
ALTER TABLE corporate_accounts ADD COLUMN valid_until TEXT;
ALTER TABLE corporate_accounts ADD COLUMN verification TEXT NOT NULL DEFAULT 'admin_approval';

CREATE TABLE membership_cards (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, serial TEXT UNIQUE,
  card_type TEXT NOT NULL CHECK (card_type IN ('individual','corporate','institutional','generic')),
  org_id TEXT REFERENCES corporate_accounts(id), status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','pending','activated','blocked')),
  status_before_block TEXT, holder_name TEXT, holder_email TEXT, employee_id TEXT, guest_id TEXT REFERENCES guests(id),
  priority INTEGER NOT NULL DEFAULT 0, valid_from TEXT, valid_until TEXT, activated_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_card_org ON membership_cards(org_id);
CREATE UNIQUE INDEX idx_card_guest ON membership_cards(guest_id) WHERE guest_id IS NOT NULL;
CREATE TABLE membership_allocations (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES corporate_accounts(id), first_code TEXT NOT NULL, last_code TEXT NOT NULL,
  quantity INTEGER NOT NULL, kind TEXT NOT NULL, user_id TEXT, at TEXT NOT NULL);
CREATE TABLE membership_activations (
  id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES membership_cards(id), guest_id TEXT NOT NULL REFERENCES guests(id),
  full_name TEXT NOT NULL, email TEXT NOT NULL, mobile TEXT NOT NULL, company_name TEXT, employee_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')), method TEXT NOT NULL,
  decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX idx_act_card ON membership_activations(card_id) WHERE status IN ('pending','approved');
CREATE UNIQUE INDEX idx_act_guest ON membership_activations(guest_id) WHERE status IN ('pending','approved');
CREATE TABLE org_employees (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES corporate_accounts(id), email TEXT NOT NULL, full_name TEXT, employee_id TEXT,
  created_at TEXT NOT NULL, UNIQUE (org_id, email));

CREATE TABLE booking_segments (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, categories TEXT NOT NULL, days TEXT NOT NULL,
  start_min INTEGER NOT NULL, last_start_min INTEGER NOT NULL, step_min INTEGER NOT NULL, duration_min INTEGER NOT NULL,
  seats INTEGER NOT NULL, tables INTEGER, max_guests INTEGER NOT NULL, waitlist_enabled INTEGER NOT NULL DEFAULT 1,
  from_date TEXT, to_date TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE booking_waitlist (
  id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, guest_id TEXT NOT NULL REFERENCES guests(id), account_id TEXT,
  segment_id TEXT NOT NULL REFERENCES booking_segments(id), service_date TEXT NOT NULL, start_min INTEGER NOT NULL,
  party_size INTEGER NOT NULL, category TEXT NOT NULL, org_id TEXT, priority INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','notified','converted','cancelled')),
  notified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX idx_bw_open ON booking_waitlist(guest_id, segment_id, service_date, start_min) WHERE status IN ('waiting','notified');
CREATE INDEX idx_bw_slot ON booking_waitlist(service_date, start_min, status);

ALTER TABLE reservations ADD COLUMN segment_id TEXT;
ALTER TABLE reservations ADD COLUMN account_id TEXT;
ALTER TABLE reservations ADD COLUMN customer_category TEXT;
ALTER TABLE reservations ADD COLUMN org_id TEXT;
ALTER TABLE reservations ADD COLUMN card_id TEXT;
ALTER TABLE reservations ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN confirm_code TEXT;
CREATE INDEX idx_res_org ON reservations(org_id);

CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE import_history (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, user_id TEXT, filename TEXT, total INTEGER NOT NULL, imported INTEGER NOT NULL, failed INTEGER NOT NULL);
