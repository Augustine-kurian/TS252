// Customer dashboards. Every query is scoped to the signed-in person, or for corporate administrators to their one company.
import { tx } from './db.js';
import { uuid, nowIso, hashPassword, newToken, sha256 } from './security.js';
import { nyToday, hhmm, hoursUntil, rules, setting, slotFree, venueTools, ensureCustomerCode, offerNext, ConflictError, ACTIVE } from './core.js';
import { qrSvg } from './qr.js';
import { issueReset, customerRole } from './auth.js';
import { notify, staffNote, list, one, sum, applyLedger, coinEvent, nextNo, escHtml } from './shared.js';

const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const coinHash = (c) => sha256(`coin:${normCode(c)}`);
export const DEFAULT_FEE = { enabled: false, cents: 2000 };
const usd = (c) => `$${(c / 100).toFixed(2)}`;
const csv = (rows, cols) => [cols.join(','), ...rows.map((r) => cols.map((c) => { let s = String(r[c] ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; }).join(','))].join('\n');

export function printable(title, rows, note) {
  return { __raw: `<!doctype html><meta charset="utf-8"><title>${escHtml(title)}</title><body style="font:15px/1.6 system-ui;max-width:640px;margin:40px auto;padding:0 20px;color:#111"><h1 style="font-family:Georgia;border-bottom:3px solid #C8101C">TS252</h1><h2>${escHtml(title)}</h2><table style="width:100%;border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="padding:6px 0;color:#666;border-bottom:1px solid #eee">${escHtml(k)}</td><td style="text-align:right;border-bottom:1px solid #eee">${escHtml(v)}</td></tr>`).join('')}</table><p style="color:#666">${escHtml(note)}</p><p><button onclick="print()">Print or save as PDF</button></p>`, type: 'text/html; charset=utf-8' };
}

export function portalRoutes({ db, audit, HttpError, trim, who }) {
  const bad = (m) => new HttpError(400, m);
  const member = (req) => { const w = who(req); if (!w || w.kind !== 'member') throw new HttpError(401, 'Please log in.'); return w; };
  const corpAdmin = (req) => {
    const w = member(req);
    const link = one(db, 'SELECT corporate_id FROM corporate_admins WHERE member_id=?', w.id);
    if (!link) { audit(w, 'denied:corporate', null, null, 'forbidden'); throw new HttpError(403, 'Corporate administrator access is required.'); }
    return { w, corp: one(db, 'SELECT * FROM corporate_accounts WHERE id=?', link.corporate_id) };
  };
  // Only the person's own booking. History matched by email stays hidden until the account is verified.
  const myReservation = (w, ref) => {
    const r = one(db, `SELECT * FROM reservations WHERE reference=? AND guest_id=? AND (account_id=? OR ?=1)`, ref, w.guest_id, w.id, w.verified ? 1 : 0);
    if (!r) throw new HttpError(404, 'Reservation not found');
    return r;
  };

  function journey(w, reg, reservations, invites) {
    const visited = reservations.some((r) => r.status === 'completed');
    const arrived = reservations.some((r) => ['arrived', 'waiting', 'in_experience', 'seated'].includes(r.status));
    const booked = reservations.some((r) => ['confirmed', 'reconfirmed'].includes(r.status));
    const wl = one(db, 'SELECT status FROM waitlist_entries WHERE guest_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1', w.guest_id);
    const invited = invites.some((i) => ['issued', 'accepted', 'used'].includes(i.status)) || ['invited', 'accepted'].includes(reg?.status);
    const openInvite = invites.some((i) => ['issued', 'accepted'].includes(i.status));
    const stage = arrived ? 'Checked in' : booked ? 'Reservation confirmed' : openInvite ? 'Invitation approved' : visited ? 'Visited' : invited ? 'Invitation approved'
      : wl?.status === 'pending' ? 'Invitation requested' : wl || reg?.status === 'waitlisted' ? 'Waitlisted' : w.verified ? 'Email verified' : 'Registered';
    const step = booked || arrived ? 3 : openInvite ? 2 : visited ? 4 : invited ? 2 : wl || reg?.status === 'waitlisted' ? 1 : 0;
    return { stage, step, waitlist: wl?.status || null };
  }

  function overview(w) {
    const gid = w.guest_id;
    tx(db, () => ensureCustomerCode(db, gid));
    const seeAll = w.verified ? 1 : 0;
    const reservations = list(db, `SELECT r.id, r.reference, r.confirm_code, r.service_date, r.start_min, r.party_size, r.status, r.payment_status, r.special_requests, r.companions, r.segment_id, o.name org_name FROM reservations r LEFT JOIN corporate_accounts o ON o.id=r.org_id WHERE r.guest_id=? AND (r.account_id=? OR ?=1) ORDER BY r.service_date DESC, r.start_min DESC LIMIT 60`, gid, w.id, seeAll)
      .map((r) => ({ ...r, time: hhmm(r.start_min), upcoming: r.service_date >= nyToday() && ACTIVE.includes(r.status), can_change: ['confirmed', 'reconfirmed', 'awaiting_payment'].includes(r.status) && hoursUntil(r.service_date, r.start_min) > rules(db).cancel_cutoff_hours }));
    const coins = w.verified ? list(db, `SELECT c.id, c.serial, c.status, c.face_value_cents, c.balance_cents, c.expires_at, c.activated_at, c.coin_type, o.name corporate_name FROM coins c LEFT JOIN corporate_accounts o ON o.id=c.corporate_id WHERE c.guest_id=? ORDER BY c.serial`, gid) : [];
    const transactions = w.verified ? list(db, 'SELECT t.at, c.serial, t.kind, t.amount_cents, t.balance_after_cents FROM coin_transactions t JOIN coins c ON c.id=t.coin_id WHERE c.guest_id=? ORDER BY t.at DESC, t.rowid DESC LIMIT 60', gid) : [];
    const membership = w.verified ? one(db, 'SELECT m.membership_no, m.status, m.guest_allowance, m.privileges, m.benefits, m.activation_date, m.created_at, c.serial coin_serial FROM memberships m LEFT JOIN coins c ON c.id=m.coin_id WHERE m.guest_id=? ORDER BY m.created_at DESC LIMIT 1', gid) : null;
    if (membership) membership.privileges = JSON.parse(membership.privileges);
    const reg = one(db, 'SELECT reference, status, created_at FROM registrations WHERE guest_id=?', gid) || null;
    const invitations = list(db, 'SELECT status, party_size_allowed, issued_at, expires_at, accepted_at FROM invitations WHERE guest_id=? ORDER BY issued_at DESC', gid);
    const g = one(db, 'SELECT customer_code, created_at FROM guests WHERE id=?', gid);
    const role = w.role;
    return {
      role, name: w.name, code: g.customer_code, since: g.created_at, verified: w.verified, today: nyToday(),
      registration: reg, journey: journey(w, reg, reservations, invitations), invitations, membership, coins, transactions, reservations,
      balance_cents: coins.filter((c) => ['activated', 'partially_redeemed'].includes(c.status)).reduce((s, c) => s + c.balance_cents, 0),
      payments: list(db, 'SELECT receipt_no, kind, amount_cents, status, mode, at, reservation_id FROM payments WHERE guest_id=? ORDER BY at DESC LIMIT 50', gid),
      events: role === 'vip' ? list(db, "SELECT title, event_date, details FROM events WHERE active=1 AND event_date>=? ORDER BY event_date", nyToday()) : [],
      requests: list(db, 'SELECT kind, subject, body, status, response, created_at FROM requests WHERE member_id=? ORDER BY created_at DESC LIMIT 30', w.id),
      fee: { ...DEFAULT_FEE, ...setting(db, 'reservation_fee', {}) },
    };
  }

  function assignCoin(w, corp, { coin_id, name, email }) {
    const e = trim(email, 254).toLowerCase(), n = trim(name, 120);
    if (n.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw bad('Enter the recipient name and a valid email.');
    const c = coin_id ? one(db, 'SELECT * FROM coins WHERE id=? AND corporate_id=?', coin_id, corp.id) : one(db, "SELECT * FROM coins WHERE corporate_id=? AND status='reserved' AND guest_id IS NULL ORDER BY serial LIMIT 1", corp.id);
    if (!c) throw bad(coin_id ? 'That coin is not in your company inventory.' : 'No unassigned coins remain.');
    if (!['reserved', 'issued'].includes(c.status)) throw new ConflictError('That coin is already in use and cannot be reassigned here. Request reassignment instead.');
    const now = nowIso();
    let g = one(db, 'SELECT id FROM guests WHERE email=?', e);
    if (!g) { g = { id: uuid() }; db.prepare('INSERT INTO guests (id,email,full_name,category,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(g.id, e, n, 'corporate', now, now); }
    let acct = one(db, 'SELECT id, verified FROM member_accounts WHERE email=?', e), link = null;
    if (!acct) { acct = { id: uuid() }; db.prepare('INSERT INTO member_accounts (id,guest_id,email,password_hash,created_at,is_demo) VALUES (?,?,?,?,?,?)').run(acct.id, g.id, e, hashPassword(newToken()), now, process.env.TS252_DEMO === '1' ? 1 : 0); }
    if (!acct.verified) link = issueReset(db, 'member', acct.id, 168);
    const code = `${newToken().replace(/[^A-Za-z0-9]/g, '').slice(0, 4)}-${newToken().replace(/[^A-Za-z0-9]/g, '').slice(0, 4)}`.toUpperCase();
    db.prepare("UPDATE coins SET status='issued', guest_id=?, activation_hash=?, issued_at=?, updated_at=? WHERE id=?").run(g.id, coinHash(code), now, now, c.id);
    coinEvent(db, c.id, w.id, 'assigned', 'by corporate administrator');
    audit(w, 'corporate_assign_coin', 'coin', c.id, 'ok', null, { email: e });
    notify(db, acct.id, `A TS252 experience from ${corp.name}`, `Coin ${c.serial} has been assigned to you.`);
    return { serial: c.serial, email: e, activation_code: code, invite_link: link };
  }

  const corpData = (corp) => {
    const coins = list(db, `SELECT c.id, c.serial, c.status, c.face_value_cents, c.balance_cents, c.expires_at, g.full_name holder_name, g.email holder_email,
      (SELECT verified FROM member_accounts m WHERE m.guest_id=c.guest_id) account_active FROM coins c LEFT JOIN guests g ON g.id=c.guest_id WHERE c.corporate_id=? ORDER BY c.serial`, corp.id);
    const orders = list(db, 'SELECT o.id, o.order_no, o.invoice_no, o.package_name, o.coins_qty, o.price_cents, o.status, o.created_at, (SELECT COALESCE(SUM(amount_cents),0) FROM corporate_payments p WHERE p.order_id=o.id) paid_cents FROM corporate_orders o WHERE o.corporate_id=? ORDER BY o.created_at DESC', corp.id);
    const redeemed = -sum(db, "SELECT COALESCE(SUM(t.amount_cents),0) n FROM coin_transactions t JOIN coins c ON c.id=t.coin_id WHERE c.corporate_id=? AND t.kind='redeemed'", corp.id);
    const value = coins.reduce((s, c) => s + c.face_value_cents, 0);
    const n = (f) => coins.filter(f).length;
    return {
      company: { name: corp.name, corp_no: corp.corp_no, industry: corp.industry, contact_name: corp.contact_name, contact_email: corp.contact_email, billing_address: corp.billing_address, status: corp.status },
      manager: corp.sales_user_id ? one(db, 'SELECT name, email, phone FROM users WHERE id=?', corp.sales_user_id) : null,
      stats: { packages: orders.filter((o) => o.status !== 'cancelled' && o.status !== 'draft').length, coins: coins.length, assigned: n((c) => c.holder_email), unassigned: n((c) => !c.holder_email), activated: n((c) => ['activated', 'partially_redeemed', 'fully_redeemed'].includes(c.status)), redeemed: n((c) => ['partially_redeemed', 'fully_redeemed'].includes(c.status)),
        value_cents: value, redeemed_cents: redeemed, balance_cents: coins.reduce((s, c) => s + c.balance_cents, 0), utilisation_pct: value ? Math.round((redeemed / value) * 100) : 0,
        upcoming: sum(db, `SELECT COUNT(*) n FROM reservations WHERE service_date>=? AND status IN ('confirmed','reconfirmed') AND (org_id=? OR guest_id IN (SELECT guest_id FROM coins WHERE corporate_id=?))`, nyToday(), corp.id, corp.id) },
      coins, orders,
      packages: list(db, 'SELECT id, name, coins_qty, face_value_cents, price_cents, validity_days, terms FROM corporate_packages WHERE active=1 ORDER BY price_cents'),
      // Company view shows that someone has a booking, not their notes or other private detail.
      reservations: list(db, `SELECT r.reference, r.guest_name, r.service_date, r.start_min, r.party_size, r.status FROM reservations r WHERE r.org_id=? OR r.guest_id IN (SELECT guest_id FROM coins WHERE corporate_id=?) ORDER BY r.service_date DESC LIMIT 100`, corp.id, corp.id).map((r) => ({ ...r, time: hhmm(r.start_min) })),
      requests: list(db, 'SELECT kind, subject, status, response, created_at FROM requests WHERE corporate_id=? ORDER BY created_at DESC LIMIT 50', corp.id),
    };
  };

  return {
    'GET /api/portal/overview': ({ req }) => overview(member(req)),
    'GET /api/portal/qr/:reference': ({ req, params }) => { const r = myReservation(member(req), params.reference); return { svg: qrSvg(`TS252:${r.reference}:${r.confirm_code}`), reference: r.reference, code: r.confirm_code }; },
    'GET /api/portal/card-qr': ({ req }) => { const w = member(req); const code = tx(db, () => ensureCustomerCode(db, w.guest_id)); return { svg: qrSvg(`TS252:MEMBER:${code}`), code }; },
    'POST /api/portal/coin/activate': ({ req, body }) => {
      const w = member(req);
      return tx(db, () => {
        const c = one(db, 'SELECT * FROM coins WHERE serial=? AND guest_id=?', trim(body.serial, 40).toUpperCase(), w.guest_id);
        if (!c || !w.verified || c.activation_hash !== coinHash(body.code)) throw bad('Those coin details do not match.');
        if (!['issued', 'delivered'].includes(c.status)) throw bad('This coin is already activated or cannot be activated.');
        db.prepare("UPDATE coins SET status='activated', activated_at=?, updated_at=? WHERE id=?").run(nowIso(), nowIso(), c.id);
        coinEvent(db, c.id, w.id, 'activated', 'by holder'); audit(w, 'activate_coin', 'coin', c.id, 'ok');
        return { ok: true };
      });
    },
    'PATCH /api/portal/reservations/:reference': ({ req, params, body }) => {
      const w = member(req);
      return tx(db, () => {
        const r = myReservation(w, params.reference);
        if (!['confirmed', 'reconfirmed', 'awaiting_payment'].includes(r.status) || hoursUntil(r.service_date, r.start_min) <= rules(db).cancel_cutoff_hours) throw new ConflictError('This reservation can no longer be changed.');
        const seg = r.segment_id && one(db, 'SELECT * FROM booking_segments WHERE id=?', r.segment_id);
        const date = body.date || r.service_date, start = body.start_min != null ? Number(body.start_min) : r.start_min, size = body.party_size != null ? Number(body.party_size) : r.party_size;
        if (date !== r.service_date || start !== r.start_min || size !== r.party_size) {
          if (!seg) throw bad('Please contact concierge to change this booking.');
          const venue = venueTools(db).getVenue(), days = JSON.parse(seg.days);
          const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !days.includes(dow) || venue.closed_dates.includes(date) || hoursUntil(date, start) <= 0 || start < seg.start_min || start > seg.last_start_min || (start - seg.start_min) % seg.step_min) throw bad('That date or time is not available.');
          const max = rules(db).advance_days[r.customer_category];
          if (max != null && hoursUntil(date, start) > (max + 1) * 24) throw bad(`You can book up to ${max} days ahead.`);
          if (!Number.isInteger(size) || size < 1 || size > seg.max_guests) throw bad(`Guests must be 1–${seg.max_guests}.`);
          if (r.customer_category === 'individual') { const m = one(db, "SELECT guest_allowance a FROM memberships WHERE guest_id=? AND status='active'", w.guest_id); if (m && size > 1 + m.a) throw bad(`Your membership allows ${m.a} accompanying guests.`); }
          const org = r.org_id ? one(db, 'SELECT * FROM corporate_accounts WHERE id=?', r.org_id) : null;
          const free = slotFree(db, seg, date, start, { pool: r.pool, org, excludeId: r.id });
          if (size > free.seats || free.tables === 0) throw new ConflictError('That time is full.');
        }
        db.prepare('UPDATE reservations SET service_date=?, start_min=?, party_size=?, special_requests=?, companions=?, updated_at=? WHERE id=?')
          .run(date, start, size, body.special_requests !== undefined ? trim(body.special_requests, 500) || null : r.special_requests, body.companions !== undefined ? trim(body.companions, 500) || null : r.companions, nowIso(), r.id);
        db.prepare('INSERT INTO reservation_status_history VALUES (?,?,?,?,?,?,?)').run(uuid(), r.id, nowIso(), null, r.status, r.status, 'changed by guest');
        if (date !== r.service_date || start !== r.start_min || size < r.party_size) offerNext(db, r.service_date);
        audit(w, 'customer_change_reservation', 'reservation', r.id, 'ok');
        return { ok: true };
      });
    },
    // Sandbox only: no payment provider is connected and no money moves.
    'POST /api/portal/reservations/:reference/pay': ({ req, params, body }) => {
      const w = member(req);
      return tx(db, () => {
        const r = myReservation(w, params.reference), fee = { ...DEFAULT_FEE, ...setting(db, 'reservation_fee', {}) };
        if (r.payment_status === 'paid') return { ok: true, duplicate: true };
        if (r.status !== 'awaiting_payment' || !fee.enabled) throw bad('No payment is due for this reservation.');
        const ok = body.outcome !== 'fail';
        const receipt = nextNo(db, 'payments', 'receipt_no', 'RCPT-', 5);
        db.prepare('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(uuid(), receipt, 'reservation_fee', fee.cents, ok ? 'succeeded' : 'failed', 'sandbox', 'sandbox_card', w.guest_id, null, r.id, null, ok ? `fee:${r.id}` : null, w.id, nowIso());
        if (ok) {
          db.prepare("UPDATE reservations SET status='confirmed', payment_status='paid', updated_at=? WHERE id=?").run(nowIso(), r.id);
          db.prepare('INSERT INTO reservation_status_history VALUES (?,?,?,?,?,?,?)').run(uuid(), r.id, nowIso(), null, r.status, 'confirmed', 'sandbox payment');
          notify(db, w.id, 'Reservation confirmed', `${r.reference} · receipt ${receipt}`);
        }
        audit(w, 'sandbox_payment', 'reservation', r.id, ok ? 'ok' : 'failed');
        return { ok, receipt, message: ok ? 'Sandbox payment recorded. No money moved.' : 'Sandbox payment declined. Your seats are still held; try again.' };
      });
    },
    'GET /api/portal/receipts/:receipt': ({ req, params }) => {
      const w = member(req);
      const p = one(db, 'SELECT p.*, r.reference FROM payments p LEFT JOIN reservations r ON r.id=p.reservation_id WHERE p.receipt_no=? AND p.guest_id=?', params.receipt, w.guest_id);
      if (!p) throw new HttpError(404, 'Receipt not found');
      return printable(`Receipt ${p.receipt_no}`, [['Name', w.name], ['For', p.kind.replace(/_/g, ' ')], ['Reservation', p.reference || '—'], ['Amount', usd(p.amount_cents)], ['Status', p.status], ['Date', p.at.slice(0, 10)]], p.mode === 'sandbox' ? 'SANDBOX RECEIPT — no money was taken.' : '');
    },
    'POST /api/portal/requests': ({ req, body }) => {
      const w = member(req);
      const kinds = ['concierge', 'help', 'reassignment', 'group_booking', 'purchase', 'access'];
      const kind = kinds.includes(body.kind) ? body.kind : 'help';
      const subject = trim(body.subject, 160); if (subject.length < 3) throw bad('Tell us what you need.');
      const link = one(db, 'SELECT corporate_id FROM corporate_admins WHERE member_id=?', w.id);
      if (['reassignment', 'group_booking', 'purchase'].includes(kind) && !link) throw new HttpError(403, 'Corporate administrator access is required.');
      db.prepare('INSERT INTO requests (id,kind,member_id,guest_id,corporate_id,subject,body,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(uuid(), kind, w.id, w.guest_id, link?.corporate_id ?? null, subject, trim(body.body, 2000) || null, nowIso(), nowIso());
      staffNote(db, 'request', `New ${kind.replace('_', ' ')} request`, `${w.name}: ${subject}`);
      notify(db, ['concierge', 'help', 'access'].includes(kind) ? 'role:concierge' : 'role:super_admin', `New ${kind.replace('_', ' ')} request`, `${w.name}: ${subject}`);
      audit(w, 'customer_request', 'request', null, 'ok', null, { kind });
      return { ok: true };
    },
    'POST /api/portal/feedback': ({ req, body }) => {
      const w = member(req), rating = Number(body.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad('Choose a rating from 1 to 5.');
      db.prepare('INSERT INTO feedback VALUES (?,?,?,?,?,?)').run(uuid(), w.guest_id, null, rating, trim(body.comment, 1000) || null, nowIso());
      return { ok: true };
    },

    // ----- corporate administrator: own company only -----
    'GET /api/portal/corporate': ({ req }) => corpData(corpAdmin(req).corp),
    'POST /api/portal/corporate/assign': ({ req, body }) => { const { w, corp } = corpAdmin(req); if (corp.status !== 'active') throw bad('This account is not active.'); return tx(db, () => assignCoin(w, corp, body)); },
    'POST /api/portal/corporate/import': ({ req, body }) => {
      const { w, corp } = corpAdmin(req);
      const lines = String(body.csv || '').split(/\r?\n/).map((l) => l.split(',').map((x) => x.trim().replace(/^"|"$/g, ''))).filter((r) => r.length >= 2 && r[1].includes('@'));
      if (!lines.length || lines.length > 200) throw bad('Upload 1–200 rows of: name,email');
      return { results: lines.map(([name, email]) => { try { return tx(db, () => assignCoin(w, corp, { name, email })); } catch (e) { return { email, error: e.message }; } }) };
    },
    'POST /api/portal/corporate/purchase': ({ req, body }) => {
      const { w, corp } = corpAdmin(req);
      const p = one(db, 'SELECT * FROM corporate_packages WHERE id=? AND active=1', body.package_id);
      if (!p) throw bad('Choose an available package.');
      return tx(db, () => {
        const id = uuid(), no = nextNo(db, 'corporate_orders', 'order_no', 'ORD-');
        db.prepare("INSERT INTO corporate_orders (id,order_no,corporate_id,package_name,coins_qty,face_value_cents,price_cents,validity_days,status,created_by,created_at,updated_at,sales_user_id) VALUES (?,?,?,?,?,?,?,?,'draft',?,?,?,?)").run(id, no, corp.id, p.name, p.coins_qty, p.face_value_cents, p.price_cents, p.validity_days, w.id, nowIso(), nowIso(), corp.sales_user_id);
        notify(db, corp.sales_user_id || 'role:super_admin', 'Package requested', `${corp.name}: ${p.name} (${no})`);
        notify(db, 'role:finance_manager', 'Order awaiting invoice', `${corp.name}: ${no}`);
        audit(w, 'corporate_purchase_request', 'order', id, 'ok');
        return { ok: true, order_no: no, message: 'Request sent. TS252 will issue an invoice; coins are allocated after payment is confirmed.' };
      });
    },
    'GET /api/portal/corporate/invoice/:id': ({ req, params }) => {
      const { corp } = corpAdmin(req);
      const o = one(db, 'SELECT * FROM corporate_orders WHERE id=? AND corporate_id=? AND invoice_no IS NOT NULL', params.id, corp.id);
      if (!o) throw new HttpError(404, 'Invoice not found');
      return printable(`Invoice ${o.invoice_no}`, [['Company', corp.name], ['Order', o.order_no], ['Package', o.package_name], ['Coins', String(o.coins_qty)], ['Value per coin', usd(o.face_value_cents)], ['Total', usd(o.price_cents)], ['Status', o.status]], 'Tax and payment terms are not configured.');
    },
    'GET /api/portal/corporate/utilisation.csv': ({ req, res }) => {
      const { corp } = corpAdmin(req), d = corpData(corp);
      res.setHeader('Content-Disposition', 'attachment; filename="utilisation.csv"');
      return { __raw: csv(d.coins.map((c) => ({ coin: c.serial, holder: c.holder_name, email: c.holder_email, status: c.status, value_usd: (c.face_value_cents / 100).toFixed(2), balance_usd: (c.balance_cents / 100).toFixed(2), expires: c.expires_at })), ['coin', 'holder', 'email', 'status', 'value_usd', 'balance_usd', 'expires']), type: 'text/csv; charset=utf-8' };
    },
  };
}
