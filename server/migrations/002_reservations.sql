-- Reservations. Dates/times are the venue's local (America/New_York) service date and minutes since midnight
-- (values above 1440 mean after midnight, still part of that service date), so daylight saving never shifts a booking.
CREATE TABLE reservations (
  id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE,
  guest_id TEXT REFERENCES guests(id), guest_name TEXT NOT NULL, email TEXT, phone TEXT,
  party_size INTEGER NOT NULL CHECK (party_size BETWEEN 1 AND 50),
  pool TEXT NOT NULL CHECK (pool IN ('public','vip_corporate')),
  category TEXT NOT NULL DEFAULT 'public', source TEXT NOT NULL DEFAULT 'admin',
  service_date TEXT NOT NULL, start_min INTEGER NOT NULL, duration_min INTEGER NOT NULL,
  status TEXT NOT NULL, table_label TEXT, host TEXT,
  payment_status TEXT NOT NULL DEFAULT 'none', external_ref TEXT, coin_ref TEXT,
  special_requests TEXT, internal_notes TEXT, created_by TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_res_date ON reservations(service_date, status);
CREATE INDEX idx_res_guest ON reservations(guest_id);
CREATE TABLE reservation_status_history (
  id TEXT PRIMARY KEY, reservation_id TEXT NOT NULL REFERENCES reservations(id), at TEXT NOT NULL,
  user_id TEXT, from_status TEXT, to_status TEXT NOT NULL, note TEXT);
CREATE INDEX idx_rsh_res ON reservation_status_history(reservation_id);
-- Moves unused seats between pools for one service date (e.g. release VIP/corporate seats to the public).
CREATE TABLE inventory_overrides (
  id TEXT PRIMARY KEY, service_date TEXT NOT NULL, from_pool TEXT NOT NULL, to_pool TEXT NOT NULL,
  seats INTEGER NOT NULL CHECK (seats > 0), user_id TEXT, at TEXT NOT NULL);
CREATE INDEX idx_inv_date ON inventory_overrides(service_date);
