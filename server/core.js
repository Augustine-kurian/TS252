// Shared by the admin reservation routes and the customer booking engine, so both use one overbooking guard.
import crypto from 'node:crypto';
import { uuid, nowIso } from './security.js';

export const ACTIVE = ['pending_approval', 'awaiting_payment', 'held', 'confirmed', 'reconfirmed', 'arrived', 'waiting', 'in_experience', 'seated'];
// Placeholders — every value here is editable in Availability and none is a confirmed business decision.
export const DEFAULT_VENUE = {
  seats_total: 40, alloc: { public: 20, vip_corporate: 20 }, duration_min: 90, step_min: 30,
  open_min: 17 * 60, last_start_min: 22 * 60, operating_days: [0, 1, 2, 3, 4, 5, 6], closed_dates: [],
  max_party: { public: 8, vip_corporate: 8 }, public_earliest_min: null,
};
export const CATEGORIES = ['general_public', 'individual', 'corporate', 'institutional'];
export const DEFAULT_NUMBERING = {
  customer: { prefix: 'GP-', width: 6 }, member_customer: { prefix: 'TOD-M-', width: 6 }, organization: { prefix: 'CORP-', width: 3 }, institution: { prefix: 'INST-', width: 3 },
  individual_card: { prefix: 'MEM-', width: 6 }, org_card: { separator: '-', width: 3 }, reservation: { prefix: 'TOD-RES-', width: 6 }, waitlist: { prefix: 'TOD-WL-', width: 6 },
};
// Neutral values: nothing here restricts or favours anyone until management sets it.
export const DEFAULT_RULES = {
  advance_days: { general_public: 60, individual: 60, corporate: 60, institutional: 60 },
  priority: { general_public: 0, individual: 0, corporate: 0, institutional: 0 },
  min_notice_hours: 0, cancel_cutoff_hours: 0, max_active_per_customer: null, offers_per_opening: 1,
};
const ACTIVE_SQL = ACTIVE.map((s) => `'${s}'`).join(',');
export class ConflictError extends Error { constructor(msg, info) { super(msg); this.status = 409; this.info = info; } }
export const nyToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
export const nyNowMin = () => { const [h, m] = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour12: false }).split(':').map(Number); return h * 60 + m; };
export const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// Hours from now until a venue-local date + minutes.
export const hoursUntil = (date, min) => (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${nyToday()}T00:00:00Z`)) / 3600_000 + (min - nyNowMin()) / 60;

export const setting = (db, key, fallback) => { const r = db.prepare('SELECT value_json FROM settings WHERE key=?').get(key); return r ? JSON.parse(r.value_json) : fallback; };
export const putSetting = (db, key, v) => db.prepare('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at').run(key, JSON.stringify(v), nowIso());
export const numbering = (db) => { const v = setting(db, 'numbering', {}); return Object.fromEntries(Object.entries(DEFAULT_NUMBERING).map(([k, d]) => [k, { ...d, ...v[k] }])); };
export const rules = (db) => { const v = setting(db, 'booking_rules', {}); return { ...DEFAULT_RULES, ...v, advance_days: { ...DEFAULT_RULES.advance_days, ...v.advance_days }, priority: { ...DEFAULT_RULES.priority, ...v.priority } }; };

// Atomic sequence. Internal ids stay UUIDs; these are display codes only. `taken` skips numbers already in use.
export function nextNumber(db, name, format, taken) {
  for (let i = 0; i < 100000; i++) {
    db.prepare('INSERT INTO counters VALUES (?,1) ON CONFLICT(name) DO UPDATE SET value=value+1').run(name);
    const code = format(db.prepare('SELECT value FROM counters WHERE name=?').get(name).value);
    if (!taken || !taken(code)) return code;
  }
  throw new Error('Could not allocate a number');
}
const pad = (n, w) => String(n).padStart(w, '0');
export const nextCode = (db, kind, table, column) => { const f = numbering(db)[kind]; return nextNumber(db, kind, (n) => `${f.prefix}${pad(n, f.width)}`, (c) => db.prepare(`SELECT 1 FROM ${table} WHERE ${column}=?`).get(c)); };
export function ensureCustomerCode(db, guestId, kind = 'customer') {
  const g = db.prepare('SELECT customer_code FROM guests WHERE id=?').get(guestId);
  if (g.customer_code) return g.customer_code;
  const code = nextCode(db, kind, 'guests', 'customer_code');
  db.prepare('UPDATE guests SET customer_code=? WHERE id=?').run(code, guestId);
  return code;
}
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const confirmCode = () => Array.from({ length: 8 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('');

export function venueTools(db) {
  const getVenue = () => { const v = setting(db, 'venue', {}); return { ...DEFAULT_VENUE, ...v, alloc: { ...DEFAULT_VENUE.alloc, ...v.alloc }, max_party: { ...DEFAULT_VENUE.max_party, ...v.max_party } }; };
  const capacity = (venue, date, pool) => {
    const into = db.prepare('SELECT COALESCE(SUM(seats),0) n FROM inventory_overrides WHERE service_date=? AND to_pool=?').get(date, pool).n;
    const out = db.prepare('SELECT COALESCE(SUM(seats),0) n FROM inventory_overrides WHERE service_date=? AND from_pool=?').get(date, pool).n;
    return venue.alloc[pool] + into - out;
  };
  const usageAt = (date, pool, t, excludeId) => db.prepare(`SELECT COALESCE(SUM(party_size),0) n FROM reservations WHERE service_date=? AND pool=? AND status IN (${ACTIVE_SQL}) AND id!=? AND start_min<=? AND start_min+duration_min>?`).get(date, pool, excludeId || '', t, t).n;
  const peakFree = (venue, date, pool, excludeId) => {
    let min = Infinity;
    const cap = capacity(venue, date, pool);
    for (let t = venue.open_min; t < venue.last_start_min + venue.duration_min; t += 15) min = Math.min(min, cap - usageAt(date, pool, t, excludeId));
    return min;
  };
  // The overbooking guard. Always called inside a write transaction.
  function checkCapacity(venue, { date, pool, start, dur, size, excludeId }) {
    const cap = capacity(venue, date, pool);
    for (let t = start; t < start + dur; t += 15) {
      const free = cap - usageAt(date, pool, t, excludeId);
      if (size > free) throw new ConflictError(`Not enough ${pool === 'public' ? 'public' : 'VIP/corporate'} seats at ${hhmm(t)} (${Math.max(free, 0)} free, ${size} needed).`, { free: Math.max(free, 0), at: hhmm(t) });
    }
  }
  return { getVenue, capacity, usageAt, peakFree, checkCapacity };
}

// Free seats / tables left in one segment slot, also capped by the venue pool and (for members) the organization's allocation.
export function slotFree(db, seg, date, start, { pool, org, excludeId } = {}) {
  const v = venueTools(db), venue = v.getVenue();
  let seats = Infinity, tables = Infinity;
  for (let t = start; t < start + seg.duration_min; t += 15) {
    const where = `service_date=? AND status IN (${ACTIVE_SQL}) AND id!=? AND start_min<=? AND start_min+duration_min>?`;
    const args = [date, excludeId || '', t, t];
    const u = db.prepare(`SELECT COALESCE(SUM(party_size),0) s, COUNT(*) n FROM reservations WHERE segment_id=? AND ${where}`).get(seg.id, ...args);
    seats = Math.min(seats, seg.seats - u.s, v.capacity(venue, date, pool) - v.usageAt(date, pool, t, excludeId));
    if (seg.tables != null) tables = Math.min(tables, seg.tables - u.n);
    if (org?.max_seats_per_slot != null) seats = Math.min(seats, org.max_seats_per_slot - db.prepare(`SELECT COALESCE(SUM(party_size),0) s FROM reservations WHERE org_id=? AND ${where}`).get(org.id, ...args).s);
  }
  return { seats: Math.max(0, seats), tables: tables === Infinity ? null : Math.max(0, tables) };
}

// Called after seats free up (cancellation / no-show). Marks the next eligible waiting customers as notified, in priority order.
// No email provider is connected: the customer sees the offer on their account page and staff see a notification.
export function offerNext(db, date) {
  const limit = rules(db).offers_per_opening;
  const rows = db.prepare("SELECT w.*, g.full_name FROM booking_waitlist w JOIN guests g ON g.id=w.guest_id WHERE w.service_date=? AND w.status='waiting' ORDER BY w.priority DESC, w.created_at, w.rowid").all(date);
  const offered = {}; const out = [];
  for (const w of rows) {
    const key = `${w.segment_id}:${w.start_min}`;
    const already = db.prepare("SELECT COUNT(*) n FROM booking_waitlist WHERE segment_id=? AND service_date=? AND start_min=? AND status='notified'").get(w.segment_id, date, w.start_min).n;
    if (already + (offered[key] || 0) >= limit || hoursUntil(date, w.start_min) <= 0) continue;
    const seg = db.prepare('SELECT * FROM booking_segments WHERE id=? AND active=1').get(w.segment_id);
    if (!seg) continue;
    const org = w.org_id ? db.prepare('SELECT * FROM corporate_accounts WHERE id=?').get(w.org_id) : null;
    const free = slotFree(db, seg, date, w.start_min, { pool: w.category === 'general_public' ? 'public' : 'vip_corporate', org });
    if (w.party_size > free.seats || free.tables === 0) continue;
    db.prepare("UPDATE booking_waitlist SET status='notified', notified_at=?, updated_at=? WHERE id=?").run(nowIso(), nowIso(), w.id);
    db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), 'waitlist_offer', 'Table available for waiting list', `${w.full_name}: ${date} ${hhmm(w.start_min)} for ${w.party_size}. Contact them; no email is sent automatically.`, nowIso());
    offered[key] = (offered[key] || 0) + 1; out.push(w.id);
  }
  return out;
}
