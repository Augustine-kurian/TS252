-- VIP memberships, corporate accounts, physical coins and the coin ledger. Money is integer cents (USD).
CREATE TABLE memberships (
  id TEXT PRIMARY KEY, membership_no TEXT NOT NULL UNIQUE, guest_id TEXT NOT NULL REFERENCES guests(id),
  status TEXT NOT NULL DEFAULT 'draft', invited_by TEXT, relationship_manager TEXT, coin_id TEXT,
  activation_date TEXT, guest_allowance INTEGER NOT NULL DEFAULT 0, privileges TEXT NOT NULL DEFAULT '[]',
  benefits TEXT, instructions TEXT, activation_hash TEXT, activation_expires_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_mem_status ON memberships(status);

CREATE TABLE corporate_accounts (
  id TEXT PRIMARY KEY, corp_no TEXT NOT NULL UNIQUE, name TEXT NOT NULL, industry TEXT, address TEXT, billing_address TEXT,
  contact_name TEXT, contact_title TEXT, contact_email TEXT, contact_phone TEXT, account_manager TEXT,
  status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE corporate_packages (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, coins_qty INTEGER NOT NULL CHECK (coins_qty > 0),
  face_value_cents INTEGER NOT NULL CHECK (face_value_cents >= 0), price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  validity_days INTEGER, transferable INTEGER NOT NULL DEFAULT 0, partial_redemption INTEGER NOT NULL DEFAULT 1,
  max_group_size INTEGER, terms TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE corporate_orders (
  id TEXT PRIMARY KEY, order_no TEXT NOT NULL UNIQUE, corporate_id TEXT NOT NULL REFERENCES corporate_accounts(id),
  package_name TEXT NOT NULL, coins_qty INTEGER NOT NULL, face_value_cents INTEGER NOT NULL, price_cents INTEGER NOT NULL,
  validity_days INTEGER, status TEXT NOT NULL DEFAULT 'draft', invoice_no TEXT, allocated INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
-- Manually recorded payments (no payment provider is connected yet).
CREATE TABLE corporate_payments (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES corporate_orders(id), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL, reference TEXT, user_id TEXT, at TEXT NOT NULL);

CREATE TABLE coin_batches (
  id TEXT PRIMARY KEY, batch_no TEXT NOT NULL UNIQUE, quantity INTEGER NOT NULL, coin_type TEXT NOT NULL,
  manufactured_on TEXT, note TEXT, created_at TEXT NOT NULL);
CREATE TABLE coins (
  id TEXT PRIMARY KEY, serial TEXT NOT NULL UNIQUE, coin_type TEXT NOT NULL DEFAULT 'vip', batch_id TEXT REFERENCES coin_batches(id),
  status TEXT NOT NULL DEFAULT 'in_stock', status_before_block TEXT,
  face_value_cents INTEGER NOT NULL DEFAULT 0, balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  guest_id TEXT REFERENCES guests(id), corporate_id TEXT REFERENCES corporate_accounts(id), order_id TEXT REFERENCES corporate_orders(id),
  membership_id TEXT REFERENCES memberships(id), activation_hash TEXT, replaced_by TEXT,
  issued_at TEXT, activated_at TEXT, expires_at TEXT, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_coins_status ON coins(status);
CREATE INDEX idx_coins_corp ON coins(corporate_id);
CREATE TABLE coin_events (
  id TEXT PRIMARY KEY, coin_id TEXT NOT NULL REFERENCES coins(id), at TEXT NOT NULL, kind TEXT NOT NULL, user_id TEXT, note TEXT);
CREATE INDEX idx_coin_events ON coin_events(coin_id);
-- Append-only. Amounts are signed cents; balance_after is the coin balance once the entry applied.
CREATE TABLE coin_transactions (
  id TEXT PRIMARY KEY, coin_id TEXT NOT NULL REFERENCES coins(id), at TEXT NOT NULL, kind TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, balance_after_cents INTEGER NOT NULL, reservation_id TEXT, user_id TEXT,
  idempotency_key TEXT UNIQUE, note TEXT);
CREATE INDEX idx_cointx_coin ON coin_transactions(coin_id);
CREATE TRIGGER coin_tx_no_update BEFORE UPDATE ON coin_transactions BEGIN SELECT RAISE(ABORT, 'coin ledger is immutable'); END;
CREATE TRIGGER coin_tx_no_delete BEFORE DELETE ON coin_transactions BEGIN SELECT RAISE(ABORT, 'coin ledger is immutable'); END;
ALTER TABLE reservations ADD COLUMN membership_id TEXT;
