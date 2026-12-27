import { tx } from './db.js';
import { uuid, nowIso } from './security.js';
import { ACTIVE, DEFAULT_VENUE, ConflictError, nyToday, hhmm, venueTools, nextCode, confirmCode, offerNext } from './core.js';
export { ACTIVE, DEFAULT_VENUE, ConflictError, nyToday, hhmm };

export const POOLS = ['public', 'vip_corporate'];
export const STATUSES = ['requested', 'pending_approval', 'awaiting_payment', 'held', 'confirmed', 'reconfirmed', 'arrived', 'waiting', 'in_experience', 'seated', 'completed', 'cancelled', 'no_show', 'rescheduled'];
// Statuses that hold seats are in core.js. 'requested' is an enquiry and holds nothing; confirming it re-checks capacity.
export const TRANSITIONS = {
  requested: ['pending_approval', 'held', 'confirmed', 'cancelled'],
  pending_approval: ['held', 'confirmed', 'cancelled'],
  awaiting_payment: ['held', 'confirmed', 'cancelled'],
  held: ['confirmed', 'cancelled'],
  confirmed: ['reconfirmed', 'arrived', 'cancelled', 'no_show'],
  reconfirmed: ['arrived', 'cancelled', 'no_show'],
  arrived: ['waiting', 'in_experience', 'seated', 'cancelled'],
  waiting: ['in_experience', 'seated', 'cancelled'],
  in_experience: ['seated'],
  seated: ['completed'],
  completed: [], cancelled: [], no_show: [], rescheduled: [],
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function reservationRoutes({ db, requireUser, audit, HttpError, trim }) {
  const bad = (m) => new HttpError(400, m);
  const { getVenue, capacity, usageAt, peakFree, checkCapacity } = venueTools(db);
  function validateSlot(venue, { date, start, pool }) {
    if (!DATE_RE.test(date || '') || Number.isNaN(Date.parse(date))) throw bad('Choose a valid date.');
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (!venue.operating_days.includes(dow)) throw bad('The venue is not open on that day.');
    if (venue.closed_dates.includes(date)) throw bad('The venue is closed on that date.');
    if (!Number.isInteger(start) || start < venue.open_min || start > venue.last_start_min || start % venue.step_min !== 0) throw bad('Choose a valid start time.');
    if (pool === 'public' && venue.public_earliest_min != null && start < venue.public_earliest_min) throw bad(`Public bookings start at ${hhmm(venue.public_earliest_min)}.`);
  }
  const histIns = (rid, user, from, to, note) => db.prepare('INSERT INTO reservation_status_history VALUES (?,?,?,?,?,?,?)').run(uuid(), rid, nowIso(), user?.id ?? null, from, to, note ?? null);
  const withNext = (r) => ({ ...r, next: TRANSITIONS[r.status] || [], time: hhmm(r.start_min), ends: hhmm(r.start_min + r.duration_min) });

  return {
    'GET /api/admin/reservations': ({ req, url }) => {
      requireUser(req, 'reservations.view');
      const w = ['1=1'], a = [];
      const date = url.searchParams.get('date');
      if (date && DATE_RE.test(date)) { w.push('service_date=?'); a.push(date); }
      else if (url.searchParams.get('scope') !== 'all') { w.push('service_date>=?'); a.push(nyToday()); }
      const st = url.searchParams.get('status');
      if (st && STATUSES.includes(st)) { w.push('status=?'); a.push(st); }
      const q = trim(url.searchParams.get('q') || '', 80).replace(/[%_]/g, '');
      if (q) { w.push('(guest_name LIKE ? OR email LIKE ? OR reference LIKE ?)'); a.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      const rows = db.prepare(`SELECT * FROM reservations WHERE ${w.join(' AND ')} ORDER BY service_date, start_min, created_at LIMIT 300`).all(...a);
      return { rows: rows.map(withNext), today: nyToday() };
    },

    'POST /api/admin/reservations': ({ req, body }) => {
      const u = requireUser(req, 'reservations.create');
      const venue = getVenue();
      const pool = body.pool || 'public';
      if (!POOLS.includes(pool)) throw bad('Unknown seating pool.');
      const name = trim(body.guest_name, 120), size = Number(body.party_size), start = Number(body.start_min);
      if (name.length < 2) throw bad('Enter the guest name.');
      if (!Number.isInteger(size) || size < 1 || size > venue.max_party[pool]) throw bad(`Party size must be 1–${venue.max_party[pool]} for this pool.`);
      const email = trim(body.email, 254).toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw bad('Enter a valid email or leave it blank.');
      const status = body.status || 'confirmed';
      if (!['requested', 'pending_approval', 'held', 'confirmed'].includes(status)) throw bad('Invalid starting status.');
      validateSlot(venue, { date: body.service_date, start, pool });
      const res = tx(db, () => {
        if (ACTIVE.includes(status)) checkCapacity(venue, { date: body.service_date, pool, start, dur: venue.duration_min, size });
        const now = nowIso();
        let guestId = null;
        if (email) {
          const g = db.prepare('SELECT id FROM guests WHERE email=?').get(email);
          if (g) guestId = g.id;
          else { guestId = uuid(); db.prepare('INSERT INTO guests (id,email,full_name,phone,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(guestId, email, name, trim(body.phone, 30) || null, pool === 'public' ? 'public' : 'vip', now, now); }
        }
        const id = uuid(), reference = nextCode(db, 'reservation', 'reservations', 'reference');
        db.prepare(`INSERT INTO reservations (id,reference,guest_id,guest_name,email,phone,party_size,pool,category,source,service_date,start_min,duration_min,status,table_label,host,external_ref,special_requests,internal_notes,created_by,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, reference, guestId, name, email || null, trim(body.phone, 30) || null, size, pool, trim(body.category, 30) || (pool === 'public' ? 'public' : 'vip'), trim(body.source, 30) || 'admin', body.service_date, start, venue.duration_min, status, trim(body.table_label, 30) || null, trim(body.host, 60) || null, trim(body.external_ref, 60) || null, trim(body.special_requests, 500) || null, trim(body.internal_notes, 1000) || null, u.id, now, now);
        // VIP / coin links: a membership must be active; a coin must be activated before it is attached.
        let memberId = null, coinRef = null;
        if (body.membership_id) {
          const m = db.prepare('SELECT * FROM memberships WHERE id=?').get(body.membership_id);
          if (!m || m.status !== 'active') throw bad('That VIP membership is not active.');
          memberId = m.id; guestId = m.guest_id;
        }
        if (body.coin_serial) {
          const c = db.prepare('SELECT serial,status FROM coins WHERE serial=?').get(trim(body.coin_serial, 40).toUpperCase());
          if (!c || !['activated', 'partially_redeemed'].includes(c.status)) throw bad('That coin is not active.');
          coinRef = c.serial;
        }
        // An invitation can back exactly one booking, and only while it is valid. Expired/revoked/used ones never create a reservation.
        let invId = null;
        if (body.invitation_id) {
          const inv = db.prepare('SELECT * FROM invitations WHERE id=?').get(body.invitation_id);
          if (!inv) throw bad('That invitation was not found.');
          if (inv.status === 'revoked') throw bad('That invitation has been revoked.');
          if (inv.status === 'used') throw bad('That invitation has already been used.');
          if (inv.status === 'expired' || inv.expires_at <= nowIso()) throw bad('That invitation has expired.');
          if (size > inv.party_size_allowed) throw bad(`That invitation allows up to ${inv.party_size_allowed} guests.`);
          invId = inv.id; guestId = inv.guest_id;
          db.prepare("UPDATE invitations SET status='used', used_at=?, reservation_id=? WHERE id=?").run(now, id, inv.id);
          if (inv.waitlist_id) { db.prepare("UPDATE waitlist_entries SET status='reserved', updated_at=? WHERE id=?").run(now, inv.waitlist_id); db.prepare('INSERT INTO waitlist_decisions VALUES (?,?,?,?,?,?,?)').run(uuid(), inv.waitlist_id, now, u.id, 'invited', 'reserved', `Booked ${reference}`); }
          db.prepare("UPDATE registrations SET status='reserved', updated_at=? WHERE guest_id=? AND status NOT IN ('archived','unsubscribed','visited','repeat_guest')").run(now, inv.guest_id);
        }
        if (invId) db.prepare('UPDATE reservations SET invitation_id=?, guest_id=? WHERE id=?').run(invId, guestId, id);
        if (memberId || coinRef) db.prepare('UPDATE reservations SET membership_id=?, coin_ref=?, guest_id=COALESCE(?,guest_id), category=? WHERE id=?').run(memberId, coinRef, guestId, memberId ? 'vip' : (coinRef ? 'corporate' : 'public'), id);
        db.prepare('UPDATE reservations SET confirm_code=? WHERE id=?').run(confirmCode(), id);
        histIns(id, u, null, status, 'created');
        audit(u, 'create_reservation', 'reservation', id, 'ok', null, { reference, date: body.service_date, start, size, pool, status });
        return db.prepare('SELECT * FROM reservations WHERE id=?').get(id);
      });
      return { reservation: withNext(res) };
    },

    'PATCH /api/admin/reservations/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'reservations.edit');
      const venue = getVenue();
      const out = tx(db, () => {
        const r = db.prepare('SELECT * FROM reservations WHERE id=?').get(params.id);
        if (!r) throw new HttpError(404, 'Reservation not found');
        const next = { ...r };
        const sched = ['service_date', 'start_min', 'party_size', 'pool'].some((k) => body[k] !== undefined && String(body[k]) !== String(r[k]));
        if (body.service_date !== undefined) next.service_date = body.service_date;
        if (body.start_min !== undefined) next.start_min = Number(body.start_min);
        if (body.party_size !== undefined) next.party_size = Number(body.party_size);
        if (body.pool !== undefined) next.pool = body.pool;
        if (sched) {
          if (['completed', 'cancelled', 'no_show'].includes(r.status)) throw bad('This reservation is closed and its schedule cannot change.');
          if (!POOLS.includes(next.pool)) throw bad('Unknown seating pool.');
          if (!Number.isInteger(next.party_size) || next.party_size < 1 || next.party_size > venue.max_party[next.pool]) throw bad('Invalid party size for this pool.');
          validateSlot(venue, { date: next.service_date, start: next.start_min, pool: next.pool });
          if (ACTIVE.includes(r.status)) checkCapacity(venue, { date: next.service_date, pool: next.pool, start: next.start_min, dur: r.duration_min, size: next.party_size, excludeId: r.id });
        }
        for (const [k, max] of [['table_label', 30], ['host', 60], ['phone', 30], ['external_ref', 60], ['special_requests', 500], ['internal_notes', 1000]]) if (body[k] !== undefined) next[k] = trim(body[k], max) || null;
        db.prepare('UPDATE reservations SET service_date=?,start_min=?,party_size=?,pool=?,table_label=?,host=?,phone=?,external_ref=?,special_requests=?,internal_notes=?,updated_at=? WHERE id=?')
          .run(next.service_date, next.start_min, next.party_size, next.pool, next.table_label, next.host, next.phone, next.external_ref, next.special_requests, next.internal_notes, nowIso(), r.id);
        if (sched) histIns(r.id, u, r.status, r.status, `rescheduled/changed: ${r.service_date} ${hhmm(r.start_min)} x${r.party_size} → ${next.service_date} ${hhmm(next.start_min)} x${next.party_size}`);
        audit(u, 'edit_reservation', 'reservation', r.id, 'ok', { date: r.service_date, start: r.start_min, size: r.party_size, pool: r.pool }, { date: next.service_date, start: next.start_min, size: next.party_size, pool: next.pool });
        return db.prepare('SELECT * FROM reservations WHERE id=?').get(r.id);
      });
      return { reservation: withNext(out) };
    },

    'POST /api/admin/reservations/:id/status': ({ req, params, body }) => {
      const perm = ['arrived', 'waiting', 'in_experience', 'seated', 'completed', 'no_show'].includes(body.status) ? 'reservations.checkin' : 'reservations.edit';
      const u = requireUser(req, perm);
      const venue = getVenue();
      const out = tx(db, () => {
        const r = db.prepare('SELECT * FROM reservations WHERE id=?').get(params.id);
        if (!r) throw new HttpError(404, 'Reservation not found');
        if (!(TRANSITIONS[r.status] || []).includes(body.status)) throw bad(`Cannot move a ${r.status.replace(/_/g, ' ')} reservation to ${String(body.status).replace(/_/g, ' ')}.`);
        if (ACTIVE.includes(body.status) && !ACTIVE.includes(r.status)) checkCapacity(venue, { date: r.service_date, pool: r.pool, start: r.start_min, dur: r.duration_min, size: r.party_size, excludeId: r.id });
        db.prepare('UPDATE reservations SET status=?, updated_at=? WHERE id=?').run(body.status, nowIso(), r.id);
        histIns(r.id, u, r.status, body.status, trim(body.note, 200) || null);
        if (['cancelled', 'no_show'].includes(body.status)) offerNext(db, r.service_date);
        audit(u, `reservation_${body.status}`, 'reservation', r.id, 'ok', { status: r.status }, { status: body.status });
        return db.prepare('SELECT * FROM reservations WHERE id=?').get(r.id);
      });
      return { reservation: withNext(out) };
    },

    'GET /api/admin/reservations/:id/history': ({ req, params }) => {
      requireUser(req, 'reservations.view');
      return { history: db.prepare('SELECT h.at, h.from_status, h.to_status, h.note, u.name by_name FROM reservation_status_history h LEFT JOIN users u ON u.id=h.user_id WHERE h.reservation_id=? ORDER BY h.at, h.rowid').all(params.id) };
    },

    'GET /api/admin/venue': ({ req }) => { requireUser(req, 'reservations.view'); return { venue: getVenue(), pools: POOLS }; },
    'PUT /api/admin/venue': ({ req, body }) => {
      const u = requireUser(req, 'venue.configure');
      const iv = (v, lo, hi, label) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${label} must be a whole number from ${lo} to ${hi}.`); return n; };
      const v = {
        seats_total: iv(body.seats_total, 1, 500, 'Total seats'),
        alloc: { public: iv(body.alloc?.public, 0, 500, 'Public seats'), vip_corporate: iv(body.alloc?.vip_corporate, 0, 500, 'VIP/corporate seats') },
        duration_min: iv(body.duration_min, 30, 300, 'Seating duration'),
        step_min: [15, 30, 60].includes(Number(body.step_min)) ? Number(body.step_min) : (() => { throw bad('Slot interval must be 15, 30 or 60 minutes.'); })(),
        open_min: iv(body.open_min, 0, 1800, 'Opening time'), last_start_min: iv(body.last_start_min, 0, 1800, 'Last seating'),
        operating_days: [...new Set((body.operating_days || []).map(Number))].filter((d) => d >= 0 && d <= 6),
        closed_dates: [...new Set((body.closed_dates || []).filter((d) => DATE_RE.test(d)))].slice(0, 366),
        max_party: { public: iv(body.max_party?.public, 1, 50, 'Public max party'), vip_corporate: iv(body.max_party?.vip_corporate, 1, 50, 'VIP/corporate max party') },
        public_earliest_min: body.public_earliest_min == null || body.public_earliest_min === '' ? null : iv(body.public_earliest_min, 0, 1800, 'Public earliest time'),
      };
      if (v.alloc.public + v.alloc.vip_corporate > v.seats_total) throw bad('Pool allocations cannot exceed total seats.');
      if (v.last_start_min < v.open_min) throw bad('Last seating must be after opening.');
      const before = getVenue();
      db.prepare("INSERT INTO settings VALUES ('venue',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at").run(JSON.stringify(v), nowIso());
      audit(u, 'update_venue', 'venue', null, 'ok', before, v);
      return { venue: v };
    },

    'GET /api/admin/availability': ({ req, url }) => {
      requireUser(req, 'reservations.view');
      const venue = getVenue();
      const date = DATE_RE.test(url.searchParams.get('date') || '') ? url.searchParams.get('date') : nyToday();
      const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
      const closed = !venue.operating_days.includes(dow) ? 'Not an operating day' : venue.closed_dates.includes(date) ? 'Closed date' : null;
      const slots = [];
      for (let t = venue.open_min; t <= venue.last_start_min; t += venue.step_min) {
        const row = { time: hhmm(t), start_min: t };
        for (const p of POOLS) { const cap = capacity(venue, date, p), used = usageAt(date, p, t); row[p] = { cap, used, free: cap - used }; }
        slots.push(row);
      }
      const overrides = db.prepare('SELECT id, from_pool, to_pool, seats, at FROM inventory_overrides WHERE service_date=? ORDER BY at').all(date);
      const releasable = Object.fromEntries(POOLS.map((p) => [p, Math.max(peakFree(venue, date, p), 0)]));
      return { date, closed, venue, slots, overrides, releasable };
    },
    'POST /api/admin/availability/release': ({ req, body }) => {
      const u = requireUser(req, 'venue.configure');
      const venue = getVenue();
      const { service_date: date, from_pool: from, to_pool: to } = body, seats = Number(body.seats);
      if (!DATE_RE.test(date || '') || !POOLS.includes(from) || !POOLS.includes(to) || from === to) throw bad('Choose a date and two different pools.');
      if (!Number.isInteger(seats) || seats < 1) throw bad('Enter a number of seats.');
      const id = tx(db, () => {
        const free = peakFree(venue, date, from);
        if (seats > free) throw new ConflictError(`Only ${Math.max(free, 0)} ${from === 'public' ? 'public' : 'VIP/corporate'} seats are unused across the whole evening.`, { free });
        const oid = uuid();
        db.prepare('INSERT INTO inventory_overrides VALUES (?,?,?,?,?,?,?)').run(oid, date, from, to, seats, u.id, nowIso());
        audit(u, 'release_inventory', 'venue', oid, 'ok', null, { date, from, to, seats });
        return oid;
      });
      return { ok: true, id };
    },
    'POST /api/admin/availability/release/:id/undo': ({ req, params }) => {
      const u = requireUser(req, 'venue.configure');
      const venue = getVenue();
      tx(db, () => {
        const o = db.prepare('SELECT * FROM inventory_overrides WHERE id=?').get(params.id);
        if (!o) throw new HttpError(404, 'Release not found');
        const free = peakFree(venue, o.service_date, o.to_pool);
        if (o.seats > free) throw new ConflictError(`Cannot undo: ${o.to_pool === 'public' ? 'public' : 'VIP/corporate'} guests are already booked into those seats.`, { free });
        db.prepare('DELETE FROM inventory_overrides WHERE id=?').run(o.id);
        audit(u, 'undo_release_inventory', 'venue', o.id, 'ok', o, null);
      });
      return { ok: true };
    },
  };
}
