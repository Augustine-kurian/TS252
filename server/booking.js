// Customer booking engine and the central reservation board. Everything bookable comes from admin-configured segments and rules.
import { tx } from './db.js';
import { uuid, nowIso, makeLimiter, sha256 } from './security.js';
import { ACTIVE, CATEGORIES, ConflictError, DEFAULT_NUMBERING, nyToday, hhmm, hoursUntil, venueTools, slotFree, offerNext, rules, numbering, setting, putSetting, nextCode, confirmCode, ensureCustomerCode } from './core.js';
import { currentMember } from './members.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dateOk = (d) => DATE_RE.test(d || '') && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
const dow = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const FLAG_FOR = { general_public: 'public_booking', individual: 'vip_booking', corporate: 'corporate_booking', institutional: 'corporate_booking' };
const poolFor = (cat) => (cat === 'general_public' ? 'public' : 'vip_corporate');
const within = (from, until, d) => (!from || d >= from) && (!until || d <= until);

// A guest's category is derived from what the server has approved, never chosen by the customer.
export function entitlement(db, guestId, verified) {
  const today = nyToday();
  const card = db.prepare("SELECT * FROM membership_cards WHERE guest_id=? AND status='activated'").get(guestId);
  if (card && within(card.valid_from, card.valid_until, today)) {
    const org = card.org_id ? db.prepare('SELECT * FROM corporate_accounts WHERE id=?').get(card.org_id) : null;
    if (!org || (org.status === 'active' && within(org.valid_from, org.valid_until, today))) {
      return { category: org ? (org.org_type === 'institutional' ? 'institutional' : 'corporate') : 'individual', card, org };
    }
  }
  // An older membership record is matched by email only, so it counts once staff have verified the account.
  if (verified && db.prepare("SELECT 1 FROM memberships WHERE guest_id=? AND status='active'").get(guestId)) return { category: 'individual', card: null, org: null };
  const coin = verified && db.prepare("SELECT corporate_id FROM coins WHERE guest_id=? AND corporate_id IS NOT NULL AND status IN ('activated','partially_redeemed')").get(guestId);
  if (coin) {
    const org = db.prepare('SELECT * FROM corporate_accounts WHERE id=?').get(coin.corporate_id);
    if (org?.status === 'active') return { category: org.org_type === 'institutional' ? 'institutional' : 'corporate', card: null, org };
  }
  return { category: 'general_public', card: null, org: null };
}

export function bookingRoutes({ db, requireUser, audit, HttpError, trim, getPublished }) {
  const bad = (m) => new HttpError(400, m);
  const limit = makeLimiter(30, 10 * 60_000);
  const venue = () => venueTools(db).getVenue();
  const parseSeg = (s) => ({ ...s, categories: JSON.parse(s.categories), days: JSON.parse(s.days) });
  const segment = (id) => { const s = db.prepare('SELECT * FROM booking_segments WHERE id=?').get(id); return s ? parseSeg(s) : null; };

  function me(req) {
    const m = currentMember(db, req);
    if (!m) throw new HttpError(401, 'Please log in to continue.');
    const g = db.prepare('SELECT * FROM guests WHERE id=?').get(m.guest_id);
    return { account: m, guest: g, ...entitlement(db, g.id, Boolean(m.verified)) };
  }
  const closedReason = (cat, guestId) => {
    const s = getPublished();
    if (s.flags.maintenance || ['closed', 'teaser'].includes(s.mode)) return s.closed_message || 'Reservations are not open right now.';
    if (s.mode === 'invitation_only' && cat === 'general_public' && guestId && !db.prepare("SELECT 1 FROM invitations WHERE guest_id=? AND status IN ('accepted','used')").get(guestId)) return 'Reservations are by invitation at the moment.';
    if (!s.flags[FLAG_FOR[cat]]) return 'Online reservations are not open for your category yet.';
    return null;
  };
  const allowedSegments = (c) => {
    const orgSegs = c.org ? JSON.parse(c.org.segment_ids || '[]') : [];
    return db.prepare('SELECT * FROM booking_segments WHERE active=1 ORDER BY start_min, name').all().map(parseSeg)
      .filter((s) => s.categories.includes(c.category) && (!orgSegs.length || orgSegs.includes(s.id)));
  };
  // Every rule about whether this customer may ask for this slot. Capacity is checked separately, inside the write transaction.
  function checkRequest(c, body) {
    const reason = closedReason(c.category, c.guest.id); if (reason) throw new HttpError(403, reason);
    const seg = allowedSegments(c).find((s) => s.id === body.segment_id);
    if (!seg) throw new HttpError(403, 'That booking segment is not available to you.');
    const date = body.date, start = Number(body.start_min), size = Number(body.party_size), r = rules(db), v = venue();
    if (!dateOk(date)) throw bad('Choose a valid date.');
    if (!Number.isInteger(start) || start < seg.start_min || start > seg.last_start_min || (start - seg.start_min) % seg.step_min !== 0) throw bad('Choose one of the listed times.');
    if (!seg.days.includes(dow(date)) || !within(seg.from_date, seg.to_date, date) || !v.operating_days.includes(dow(date)) || v.closed_dates.includes(date)) throw bad('No bookings are offered on that date.');
    const ahead = r.advance_days[c.category];
    if (ahead != null && date > addDays(nyToday(), ahead)) throw bad(`You can book up to ${ahead} days ahead.`);
    if (hoursUntil(date, start) <= 0) throw bad('That time has passed.');
    if (hoursUntil(date, start) < r.min_notice_hours) throw bad(`Bookings need at least ${r.min_notice_hours} hours' notice.`);
    if (!Number.isInteger(size) || size < 1 || size > seg.max_guests) throw bad(`Guests must be 1–${seg.max_guests}.`);
    if (c.category === 'individual' && !c.card) { const m = db.prepare("SELECT guest_allowance a FROM memberships WHERE guest_id=? AND status='active'").get(c.guest.id); if (m && size > 1 + m.a) throw bad(`Your membership allows ${m.a} accompanying guest(s).`); }
    return { seg, date, start, size };
  }
  function checkOwnLimits(c, { date, start, seg }) {
    const marks = ACTIVE.map(() => '?').join(',');
    if (db.prepare(`SELECT 1 FROM reservations WHERE guest_id=? AND service_date=? AND status IN (${marks}) AND start_min<? AND start_min+duration_min>?`).get(c.guest.id, date, ...ACTIVE, start + seg.duration_min, start)) throw new ConflictError('You already have a reservation at that time.');
    const max = rules(db).max_active_per_customer;
    if (max != null && db.prepare(`SELECT COUNT(*) n FROM reservations WHERE guest_id=? AND service_date>=? AND status IN (${marks})`).get(c.guest.id, nyToday(), ...ACTIVE).n >= max) throw new ConflictError(`You can hold up to ${max} upcoming reservations.`);
  }
  const fits = (free, size) => size <= free.seats && free.tables !== 0;
  const priorityOf = (c) => (rules(db).priority[c.category] || 0) + (c.org?.booking_priority || 0) + (c.card?.priority || 0);
  const orgView = (o) => (o ? { name: o.name, code: o.org_code, logo: o.logo } : null);

  function createReservation(c, { seg, date, start, size }, requests, companions) {
    const fee = setting(db, 'reservation_fee', null);
    const status = fee?.enabled && c.category === 'general_public' ? 'awaiting_payment' : 'confirmed';
    const free = slotFree(db, seg, date, start, { pool: poolFor(c.category), org: c.org });
    if (!fits(free, size)) throw new ConflictError('That time is full.', { full: true, waitlist: Boolean(seg.waitlist_enabled) });
    const id = uuid(), now = nowIso(), reference = nextCode(db, 'reservation', 'reservations', 'reference'), code = confirmCode();
    db.prepare(`INSERT INTO reservations (id,reference,guest_id,guest_name,email,phone,party_size,pool,category,source,service_date,start_min,duration_min,status,special_requests,created_at,updated_at,segment_id,account_id,customer_category,org_id,card_id,priority,confirm_code)
      VALUES (?,?,?,?,?,?,?,?,?,'online',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, reference, c.guest.id, c.guest.full_name, c.guest.email, c.guest.phone, size, poolFor(c.category), c.category, date, start, seg.duration_min, status, trim(requests, 500) || null, now, now, seg.id, c.account.id, c.category, c.org?.id ?? null, c.card?.id ?? null, priorityOf(c), code);
    db.prepare('INSERT INTO reservation_status_history VALUES (?,?,?,?,?,?,?)').run(uuid(), id, now, null, null, status, 'booked online');
    if (companions) db.prepare('UPDATE reservations SET companions=? WHERE id=?').run(trim(companions, 500), id);
    db.prepare("UPDATE booking_waitlist SET status='converted', updated_at=? WHERE guest_id=? AND segment_id=? AND service_date=? AND start_min=? AND status IN ('waiting','notified')").run(now, c.guest.id, seg.id, date, start);
    db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), 'booking', 'New reservation', `${c.guest.full_name}: ${date} ${hhmm(start)} for ${size}.`, now);
    audit({ id: c.account.id, email: c.account.email }, 'customer_booking', 'reservation', id, 'ok', null, { reference, date, start, size });
    return { reference, confirm_code: code, status, fee_cents: status === 'awaiting_payment' ? fee.cents : 0 };
  }

  // ---------- segment input ----------
  function segmentInput(body, prev = {}) {
    const v = { ...prev, ...body };
    const int = (x, lo, hi, label) => { const n = Number(x); if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${label} must be a whole number from ${lo} to ${hi}.`); return n; };
    const name = trim(v.name, 80); if (name.length < 2) throw bad('Name the segment.');
    const categories = [...new Set(v.categories || [])].filter((x) => CATEGORIES.includes(x)); if (!categories.length) throw bad('Choose at least one customer category.');
    const days = [...new Set((v.days || []).map(Number))].filter((d) => d >= 0 && d <= 6); if (!days.length) throw bad('Choose at least one day.');
    const out = {
      name, categories: JSON.stringify(categories), days: JSON.stringify(days),
      start_min: int(v.start_min, 0, 1800, 'First time'), last_start_min: int(v.last_start_min, 0, 1800, 'Last time'),
      step_min: int(v.step_min, 15, 240, 'Slot interval'), duration_min: int(v.duration_min, 15, 480, 'Duration'),
      seats: int(v.seats, 1, 1000, 'Seats'), tables: v.tables === '' || v.tables == null ? null : int(v.tables, 1, 500, 'Tables'),
      max_guests: int(v.max_guests, 1, 50, 'Maximum guests'), waitlist_enabled: v.waitlist_enabled === false || v.waitlist_enabled === 0 ? 0 : 1,
      from_date: v.from_date || null, to_date: v.to_date || null, active: v.active === false || v.active === 0 ? 0 : 1,
    };
    if (out.last_start_min < out.start_min) throw bad('Last time must not be before the first time.');
    for (const d of [out.from_date, out.to_date]) if (d && !dateOk(d)) throw bad('Use valid dates.');
    return out;
  }
  const COLS = ['name', 'categories', 'days', 'start_min', 'last_start_min', 'step_min', 'duration_min', 'seats', 'tables', 'max_guests', 'waitlist_enabled', 'from_date', 'to_date', 'active'];

  const waitRows = (date) => {
    const rows = db.prepare(`SELECT w.*, g.full_name, g.customer_code, o.name org_name, o.logo org_logo, s.name segment_name FROM booking_waitlist w JOIN guests g ON g.id=w.guest_id LEFT JOIN corporate_accounts o ON o.id=w.org_id JOIN booking_segments s ON s.id=w.segment_id
      WHERE w.status IN ('waiting','notified') ${date ? 'AND w.service_date=?' : 'AND w.service_date>=?'} ORDER BY w.service_date, w.start_min, w.priority DESC, w.created_at, w.rowid`).all(date || nyToday());
    const pos = {};
    return rows.map((r) => { const k = `${r.segment_id}:${r.service_date}:${r.start_min}`; pos[k] = (pos[k] || 0) + 1; return { ...r, position: pos[k], time: hhmm(r.start_min) }; });
  };

  return {
    // ================= customer =================
    'GET /api/public/booking/options': ({ req }) => {
      const c = me(req);
      const code = tx(db, () => ensureCustomerCode(db, c.guest.id));
      const r = rules(db);
      const pending = db.prepare("SELECT a.status, o.name org_name FROM membership_activations a JOIN membership_cards m ON m.id=a.card_id LEFT JOIN corporate_accounts o ON o.id=m.org_id WHERE a.guest_id=? AND a.status='pending'").get(c.guest.id) || null;
      const mine = db.prepare('SELECT reference, confirm_code, service_date, start_min, party_size, status FROM reservations WHERE account_id=? ORDER BY service_date DESC, start_min DESC LIMIT 30').all(c.account.id);
      const waiting = db.prepare("SELECT id, reference, service_date, start_min, party_size, status, segment_id FROM booking_waitlist WHERE guest_id=? AND status IN ('waiting','notified') AND service_date>=? ORDER BY service_date, start_min").all(c.guest.id, nyToday());
      return {
        customer: { name: c.guest.full_name, code, category: c.category, organization: orgView(c.org), card: c.card?.code || null },
        pending, closed: closedReason(c.category, c.guest.id), today: nyToday(), max_date: r.advance_days[c.category] == null ? null : addDays(nyToday(), r.advance_days[c.category]),
        segments: allowedSegments(c).map((s) => ({ id: s.id, name: s.name, max_guests: s.max_guests, days: s.days })),
        cancel_cutoff_hours: r.cancel_cutoff_hours, reservations: mine.map((x) => ({ ...x, time: hhmm(x.start_min), can_cancel: ['confirmed', 'reconfirmed'].includes(x.status) && hoursUntil(x.service_date, x.start_min) > r.cancel_cutoff_hours })),
        waitlist: waiting.map((w) => ({ ...w, time: hhmm(w.start_min) })),
      };
    },
    'GET /api/public/booking/slots': ({ req, url }) => {
      const c = me(req);
      const q = Object.fromEntries(url.searchParams);
      const seg = allowedSegments(c).find((s) => s.id === q.segment_id);
      if (!seg) throw new HttpError(403, 'That booking segment is not available to you.');
      const slots = [];
      for (let t = seg.start_min; t <= seg.last_start_min; t += seg.step_min) {
        try { const x = checkRequest(c, { segment_id: seg.id, date: q.date, start_min: t, party_size: q.party_size }); slots.push({ start_min: t, time: hhmm(t), available: fits(slotFree(db, seg, q.date, t, { pool: poolFor(c.category), org: c.org }), x.size), waitlist: Boolean(seg.waitlist_enabled) }); }
        catch (e) { if (e.status === 403 || !/passed|notice/.test(e.message)) throw e; }
      }
      return { slots };
    },
    'POST /api/public/booking': ({ req, body }) => {
      const c = me(req);
      if (!limit(c.account.id)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.');
      return tx(db, () => { const x = checkRequest(c, body); ensureCustomerCode(db, c.guest.id); checkOwnLimits(c, x); return createReservation(c, x, body.special_requests, body.companions); });
    },
    'POST /api/public/booking/waitlist': ({ req, body }) => {
      const c = me(req);
      if (!limit(c.account.id)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.');
      return tx(db, () => {
        const x = checkRequest(c, body);
        if (!x.seg.waitlist_enabled) throw bad('There is no waiting list for that time.');
        if (fits(slotFree(db, x.seg, x.date, x.start, { pool: poolFor(c.category), org: c.org }), x.size)) throw new ConflictError('That time is available. You can book it now.', { full: false });
        checkOwnLimits(c, x);
        if (db.prepare("SELECT 1 FROM booking_waitlist WHERE guest_id=? AND segment_id=? AND service_date=? AND start_min=? AND status IN ('waiting','notified')").get(c.guest.id, x.seg.id, x.date, x.start)) throw new ConflictError('You are already on the waiting list for that time.');
        ensureCustomerCode(db, c.guest.id);
        const id = uuid(), now = nowIso(), reference = nextCode(db, 'waitlist', 'booking_waitlist', 'reference');
        db.prepare("INSERT INTO booking_waitlist (id,reference,guest_id,account_id,segment_id,service_date,start_min,party_size,category,org_id,priority,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id, reference, c.guest.id, c.account.id, x.seg.id, x.date, x.start, x.size, c.category, c.org?.id ?? null, priorityOf(c), now, now);
        audit({ id: c.account.id, email: c.account.email }, 'customer_waitlist', 'booking_waitlist', id, 'ok', null, { reference });
        return { reference };
      });
    },
    'POST /api/public/booking/waitlist/:id/leave': ({ req, params }) => {
      const c = me(req);
      const r = db.prepare("UPDATE booking_waitlist SET status='cancelled', updated_at=? WHERE id=? AND guest_id=? AND status IN ('waiting','notified')").run(nowIso(), params.id, c.guest.id);
      if (!r.changes) throw new HttpError(404, 'Waiting list entry not found.');
      return { ok: true };
    },
    'POST /api/public/booking/:reference/cancel': ({ req, params }) => {
      const c = me(req);
      return tx(db, () => {
        const r = db.prepare('SELECT * FROM reservations WHERE reference=? AND account_id=?').get(params.reference, c.account.id);
        if (!r) throw new HttpError(404, 'Reservation not found.');
        if (!['confirmed', 'reconfirmed', 'awaiting_payment'].includes(r.status)) throw bad('This reservation can no longer be cancelled here.');
        const cutoff = rules(db).cancel_cutoff_hours;
        if (hoursUntil(r.service_date, r.start_min) <= cutoff) throw bad(cutoff ? `Cancellations close ${cutoff} hours before the reservation.` : 'That time has passed.');
        db.prepare("UPDATE reservations SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), r.id);
        db.prepare('INSERT INTO reservation_status_history VALUES (?,?,?,?,?,?,?)').run(uuid(), r.id, nowIso(), null, r.status, 'cancelled', 'cancelled by customer');
        audit({ id: c.account.id, email: c.account.email }, 'customer_cancel', 'reservation', r.id, 'ok');
        offerNext(db, r.service_date);
        return { ok: true };
      });
    },

    // ================= admin: configuration =================
    'GET /api/admin/booking/config': ({ req }) => {
      requireUser(req, 'reservations.view');
      const s = getPublished();
      return { segments: db.prepare('SELECT * FROM booking_segments ORDER BY active DESC, start_min, name').all().map(parseSeg), rules: rules(db), numbering: numbering(db), categories: CATEGORIES, flags: Object.fromEntries(Object.values(FLAG_FOR).map((f) => [f, Boolean(s.flags[f])])), mode: s.mode };
    },
    'POST /api/admin/booking/segments': ({ req, body }) => {
      const u = requireUser(req, 'booking.configure');
      const v = segmentInput(body), id = uuid(), now = nowIso();
      db.prepare(`INSERT INTO booking_segments (id,${COLS.join(',')},created_at,updated_at) VALUES (${Array(COLS.length + 3).fill('?').join(',')})`).run(id, ...COLS.map((k) => v[k]), now, now);
      audit(u, 'create_segment', 'booking_segment', id, 'ok', null, v);
      return { id };
    },
    'PATCH /api/admin/booking/segments/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'booking.configure');
      const prev = segment(params.id); if (!prev) throw new HttpError(404, 'Segment not found');
      const v = segmentInput(body, prev);
      db.prepare(`UPDATE booking_segments SET ${COLS.map((k) => `${k}=?`).join(',')}, updated_at=? WHERE id=?`).run(...COLS.map((k) => v[k]), nowIso(), params.id);
      audit(u, 'update_segment', 'booking_segment', params.id, 'ok', prev, v);
      return { ok: true };
    },
    'PUT /api/admin/booking/rules': ({ req, body }) => {
      const u = requireUser(req, 'booking.configure');
      const num = (x, lo, hi, label, nullable) => { if (nullable && (x === '' || x == null)) return null; const n = Number(x); if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${label} must be a whole number from ${lo} to ${hi}.`); return n; };
      const before = rules(db);
      const v = {
        advance_days: Object.fromEntries(CATEGORIES.map((c) => [c, num(body.advance_days?.[c] ?? before.advance_days[c], 0, 730, 'Days ahead', true)])),
        priority: Object.fromEntries(CATEGORIES.map((c) => [c, num(body.priority?.[c] ?? before.priority[c], 0, 100, 'Priority')])),
        min_notice_hours: num(body.min_notice_hours, 0, 720, 'Minimum notice'), cancel_cutoff_hours: num(body.cancel_cutoff_hours, 0, 720, 'Cancellation cut-off'),
        max_active_per_customer: num(body.max_active_per_customer, 1, 100, 'Maximum upcoming bookings', true), offers_per_opening: num(body.offers_per_opening, 1, 20, 'Offers per opening'),
      };
      putSetting(db, 'booking_rules', v);
      audit(u, 'update_booking_rules', 'settings', 'booking_rules', 'ok', before, v);
      return { rules: v };
    },
    'PUT /api/admin/booking/numbering': ({ req, body }) => {
      const u = requireUser(req, 'booking.configure');
      const before = numbering(db);
      const v = Object.fromEntries(Object.entries(DEFAULT_NUMBERING).map(([k, d]) => {
        const x = { ...before[k], ...body[k] };
        if ('prefix' in d && !/^[A-Z0-9][A-Z0-9-]{0,11}$/.test(x.prefix = String(x.prefix).toUpperCase())) throw bad('Prefixes use letters, digits and dashes (up to 12).');
        if ('separator' in d && !['-', '', '/'].includes(x.separator)) throw bad('Separator must be "-", "/" or empty.');
        x.width = Number(x.width); if (!Number.isInteger(x.width) || x.width < 1 || x.width > 10) throw bad('Digits must be 1–10.');
        return [k, x];
      }));
      putSetting(db, 'numbering', v);
      audit(u, 'update_numbering', 'settings', 'numbering', 'ok', before, v);
      return { numbering: v };
    },

    // ================= admin: waiting list and board =================
    'GET /api/admin/booking/waitlist': ({ req, url }) => { requireUser(req, 'reservations.view'); const d = url.searchParams.get('date'); return { rows: waitRows(dateOk(d) ? d : null) }; },
    'PATCH /api/admin/booking/waitlist/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'reservations.edit');
      const w = db.prepare('SELECT * FROM booking_waitlist WHERE id=?').get(params.id); if (!w) throw new HttpError(404, 'Entry not found');
      return tx(db, () => {
        if (body.priority !== undefined) { const p = Number(body.priority); if (!Number.isInteger(p) || p < 0 || p > 1000) throw bad('Priority must be 0–1000.'); db.prepare('UPDATE booking_waitlist SET priority=?, updated_at=? WHERE id=?').run(p, nowIso(), w.id); audit(u, 'waitlist_priority', 'booking_waitlist', w.id, 'ok', { priority: w.priority }, { priority: p }); }
        if (body.status !== undefined) { if (!['cancelled', 'waiting'].includes(body.status)) throw bad('Entries can be removed or returned to waiting.'); db.prepare('UPDATE booking_waitlist SET status=?, updated_at=? WHERE id=?').run(body.status, nowIso(), w.id); audit(u, 'waitlist_status', 'booking_waitlist', w.id, 'ok', { status: w.status }, { status: body.status }); }
        offerNext(db, w.service_date);
        return { ok: true };
      });
    },
    'GET /api/admin/board': ({ req, url }) => {
      requireUser(req, 'reservations.view');
      const q = Object.fromEntries(url.searchParams), today = nyToday();
      const from = dateOk(q.from) ? q.from : today, to = dateOk(q.to) ? q.to : addDays(from, 30);
      const w = ['r.service_date BETWEEN ? AND ?'], a = [from, to];
      if (q.category && CATEGORIES.includes(q.category)) { w.push("COALESCE(r.customer_category, CASE r.pool WHEN 'public' THEN 'general_public' ELSE 'individual' END)=?"); a.push(q.category); }
      if (q.org) { w.push('r.org_id=?'); a.push(q.org); }
      if (q.status) { w.push('r.status=?'); a.push(q.status); }
      const text = trim(q.q, 80).replace(/[%_]/g, '');
      if (text) { w.push('(r.guest_name LIKE ? OR r.reference LIKE ? OR g.customer_code LIKE ? OR m.code LIKE ? OR o.name LIKE ?)'); for (let i = 0; i < 5; i++) a.push(`%${text}%`); }
      const rows = db.prepare(`SELECT r.id, r.reference, r.confirm_code, r.guest_name, g.customer_code, COALESCE(r.customer_category, CASE r.pool WHEN 'public' THEN 'general_public' ELSE 'individual' END) category, r.org_id, o.name org_name, o.logo org_logo, m.code card_code,
        r.service_date, r.start_min, r.party_size, r.table_label, r.priority, r.status FROM reservations r LEFT JOIN guests g ON g.id=r.guest_id LEFT JOIN corporate_accounts o ON o.id=r.org_id LEFT JOIN membership_cards m ON m.id=r.card_id
        WHERE ${w.join(' AND ')} ORDER BY r.service_date, r.start_min, r.priority DESC, r.created_at LIMIT 1000`).all(...a);
      const live = rows.filter((r) => ACTIVE.includes(r.status));
      const by = Object.fromEntries(CATEGORIES.map((c) => [c, live.filter((r) => r.category === c).length]));
      // Open slots on the first date shown, across active segments.
      let openSlots = 0;
      const v = venue();
      for (const s of db.prepare('SELECT * FROM booking_segments WHERE active=1').all().map(parseSeg)) {
        if (!s.days.includes(dow(from)) || !within(s.from_date, s.to_date, from) || !v.operating_days.includes(dow(from)) || v.closed_dates.includes(from)) continue;
        for (let t = s.start_min; t <= s.last_start_min; t += s.step_min) {
          if (from === today && hoursUntil(from, t) <= 0) continue;
          if (s.categories.some((c) => { const f = slotFree(db, s, from, t, { pool: poolFor(c) }); return f.seats > 0 && f.tables !== 0; })) openSlots++;
        }
      }
      const tables = db.prepare('SELECT label FROM seating_tables WHERE active=1').all().map((t) => t.label);
      const used = new Set(rows.filter((r) => r.service_date === from && ACTIVE.includes(r.status) && tables.includes(r.table_label)).map((r) => r.table_label));
      const statuses = (s) => rows.filter((r) => s.includes(r.status)).length;
      return {
        from, to, rows: rows.map((r) => ({ ...r, time: hhmm(r.start_min) })),
        stats: { total: rows.length, confirmed: statuses(['confirmed', 'reconfirmed']), cancelled: statuses(['cancelled']), upcoming: live.filter((r) => r.service_date >= today).length, open_slots: openSlots,
          waitlist: db.prepare("SELECT COUNT(*) n FROM booking_waitlist WHERE status IN ('waiting','notified') AND service_date BETWEEN ? AND ?").get(from, to).n, by_category: by, tables_total: tables.length, tables_used: used.size },
        organizations: db.prepare('SELECT id, name FROM corporate_accounts ORDER BY name').all(),
      };
    },
    'POST /api/admin/board/:id/priority': ({ req, params, body }) => {
      const u = requireUser(req, 'reservations.edit');
      const p = Number(body.priority); if (!Number.isInteger(p) || p < 0 || p > 1000) throw bad('Priority must be 0–1000.');
      const r = db.prepare('SELECT priority FROM reservations WHERE id=?').get(params.id); if (!r) throw new HttpError(404, 'Reservation not found');
      db.prepare('UPDATE reservations SET priority=?, updated_at=? WHERE id=?').run(p, nowIso(), params.id);
      audit(u, 'reservation_priority', 'reservation', params.id, 'ok', { priority: r.priority }, { priority: p });
      return { ok: true };
    },
  };
}
