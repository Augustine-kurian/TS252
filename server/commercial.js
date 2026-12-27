import crypto from 'node:crypto';
import { tx } from './db.js';
import { can, uuid, nowIso, sha256, newToken, makeLimiter } from './security.js';
import { ConflictError } from './reservations.js';
import { applyLedger } from './shared.js';

export const COIN_TYPES = ['vip', 'corporate', 'complimentary', 'management_gift', 'limited_edition'];
export const COIN_STATUSES = ['ordered', 'manufactured', 'in_stock', 'reserved', 'issued', 'delivered', 'activated', 'partially_redeemed', 'fully_redeemed', 'lost', 'blocked', 'replaced', 'retired'];
const REDEEMABLE = ['activated', 'partially_redeemed'];
const HOLDING = ['reserved', 'issued', 'delivered', 'activated', 'partially_redeemed', 'blocked']; // balances still owed
export const VIP_STATUSES = ['draft', 'invited', 'pending_activation', 'active', 'suspended', 'expired', 'revoked'];
export const PRIVILEGES = ['priority_booking', 'reserved_availability', 'direct_concierge', 'voice_bypass', 'fast_track', 'full_experience', 'direct_entrance', 'complimentary_access'];
const MAX_CENTS = 10_000_000;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => { const c = Array.from({ length: 8 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join(''); return `${c.slice(0, 4)}-${c.slice(4)}`; };
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (c) => sha256(`coin:${normCode(c)}`);
const same = (a, b) => a && b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function commercialRoutes({ db, requireUser, audit, HttpError, trim }) {
  const bad = (m) => new HttpError(400, m);
  const notFound = (w) => new HttpError(404, `${w} not found`);
  const limitCode = makeLimiter(30, 60_000);
  const cents = (v, label, { min = 1 } = {}) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > MAX_CENTS) throw bad(`${label} must be a whole number of cents${min ? ' above zero' : ''}.`); return n; };
  const guestFor = (name, email, phone, category, now) => {
    const e = trim(email, 254).toLowerCase();
    if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw bad('A valid email is required for the recipient.');
    const g = db.prepare('SELECT id FROM guests WHERE email=?').get(e);
    if (g) { if (category) db.prepare("UPDATE guests SET category=?, updated_at=? WHERE id=? AND category='public'").run(category, now, g.id); return g.id; }
    const n = trim(name, 120); if (n.length < 2) throw bad('Enter the recipient name.');
    const id = uuid();
    db.prepare('INSERT INTO guests (id,email,full_name,phone,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(id, e, n, trim(phone, 30) || null, category || 'public', now, now);
    return id;
  };
  const seq = (table, col, prefix, width = 4) => `${prefix}${String(db.prepare(`SELECT COUNT(*)+1 n FROM ${table}`).get().n).padStart(width, '0')}`.replace(/\s/g, '');
  const event = (coinId, user, kind, note) => db.prepare('INSERT INTO coin_events VALUES (?,?,?,?,?,?)').run(uuid(), coinId, nowIso(), kind, user?.id ?? null, note ?? null);
  const ledger = (coin, user, kind, amount, opts) => applyLedger(db, coin, user?.id, kind, amount, opts);
  const getCoin = (id) => { const c = db.prepare('SELECT * FROM coins WHERE id=?').get(id); if (!c) throw notFound('Coin'); return c; };
  const pub = (c) => { const { activation_hash, ...rest } = c; return rest; };
  const setStatus = (id, s) => db.prepare('UPDATE coins SET status=?, updated_at=? WHERE id=?').run(s, nowIso(), id);
  const coinRow = (id) => db.prepare(`SELECT c.*, g.full_name holder_name, g.email holder_email, ca.name corporate_name FROM coins c LEFT JOIN guests g ON g.id=c.guest_id LEFT JOIN corporate_accounts ca ON ca.id=c.corporate_id WHERE c.id=?`).get(id);
  const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  const money = (c) => (c / 100).toFixed(2);
  const corpSummary = (id) => {
    const r = db.prepare(`SELECT COALESCE(SUM(o.price_cents),0) ordered FROM corporate_orders o WHERE o.corporate_id=? AND o.status!='cancelled'`).get(id);
    const paid = db.prepare('SELECT COALESCE(SUM(p.amount_cents),0) n FROM corporate_payments p JOIN corporate_orders o ON o.id=p.order_id WHERE o.corporate_id=?').get(id).n;
    const purchased = db.prepare('SELECT COALESCE(SUM(face_value_cents),0) n FROM coins WHERE corporate_id=?').get(id).n;
    const credited = db.prepare("SELECT COALESCE(SUM(t.amount_cents),0) n FROM coin_transactions t JOIN coins c ON c.id=t.coin_id WHERE c.corporate_id=? AND t.kind='credit_added'").get(id).n;
    const redeemed = -db.prepare("SELECT COALESCE(SUM(t.amount_cents),0) n FROM coin_transactions t JOIN coins c ON c.id=t.coin_id WHERE c.corporate_id=? AND t.kind='redeemed'").get(id).n;
    const outstanding = db.prepare(`SELECT COALESCE(SUM(balance_cents),0) n FROM coins WHERE corporate_id=? AND status IN (${HOLDING.map((s) => `'${s}'`).join(',')})`).get(id).n;
    const cc = db.prepare("SELECT COUNT(*) total, SUM(guest_id IS NOT NULL) assigned FROM coins WHERE corporate_id=?").get(id);
    return { ordered_cents: r.ordered, paid_cents: paid, coin_value_cents: purchased, credited_cents: credited, redeemed_cents: redeemed, outstanding_cents: outstanding, coins_allocated: cc.total, coins_assigned: cc.assigned || 0 };
  };

  return {
    // ---------------- COIN VAULT ----------------
    'GET /api/admin/coins': ({ req, url }) => {
      requireUser(req, 'coins.view');
      const w = ['1=1'], a = [];
      const st = url.searchParams.get('status'); if (COIN_STATUSES.includes(st)) { w.push('c.status=?'); a.push(st); }
      const q = trim(url.searchParams.get('q') || '', 60).replace(/[%_]/g, '');
      if (q) { w.push('(c.serial LIKE ? OR g.full_name LIKE ? OR ca.name LIKE ?)'); a.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      const rows = db.prepare(`SELECT c.id,c.serial,c.coin_type,c.status,c.face_value_cents,c.balance_cents,c.expires_at,c.issued_at,c.activated_at, g.full_name holder_name, ca.name corporate_name, b.batch_no FROM coins c LEFT JOIN guests g ON g.id=c.guest_id LEFT JOIN corporate_accounts ca ON ca.id=c.corporate_id LEFT JOIN coin_batches b ON b.id=c.batch_id WHERE ${w.join(' AND ')} ORDER BY c.serial LIMIT 500`).all(...a);
      const by = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM coins GROUP BY status').all().map((r) => [r.status, r.n]));
      const total = Object.values(by).reduce((x, y) => x + y, 0);
      const outstanding = db.prepare(`SELECT COALESCE(SUM(balance_cents),0) n FROM coins WHERE status IN (${HOLDING.map((s) => `'${s}'`).join(',')})`).get().n;
      const g = (...s) => s.reduce((n, k) => n + (by[k] || 0), 0);
      return { rows, stats: { manufactured: total, available: g('in_stock'), issued: g('issued', 'delivered', 'activated', 'partially_redeemed', 'fully_redeemed'), activated: g('activated', 'partially_redeemed', 'fully_redeemed'), redeemed: g('fully_redeemed'), blocked: g('blocked'), outstanding_cents: outstanding, by } };
    },
    'GET /api/admin/coins/export.csv': ({ req, res }) => {
      const u = requireUser(req, 'coins.export');
      const rows = db.prepare(`SELECT c.serial,c.coin_type,c.status,c.face_value_cents,c.balance_cents,g.full_name holder,ca.name corporate,b.batch_no,c.expires_at FROM coins c LEFT JOIN guests g ON g.id=c.guest_id LEFT JOIN corporate_accounts ca ON ca.id=c.corporate_id LEFT JOIN coin_batches b ON b.id=c.batch_id ORDER BY c.serial`).all();
      audit(u, 'export_coins', 'coins', null, 'ok', null, { count: rows.length });
      res.setHeader('Content-Disposition', 'attachment; filename="ts252-coins.csv"');
      const cols = ['serial', 'coin_type', 'status', 'face_value_usd', 'balance_usd', 'holder', 'corporate', 'batch_no', 'expires_at'];
      return { __raw: [cols.join(','), ...rows.map((r) => [r.serial, r.coin_type, r.status, money(r.face_value_cents), money(r.balance_cents), r.holder, r.corporate, r.batch_no, r.expires_at].map(csvCell).join(','))].join('\n'), type: 'text/csv; charset=utf-8' };
    },
    'POST /api/admin/coins/batches': ({ req, body }) => {
      const u = requireUser(req, 'coins.manage');
      const type = body.coin_type || 'vip'; if (!COIN_TYPES.includes(type)) throw bad('Unknown coin type.');
      let serials = Array.isArray(body.serials) ? [...new Set(body.serials.map((s) => String(s).trim().toUpperCase()))].filter(Boolean) : null;
      const prefix = trim(body.prefix || 'TS252', 12).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'TS252';
      if (serials) { if (serials.some((s) => !/^[A-Z0-9-]{3,30}$/.test(s))) throw bad('Serial numbers may use letters, digits and dashes (3–30 characters).'); }
      else {
        const qty = Number(body.quantity); if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw bad('Quantity must be 1–500.');
        const last = db.prepare("SELECT serial FROM coins WHERE serial LIKE ? ORDER BY serial DESC LIMIT 1").get(`${prefix}-%`);
        const start = last ? (Number(last.serial.split('-').pop()) || 0) + 1 : 1;
        serials = Array.from({ length: qty }, (_, i) => `${prefix}-${String(start + i).padStart(4, '0')}`);
      }
      if (serials.length > 500) throw bad('A batch can hold at most 500 coins.');
      const out = tx(db, () => {
        const clash = serials.filter((s) => db.prepare('SELECT 1 FROM coins WHERE serial=?').get(s));
        if (clash.length) throw new ConflictError(`Serial numbers already exist: ${clash.slice(0, 5).join(', ')}`, { clash });
        const now = nowIso(), id = uuid(), batchNo = `B-${String(db.prepare('SELECT COUNT(*)+1 n FROM coin_batches').get().n).padStart(3, '0')}`;
        db.prepare('INSERT INTO coin_batches VALUES (?,?,?,?,?,?,?)').run(id, batchNo, serials.length, type, trim(body.manufactured_on, 10) || null, trim(body.note, 300) || null, now);
        for (const s of serials) { const cid = uuid(); db.prepare('INSERT INTO coins (id,serial,coin_type,batch_id,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(cid, s, type, id, 'in_stock', now, now); event(cid, u, 'created', batchNo); }
        audit(u, 'create_coin_batch', 'coin_batch', id, 'ok', null, { batchNo, count: serials.length, type });
        return { batch_no: batchNo, count: serials.length, first: serials[0], last: serials[serials.length - 1] };
      });
      return out;
    },
    'POST /api/admin/coins/verify': ({ req, body }) => {
      const u = requireUser(req, 'coins.verify');
      if (!limitCode(u.id)) throw new HttpError(429, 'Too many verification attempts. Wait a minute.');
      const c = db.prepare('SELECT * FROM coins WHERE serial=?').get(trim(body.serial, 40).toUpperCase());
      const codeOk = c && body.code ? same(c.activation_hash, hashCode(body.code)) : null;
      if (c) event(c.id, u, 'verified', body.code ? (codeOk ? 'code matched' : 'code mismatch') : 'serial lookup');
      if (!c || (body.code && !codeOk)) return { valid: false, reason: 'No coin matches those details.' };
      const full = coinRow(c.id);
      return { valid: true, redeemable: REDEEMABLE.includes(c.status), coin: { id: c.id, serial: c.serial, status: c.status, balance_cents: c.balance_cents, holder_name: full.holder_name, corporate_name: full.corporate_name, expires_at: c.expires_at } };
    },
    'GET /api/admin/coins/:id': ({ req, params }) => {
      requireUser(req, 'coins.view');
      const c = coinRow(getCoin(params.id).id);
      const { activation_hash, ...coin } = c;
      return { coin, transactions: db.prepare('SELECT at,kind,amount_cents,balance_after_cents,note,reservation_id FROM coin_transactions WHERE coin_id=? ORDER BY at, rowid').all(c.id),
        events: db.prepare('SELECT e.at,e.kind,e.note,u.name by_name FROM coin_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.coin_id=? ORDER BY e.at, e.rowid').all(c.id) };
    },
    'POST /api/admin/coins/:id/assign': ({ req, params, body }) => {
      const u = requireUser(req, 'coins.manage');
      const out = tx(db, () => {
        const c = getCoin(params.id), now = nowIso();
        if (!['in_stock', 'reserved'].includes(c.status)) throw bad('Only in-stock or reserved coins can be assigned.');
        let corp = c.corporate_id, mem = null, guestId;
        if (body.membership_id) { mem = db.prepare('SELECT * FROM memberships WHERE id=?').get(body.membership_id); if (!mem) throw notFound('Membership'); if (mem.coin_id) throw bad('That membership already has a coin.'); guestId = mem.guest_id; }
        else guestId = guestFor(body.guest_name, body.email, body.phone, c.corporate_id ? 'corporate' : 'vip', now);
        if (c.status === 'in_stock' && body.corporate_id) { if (!db.prepare('SELECT 1 FROM corporate_accounts WHERE id=?').get(body.corporate_id)) throw notFound('Corporate account'); corp = body.corporate_id; }
        let face = c.face_value_cents;
        if (c.status === 'in_stock' && body.face_value_cents) { face = cents(body.face_value_cents, 'Face value'); db.prepare('UPDATE coins SET face_value_cents=? WHERE id=?').run(face, c.id); ledger({ ...c, balance_cents: c.balance_cents }, u, 'credit_added', face, { note: 'Issued value' }); }
        const code = newCode();
        db.prepare('UPDATE coins SET status=?, guest_id=?, corporate_id=?, membership_id=?, activation_hash=?, issued_at=?, updated_at=? WHERE id=?').run('issued', guestId, corp, mem?.id ?? null, hashCode(code), now, now, c.id);
        if (mem) db.prepare('UPDATE memberships SET coin_id=?, updated_at=? WHERE id=?').run(c.id, now, mem.id);
        event(c.id, u, 'assigned', null);
        audit(u, 'assign_coin', 'coin', c.id, 'ok', { status: c.status }, { guestId, corp, face });
        return { activation_code: code, coin: pub(coinRow(c.id)) };
      });
      return { ...out, notice: 'Show this activation code to the holder now. It cannot be shown again.' };
    },
    'POST /api/admin/coins/:id/deliver': ({ req, params }) => {
      const u = requireUser(req, 'coins.manage');
      tx(db, () => { const c = getCoin(params.id); if (c.status !== 'issued') throw bad('Only issued coins can be marked delivered.'); setStatus(c.id, 'delivered'); event(c.id, u, 'delivered'); audit(u, 'deliver_coin', 'coin', c.id, 'ok'); });
      return { ok: true };
    },
    'POST /api/admin/coins/:id/activate': ({ req, params, body }) => {
      const u = requireUser(req, 'coins.manage');
      if (!limitCode(u.id)) throw new HttpError(429, 'Too many attempts. Wait a minute.');
      tx(db, () => {
        const c = getCoin(params.id);
        if (!['issued', 'delivered'].includes(c.status)) throw bad('Only issued or delivered coins can be activated.');
        if (!same(c.activation_hash, hashCode(body.code))) { event(c.id, u, 'activation_failed'); audit(u, 'activate_coin', 'coin', c.id, 'failed'); throw bad('That activation code does not match.'); }
        const now = nowIso();
        db.prepare('UPDATE coins SET status=?, activated_at=?, updated_at=? WHERE id=?').run('activated', now, now, c.id);
        if (c.membership_id) db.prepare("UPDATE memberships SET status='active', activation_date=COALESCE(activation_date,?), updated_at=? WHERE id=? AND status IN ('draft','invited','pending_activation')").run(now, now, c.membership_id);
        event(c.id, u, 'activated'); audit(u, 'activate_coin', 'coin', c.id, 'ok');
      });
      return { ok: true };
    },
    'POST /api/admin/coins/:id/redeem': ({ req, params, body }) => {
      const u = requireUser(req, 'coins.redeem');
      const amount = cents(body.amount_cents, 'Amount');
      const key = trim(body.idempotency_key, 80) || null;
      return tx(db, () => {
        if (key) {
          const prior = db.prepare('SELECT * FROM coin_transactions WHERE idempotency_key=?').get(key);
          if (prior) { if (prior.coin_id !== params.id || prior.amount_cents !== -amount) throw new ConflictError('That idempotency key was already used for a different redemption.'); return { ok: true, duplicate: true, balance_cents: prior.balance_after_cents }; }
        }
        const c = getCoin(params.id);
        if (!REDEEMABLE.includes(c.status)) throw new ConflictError(`This coin is ${c.status.replace(/_/g, ' ')} and cannot be redeemed.`, { status: c.status });
        if (c.expires_at && c.expires_at < nowIso().slice(0, 10)) throw new ConflictError('This coin has expired.');
        let rid = null;
        if (body.reservation_id) { rid = db.prepare('SELECT id FROM reservations WHERE id=?').get(body.reservation_id)?.id; if (!rid) throw notFound('Reservation'); }
        const after = ledger(c, u, 'redeemed', -amount, { reservationId: rid, key, note: trim(body.note, 200) || null });
        setStatus(c.id, after === 0 ? 'fully_redeemed' : 'partially_redeemed');
        event(c.id, u, 'redeemed', `$${money(amount)}`); audit(u, 'redeem_coin', 'coin', c.id, 'ok', { balance: c.balance_cents }, { balance: after });
        return { ok: true, duplicate: false, balance_cents: after };
      });
    },
    'POST /api/admin/coins/:id/credit': ({ req, params, body }) => {
      const u = requireUser(req, 'coins.credit');
      const amount = cents(body.amount_cents, 'Amount'), note = trim(body.note, 200);
      if (!note) throw bad('A reason is required for added credit.');
      return tx(db, () => {
        const c = getCoin(params.id);
        if (!['issued', 'delivered', 'activated', 'partially_redeemed', 'fully_redeemed'].includes(c.status)) throw bad('Credit can only be added to issued or activated coins.');
        const after = ledger(c, u, 'credit_added', amount, { note });
        if (c.status === 'fully_redeemed') setStatus(c.id, 'partially_redeemed');
        event(c.id, u, 'credit_added', `$${money(amount)} · ${note}`); audit(u, 'add_coin_credit', 'coin', c.id, 'ok', { balance: c.balance_cents }, { balance: after });
        return { ok: true, balance_cents: after };
      });
    },
    'POST /api/admin/coins/:id/status': ({ req, params, body }) => {
      const u = requireUser(req, 'coins.manage');
      if (!['blocked', 'lost', 'retired'].includes(body.status)) throw bad('Status must be blocked, lost or retired.');
      tx(db, () => {
        const c = getCoin(params.id);
        if (['replaced', 'retired', 'lost'].includes(c.status)) throw bad('This coin is already closed.');
        db.prepare('UPDATE coins SET status=?, status_before_block=?, updated_at=? WHERE id=?').run(body.status, body.status === 'blocked' ? c.status : c.status_before_block, nowIso(), c.id);
        event(c.id, u, body.status, trim(body.reason, 200) || null); audit(u, `coin_${body.status}`, 'coin', c.id, 'ok', { status: c.status }, { status: body.status });
      });
      return { ok: true };
    },
    'POST /api/admin/coins/:id/unblock': ({ req, params }) => {
      const u = requireUser(req, 'coins.manage');
      tx(db, () => { const c = getCoin(params.id); if (c.status !== 'blocked') throw bad('This coin is not blocked.'); setStatus(c.id, c.status_before_block || 'issued'); event(c.id, u, 'unblocked'); audit(u, 'coin_unblocked', 'coin', c.id, 'ok'); });
      return { ok: true };
    },
    'POST /api/admin/coins/:id/replace': ({ req, params, body }) => {
      const u = requireUser(req, 'coins.manage');
      return tx(db, () => {
        const old = getCoin(params.id);
        if (!['issued', 'delivered', 'activated', 'partially_redeemed', 'blocked', 'lost'].includes(old.status)) throw bad('This coin cannot be replaced.');
        const nu = db.prepare('SELECT * FROM coins WHERE serial=?').get(trim(body.new_serial, 40).toUpperCase());
        if (!nu || nu.status !== 'in_stock') throw bad('The replacement must be an in-stock coin (choose its serial).');
        const now = nowIso(), code = newCode(), bal = old.balance_cents;
        db.prepare('UPDATE coins SET status=?, guest_id=?, corporate_id=?, order_id=?, membership_id=?, face_value_cents=?, expires_at=?, activation_hash=?, issued_at=?, updated_at=? WHERE id=?').run('issued', old.guest_id, old.corporate_id, old.order_id, old.membership_id, old.face_value_cents, old.expires_at, hashCode(code), now, now, nu.id);
        if (bal > 0) { ledger(old, u, 'transferred_out', -bal, { note: `to ${nu.serial}` }); ledger({ ...nu, balance_cents: 0 }, u, 'transferred_in', bal, { note: `from ${old.serial}` }); }
        db.prepare('UPDATE coins SET status=?, replaced_by=?, updated_at=? WHERE id=?').run('replaced', nu.id, now, old.id);
        if (old.membership_id) db.prepare('UPDATE memberships SET coin_id=?, updated_at=? WHERE id=?').run(nu.id, now, old.membership_id);
        event(old.id, u, 'replaced', `by ${nu.serial}`); event(nu.id, u, 'replacement_for', old.serial);
        audit(u, 'replace_coin', 'coin', old.id, 'ok', { serial: old.serial }, { serial: nu.serial, moved_cents: bal });
        return { ok: true, new_coin_id: nu.id, activation_code: code, notice: 'The replacement must be activated with this code. It cannot be shown again.' };
      });
    },

    // ---------------- CORPORATE ----------------
    'GET /api/admin/corporate': ({ req }) => {
      requireUser(req, 'corporate.view');
      const rows = db.prepare('SELECT * FROM corporate_accounts ORDER BY created_at DESC').all().map((a) => ({ ...a, ...corpSummary(a.id) }));
      return { rows, packages: db.prepare('SELECT * FROM corporate_packages ORDER BY created_at DESC').all() };
    },
    'POST /api/admin/corporate': ({ req, body }) => {
      const u = requireUser(req, 'corporate.edit');
      const name = trim(body.name, 160); if (name.length < 2) throw bad('Enter the company name.');
      const id = uuid(), now = nowIso();
      db.prepare('INSERT INTO corporate_accounts (id,corp_no,name,industry,address,billing_address,contact_name,contact_title,contact_email,contact_phone,account_manager,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, seq('corporate_accounts', 'id', 'TS252-C-'), name, trim(body.industry, 80) || null, trim(body.address, 300) || null, trim(body.billing_address, 300) || null, trim(body.contact_name, 120) || null, trim(body.contact_title, 80) || null, trim(body.contact_email, 254).toLowerCase() || null, trim(body.contact_phone, 30) || null, trim(body.account_manager, 80) || null, 'active', now, now);
      audit(u, 'create_corporate', 'corporate', id, 'ok', null, { name });
      return { id };
    },
    'GET /api/admin/corporate/packages': ({ req }) => { requireUser(req, 'corporate.view'); return { packages: db.prepare('SELECT * FROM corporate_packages ORDER BY created_at DESC').all() }; },
    'POST /api/admin/corporate/packages': ({ req, body }) => {
      const u = requireUser(req, 'corporate.edit');
      const name = trim(body.name, 80); if (!name) throw bad('Name the package.');
      const qty = Number(body.coins_qty); if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw bad('Coins must be 1–500.');
      const face = cents(body.face_value_cents, 'Coin value', { min: 0 }), price = cents(body.price_cents, 'Package price', { min: 0 });
      const id = uuid();
      db.prepare('INSERT INTO corporate_packages VALUES (?,?,?,?,?,?,?,?,?,?,1,?)').run(id, name, qty, face, price, body.validity_days ? Number(body.validity_days) : null, body.transferable ? 1 : 0, body.partial_redemption === false ? 0 : 1, body.max_group_size ? Number(body.max_group_size) : null, trim(body.terms, 1000) || null, nowIso());
      audit(u, 'create_package', 'package', id, 'ok', null, { name, qty, face, price });
      return { id };
    },
    'GET /api/admin/corporate/:id': ({ req, params }) => {
      requireUser(req, 'corporate.view');
      const a = db.prepare('SELECT * FROM corporate_accounts WHERE id=?').get(params.id); if (!a) throw notFound('Corporate account');
      const orders = db.prepare('SELECT * FROM corporate_orders WHERE corporate_id=? ORDER BY created_at DESC').all(a.id).map((o) => ({ ...o, paid_cents: db.prepare('SELECT COALESCE(SUM(amount_cents),0) n FROM corporate_payments WHERE order_id=?').get(o.id).n }));
      const coins = db.prepare('SELECT c.id,c.serial,c.status,c.face_value_cents,c.balance_cents,c.expires_at,g.full_name holder_name FROM coins c LEFT JOIN guests g ON g.id=c.guest_id WHERE c.corporate_id=? ORDER BY c.serial').all(a.id);
      return { account: a, summary: corpSummary(a.id), orders, coins };
    },
    'PATCH /api/admin/corporate/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'corporate.edit');
      const a = db.prepare('SELECT * FROM corporate_accounts WHERE id=?').get(params.id); if (!a) throw notFound('Corporate account');
      const n = { ...a }; for (const [k, m] of [['name', 160], ['industry', 80], ['address', 300], ['billing_address', 300], ['contact_name', 120], ['contact_title', 80], ['contact_email', 254], ['contact_phone', 30], ['account_manager', 80]]) if (body[k] !== undefined) n[k] = trim(body[k], m) || null;
      if (body.status && ['active', 'suspended', 'closed'].includes(body.status)) n.status = body.status;
      if (!n.name) throw bad('Company name is required.');
      db.prepare('UPDATE corporate_accounts SET name=?,industry=?,address=?,billing_address=?,contact_name=?,contact_title=?,contact_email=?,contact_phone=?,account_manager=?,status=?,updated_at=? WHERE id=?').run(n.name, n.industry, n.address, n.billing_address, n.contact_name, n.contact_title, n.contact_email, n.contact_phone, n.account_manager, n.status, nowIso(), a.id);
      audit(u, 'edit_corporate', 'corporate', a.id, 'ok', { status: a.status }, { status: n.status });
      return { ok: true };
    },
    'POST /api/admin/corporate/:id/orders': ({ req, params, body }) => {
      const u = requireUser(req, 'corporate.edit');
      const a = db.prepare('SELECT * FROM corporate_accounts WHERE id=?').get(params.id); if (!a) throw notFound('Corporate account');
      if (a.status !== 'active') throw bad('This account is not active.');
      let p;
      if (body.package_id) { const k = db.prepare('SELECT * FROM corporate_packages WHERE id=? AND active=1').get(body.package_id); if (!k) throw notFound('Package'); p = { name: k.name, qty: k.coins_qty, face: k.face_value_cents, price: k.price_cents, days: k.validity_days }; }
      else { const qty = Number(body.coins_qty); if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw bad('Coins must be 1–500.'); p = { name: trim(body.name, 80) || 'Custom package', qty, face: cents(body.face_value_cents, 'Coin value', { min: 0 }), price: cents(body.price_cents, 'Price', { min: 0 }), days: body.validity_days ? Number(body.validity_days) : null }; }
      const id = uuid(), now = nowIso();
      db.prepare("INSERT INTO corporate_orders (id,order_no,corporate_id,package_name,coins_qty,face_value_cents,price_cents,validity_days,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'draft',?,?,?)").run(id, seq('corporate_orders', 'id', 'ORD-'), a.id, p.name, p.qty, p.face, p.price, p.days, u.id, now, now);
      audit(u, 'create_order', 'order', id, 'ok', null, p);
      return { id };
    },
    'POST /api/admin/corporate/orders/:id/invoice': ({ req, params }) => {
      const u = requireUser(req, 'corporate.view');
      // Corporate managers and finance can both issue invoices.
      if (!can(u.role, 'corporate.edit') && !can(u.role, 'corporate.payment')) throw new HttpError(403, 'You do not have permission to do that');
      tx(db, () => {
        const o = db.prepare('SELECT * FROM corporate_orders WHERE id=?').get(params.id); if (!o) throw notFound('Order');
        if (o.status !== 'draft') throw bad('Only draft orders can be invoiced.');
        const no = `INV-${new Date().getUTCFullYear()}-${String(db.prepare("SELECT COUNT(*)+1 n FROM corporate_orders WHERE invoice_no IS NOT NULL").get().n).padStart(4, '0')}`;
        db.prepare("UPDATE corporate_orders SET status='invoiced', invoice_no=?, updated_at=? WHERE id=?").run(no, nowIso(), o.id);
        audit(u, 'invoice_order', 'order', o.id, 'ok', null, { invoice_no: no });
      });
      return { ok: true };
    },
    'POST /api/admin/corporate/orders/:id/payment': ({ req, params, body }) => {
      const u = requireUser(req, 'corporate.payment');
      const amount = cents(body.amount_cents, 'Amount');
      tx(db, () => {
        const o = db.prepare('SELECT * FROM corporate_orders WHERE id=?').get(params.id); if (!o) throw notFound('Order');
        if (!['invoiced', 'paid'].includes(o.status) || o.status === 'paid') throw bad('Payments can be recorded against invoiced, unpaid orders only.');
        const paid = db.prepare('SELECT COALESCE(SUM(amount_cents),0) n FROM corporate_payments WHERE order_id=?').get(o.id).n;
        if (paid + amount > o.price_cents) throw bad(`That exceeds the amount due ($${money(o.price_cents - paid)} remaining).`);
        db.prepare('INSERT INTO corporate_payments VALUES (?,?,?,?,?,?,?)').run(uuid(), o.id, amount, trim(body.method, 30) || 'manual', trim(body.reference, 80) || null, u.id, nowIso());
        if (paid + amount === o.price_cents) db.prepare("UPDATE corporate_orders SET status='paid', updated_at=? WHERE id=?").run(nowIso(), o.id);
        audit(u, 'record_payment', 'order', o.id, 'ok', null, { amount_cents: amount });
      });
      return { ok: true };
    },
    'POST /api/admin/corporate/orders/:id/allocate': ({ req, params }) => {
      const u = requireUser(req, 'coins.manage');
      return tx(db, () => {
        const o = db.prepare('SELECT * FROM corporate_orders WHERE id=?').get(params.id); if (!o) throw notFound('Order');
        if (o.allocated) throw new ConflictError('Coins were already allocated for this order.');
        if (!(o.status === 'paid' || (o.status === 'invoiced' && o.price_cents === 0))) throw bad('Record full payment before allocating coins.');
        const stock = db.prepare("SELECT * FROM coins WHERE status='in_stock' ORDER BY serial LIMIT ?").all(o.coins_qty);
        if (stock.length < o.coins_qty) throw new ConflictError(`Only ${stock.length} coins are in stock; ${o.coins_qty} are needed. Create or import a batch first.`, { short: o.coins_qty - stock.length });
        const now = nowIso(), exp = o.validity_days ? new Date(Date.now() + o.validity_days * 86400_000).toISOString().slice(0, 10) : null;
        for (const c of stock) {
          db.prepare("UPDATE coins SET status='reserved', coin_type='corporate', corporate_id=?, order_id=?, face_value_cents=?, expires_at=?, updated_at=? WHERE id=?").run(o.corporate_id, o.id, o.face_value_cents, exp, now, c.id);
          if (o.face_value_cents > 0) ledger({ ...c, balance_cents: 0 }, u, 'credit_added', o.face_value_cents, { note: `Order ${o.order_no}` });
          event(c.id, u, 'allocated', o.order_no);
        }
        db.prepare('UPDATE corporate_orders SET allocated=1, updated_at=? WHERE id=?').run(now, o.id);
        audit(u, 'allocate_coins', 'order', o.id, 'ok', null, { count: stock.length });
        return { ok: true, allocated: stock.length };
      });
    },
    'GET /api/admin/corporate/:id/statement.csv': ({ req, params, res }) => {
      const u = requireUser(req, 'corporate.view');
      const a = db.prepare('SELECT * FROM corporate_accounts WHERE id=?').get(params.id); if (!a) throw notFound('Corporate account');
      const rows = db.prepare('SELECT t.at,c.serial,t.kind,t.amount_cents,t.balance_after_cents,t.note FROM coin_transactions t JOIN coins c ON c.id=t.coin_id WHERE c.corporate_id=? ORDER BY t.at, t.rowid').all(a.id);
      audit(u, 'export_statement', 'corporate', a.id, 'ok', null, { rows: rows.length });
      res.setHeader('Content-Disposition', `attachment; filename="${a.corp_no}-statement.csv"`);
      const cols = ['date', 'coin', 'type', 'amount_usd', 'coin_balance_usd', 'note'];
      return { __raw: [cols.join(','), ...rows.map((r) => [r.at, r.serial, r.kind, money(r.amount_cents), money(r.balance_after_cents), r.note].map(csvCell).join(','))].join('\n'), type: 'text/csv; charset=utf-8' };
    },

    // ---------------- VIP ----------------
    'GET /api/admin/vip': ({ req }) => {
      requireUser(req, 'vip.view');
      return { rows: db.prepare('SELECT m.*, g.full_name, g.email, g.phone, c.serial coin_serial FROM memberships m JOIN guests g ON g.id=m.guest_id LEFT JOIN coins c ON c.id=m.coin_id ORDER BY m.created_at DESC').all().map(({ activation_hash, ...m }) => ({ ...m, privileges: JSON.parse(m.privileges) })), privileges: PRIVILEGES, statuses: VIP_STATUSES };
    },
    'POST /api/admin/vip': ({ req, body }) => {
      const u = requireUser(req, 'vip.edit');
      return tx(db, () => {
        const now = nowIso(), gid = guestFor(body.guest_name, body.email, body.phone, 'vip', now);
        if (db.prepare("SELECT 1 FROM memberships WHERE guest_id=? AND status NOT IN ('revoked','expired')").get(gid)) throw new ConflictError('This guest already has a membership.');
        const priv = (Array.isArray(body.privileges) ? body.privileges : []).filter((p) => PRIVILEGES.includes(p));
        const id = uuid(), no = `TS252-V-${String(db.prepare('SELECT COUNT(*)+1 n FROM memberships').get().n).padStart(4, '0')}`;
        db.prepare("INSERT INTO memberships (id,membership_no,guest_id,status,invited_by,relationship_manager,guest_allowance,privileges,benefits,instructions,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(id, no, gid, 'draft', trim(body.invited_by, 80) || null, trim(body.relationship_manager, 80) || null, Math.max(0, Math.min(20, Number(body.guest_allowance) || 0)), JSON.stringify(priv), trim(body.benefits, 500) || null, trim(body.instructions, 500) || null, now, now);
        audit(u, 'create_vip', 'membership', id, 'ok', null, { no });
        return { id, membership_no: no };
      });
    },
    'PATCH /api/admin/vip/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'vip.edit');
      tx(db, () => {
        const m = db.prepare('SELECT * FROM memberships WHERE id=?').get(params.id); if (!m) throw notFound('Membership');
        if (m.status === 'revoked') throw bad('A revoked membership cannot be changed.');
        let status = m.status;
        if (body.status !== undefined) {
          if (!['suspended', 'active', 'expired', 'revoked'].includes(body.status)) throw bad('Use Invite to send an activation link; other statuses are suspended, active, expired or revoked.');
          if (body.status === 'active' && !['suspended'].includes(m.status)) throw bad('Memberships become active through the activation link or coin activation. You can reinstate a suspended one.');
          status = body.status;
        }
        const priv = Array.isArray(body.privileges) ? JSON.stringify(body.privileges.filter((p) => PRIVILEGES.includes(p))) : m.privileges;
        db.prepare('UPDATE memberships SET status=?, privileges=?, invited_by=?, relationship_manager=?, guest_allowance=?, benefits=?, instructions=?, updated_at=? WHERE id=?').run(status, priv, body.invited_by !== undefined ? trim(body.invited_by, 80) || null : m.invited_by, body.relationship_manager !== undefined ? trim(body.relationship_manager, 80) || null : m.relationship_manager, body.guest_allowance !== undefined ? Math.max(0, Math.min(20, Number(body.guest_allowance) || 0)) : m.guest_allowance, body.benefits !== undefined ? trim(body.benefits, 500) || null : m.benefits, body.instructions !== undefined ? trim(body.instructions, 500) || null : m.instructions, nowIso(), m.id);
        audit(u, 'edit_vip', 'membership', m.id, 'ok', { status: m.status }, { status });
      });
      return { ok: true };
    },
    'POST /api/admin/vip/:id/invite': ({ req, params, body }) => {
      const u = requireUser(req, 'vip.edit');
      const token = newToken();
      tx(db, () => {
        const m = db.prepare('SELECT * FROM memberships WHERE id=?').get(params.id); if (!m) throw notFound('Membership');
        if (!['draft', 'invited', 'pending_activation'].includes(m.status)) throw bad('Only draft or invited memberships can be sent an activation link.');
        db.prepare("UPDATE memberships SET status='invited', activation_hash=?, activation_expires_at=?, updated_at=? WHERE id=?").run(sha256(token), new Date(Date.now() + 7 * 86400_000).toISOString(), nowIso(), m.id);
        audit(u, 'invite_vip', 'membership', m.id, 'ok');
      });
      return { link_path: `/vip/activate?token=${token}`, expires_in_days: 7, notice: 'Share this one-time link with the guest. It is shown only once and expires in 7 days. Email delivery is not connected yet.' };
    },
    'POST /api/public/vip/activate': ({ req, body }) => {
      const token = String(body.token || '');
      if (!limitCode(`pub:${req.socket?.remoteAddress}`)) throw new HttpError(429, 'Too many attempts. Please wait a minute.');
      const out = tx(db, () => {
        const m = token ? db.prepare('SELECT * FROM memberships WHERE activation_hash=?').get(sha256(token)) : null;
        if (!m || m.status !== 'invited' || !m.activation_expires_at || m.activation_expires_at < nowIso()) throw bad('This activation link is invalid or has expired. Please contact TS252.');
        const now = nowIso();
        db.prepare("UPDATE memberships SET status='active', activation_date=?, activation_hash=NULL, activation_expires_at=NULL, updated_at=? WHERE id=?").run(now, now, m.id);
        db.prepare('INSERT INTO audit_logs VALUES (?,?,?,?,?,?,?,?,?,?)').run(uuid(), now, null, 'public', 'activate_vip', 'membership', m.id, 'ok', null, null);
        return m.membership_no;
      });
      return { ok: true, membership_no: out };
    },
  };
}
