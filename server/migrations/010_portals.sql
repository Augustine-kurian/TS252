-- Role dashboards: customer/staff portals, service (tables, menu, orders, journey), sales, finance approvals, notifications. Additive only.
ALTER TABLE users ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN totp_secret TEXT;
ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE member_accounts ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE member_accounts ADD COLUMN totp_secret TEXT;
ALTER TABLE member_accounts ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE guests ADD COLUMN preferences TEXT;
ALTER TABLE reservations ADD COLUMN batch_id TEXT;
ALTER TABLE reservations ADD COLUMN table_id TEXT;
ALTER TABLE reservations ADD COLUMN companions TEXT;
ALTER TABLE reservations ADD COLUMN arrived_at TEXT;
ALTER TABLE reservations ADD COLUMN escorted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN garment INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seating_tables ADD COLUMN waiter_id TEXT;
ALTER TABLE seating_tables ADD COLUMN state TEXT;

CREATE TABLE corporate_admins (member_id TEXT PRIMARY KEY REFERENCES member_accounts(id), corporate_id TEXT NOT NULL REFERENCES corporate_accounts(id), created_at TEXT NOT NULL);
ALTER TABLE corporate_accounts ADD COLUMN sales_user_id TEXT;
CREATE TABLE password_resets (token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, subject_id TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL);
-- Personal notifications. recipient is a users.id, a member_accounts.id, or 'role:<id>'.
CREATE TABLE inbox (id TEXT PRIMARY KEY, recipient TEXT NOT NULL, title TEXT NOT NULL, body TEXT, at TEXT NOT NULL, read_at TEXT);
CREATE INDEX idx_inbox ON inbox(recipient, at);
CREATE TABLE requests (id TEXT PRIMARY KEY, kind TEXT NOT NULL, member_id TEXT, guest_id TEXT, corporate_id TEXT, subject TEXT NOT NULL, body TEXT, status TEXT NOT NULL DEFAULT 'open', response TEXT, handled_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE events (id TEXT PRIMARY KEY, title TEXT NOT NULL, event_date TEXT NOT NULL, details TEXT, audience TEXT NOT NULL DEFAULT 'vip', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
-- Money taken or returned. mode 'sandbox' moves no money; 'recorded' is a payment staff took outside this system.
CREATE TABLE payments (id TEXT PRIMARY KEY, receipt_no TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, status TEXT NOT NULL, mode TEXT NOT NULL, method TEXT, guest_id TEXT, corporate_id TEXT, reservation_id TEXT, order_id TEXT, idempotency_key TEXT UNIQUE, user_id TEXT, at TEXT NOT NULL);
CREATE INDEX idx_pay_at ON payments(at);
-- Maker-checker: the person who asks can never be the person who approves.
CREATE TABLE approvals (id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject_id TEXT, amount_cents INTEGER, reason TEXT, payload TEXT, status TEXT NOT NULL DEFAULT 'pending', requested_by TEXT NOT NULL, decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL);

CREATE TABLE menu_categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, station TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE menu_items (id TEXT PRIMARY KEY, category_id TEXT NOT NULL REFERENCES menu_categories(id), name TEXT NOT NULL, description TEXT, price_cents INTEGER NOT NULL CHECK (price_cents >= 0), image TEXT, modifiers TEXT NOT NULL DEFAULT '[]', dietary TEXT, sold_out INTEGER NOT NULL DEFAULT 0, published INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE orders (id TEXT PRIMARY KEY, order_no TEXT NOT NULL UNIQUE, table_id TEXT NOT NULL REFERENCES seating_tables(id), reservation_id TEXT, waiter_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', discount_cents INTEGER NOT NULL DEFAULT 0, tip_cents INTEGER NOT NULL DEFAULT 0, credit_cents INTEGER NOT NULL DEFAULT 0, paid_cents INTEGER NOT NULL DEFAULT 0, bill_requested_at TEXT, closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_orders_status ON orders(status);
CREATE TABLE order_items (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), item_id TEXT NOT NULL, name TEXT NOT NULL, price_cents INTEGER NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0), modifiers TEXT, note TEXT, station TEXT, status TEXT NOT NULL DEFAULT 'draft', sent_at TEXT, ready_at TEXT, served_at TEXT);
CREATE INDEX idx_oi_order ON order_items(order_id);
CREATE TABLE service_requests (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, done_at TEXT);
CREATE TABLE journey_batches (id TEXT PRIMARY KEY, batch_no TEXT NOT NULL UNIQUE, service_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting', chapter INTEGER NOT NULL DEFAULT 0, elapsed_ms INTEGER NOT NULL DEFAULT 0, running_since TEXT, host_id TEXT, escorted INTEGER NOT NULL DEFAULT 0, completed_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE feedback (id TEXT PRIMARY KEY, guest_id TEXT, reservation_id TEXT, rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5), comment TEXT, at TEXT NOT NULL);

CREATE TABLE sales_leads (id TEXT PRIMARY KEY, lead_no TEXT NOT NULL UNIQUE, company TEXT NOT NULL, contact TEXT, designation TEXT, email TEXT, phone TEXT, location TEXT, source TEXT, value_cents INTEGER NOT NULL DEFAULT 0, package_id TEXT, owner_id TEXT NOT NULL, next_follow_up TEXT, last_conversation TEXT, notes TEXT, stage TEXT NOT NULL DEFAULT 'new', corporate_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE sales_activities (id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES sales_leads(id), kind TEXT NOT NULL, body TEXT, due_at TEXT, done INTEGER NOT NULL DEFAULT 0, user_id TEXT, at TEXT NOT NULL);
CREATE TABLE proposals (id TEXT PRIMARY KEY, quote_no TEXT NOT NULL UNIQUE, lead_id TEXT NOT NULL REFERENCES sales_leads(id), package_id TEXT NOT NULL, package_name TEXT NOT NULL, coins_qty INTEGER NOT NULL, price_cents INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft', valid_until TEXT, user_id TEXT, at TEXT NOT NULL);
CREATE TABLE sales_targets (user_id TEXT NOT NULL, month TEXT NOT NULL, target_cents INTEGER NOT NULL, commission_bps INTEGER, incentive_cents INTEGER, PRIMARY KEY (user_id, month));
CREATE TABLE commissions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, order_id TEXT UNIQUE, amount_cents INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', approved_by TEXT, paid_at TEXT, at TEXT NOT NULL);
ALTER TABLE corporate_orders ADD COLUMN sales_user_id TEXT;
