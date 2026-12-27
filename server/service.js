// Floor service: waiter, kitchen, menu, concierge and the five-chapter journey.
import { tx } from './db.js';
import { uuid, nowIso } from './security.js';
import { nyToday, nyNowMin, hhmm, venueTools, nextCode, confirmCode, ConflictError, ACTIVE } from './core.js';
import { notify, list, one, sum, applyLedger, coinEvent, nextNo } from './shared.js';

export const CHAPTERS = ['Flight and Landing', 'Kerala Local Bus Ride', 'Bus Stop', 'Alleppey Boat Ride', 'Toddy Shop Arrival'];
export const JOURNEY_MS = 240_000, BATCH_CAP = 4;
const BILLABLE = "('sent','accepted','preparing','ready','served')";

export function orderTotals(db, o) {
  const subtotal = sum(db, `SELECT COALESCE(SUM(price_cents*qty),0) n FROM order_items WHERE order_id=? AND status IN ${BILLABLE}`, o.id);
  const discount = Math.min(o.discount_cents, subtotal);
  return { subtotal_cents: subtotal, discount_cents: discount, credit_cents: o.credit_cents, paid_cents: o.paid_cents, due_cents: Math.max(0, subtotal - discount - o.credit_cents - o.paid_cents) };
}

export function serviceRoutes({ db, requireUser, audit, HttpError, trim }) {
  const bad = (m) => new HttpError(400, m);
  const nf = (w) => new HttpError(404, `${w} not found`);
  const openOrder = (tableId) => one(db, "SELECT * FROM orders WHERE table_id=? AND status='open'", tableId);
  const getOrder = (id) => { const o = one(db, 'SELECT * FROM orders WHERE id=?', id); if (!o) throw nf('Order'); return o; };
  const openGuard = (o) => { if (o.status !== 'open') throw new ConflictError('This order is closed.'); return o; };
  const history = (r, to, userId, note) => { db.prepare('UPDATE reservations SET status=?, updated_at=? WHERE id=?').run(to, nowIso(), r.id); db.prepare('INSERT INTO reservation_status_history VALUES (?,?,?,?,?,?,?)').run(uuid(), r.id, nowIso(), userId ?? null, r.status, to, note ?? null); };
  const getRes = (id) => { const r = one(db, 'SELECT * FROM reservations WHERE id=?', id); if (!r) throw nf('Reservation'); return r; };

  function seat(r, tableId, userId) {
    const t = one(db, 'SELECT * FROM seating_tables WHERE id=? AND active=1', tableId);
    if (!t) throw bad('Choose a table.');
    if (!['arrived', 'waiting', 'in_experience', 'seated'].includes(r.status)) throw new ConflictError('The guest must be checked in before seating.');
    if (r.party_size > t.seats) throw bad(`${t.label} seats ${t.seats}.`);
    const other = one(db, "SELECT reference FROM reservations WHERE table_id=? AND status='seated' AND service_date=? AND id!=?", t.id, r.service_date, r.id);
    if (other || (openOrder(t.id) && openOrder(t.id).reservation_id !== r.id)) throw new ConflictError(`${t.label} is occupied.`);
    db.prepare('UPDATE reservations SET table_id=?, table_label=? WHERE id=?').run(t.id, t.label, r.id);
    db.prepare('UPDATE seating_tables SET state=NULL WHERE id=?').run(t.id);
    if (r.status !== 'seated') history(r, 'seated', userId, t.label);
    notify(db, t.waiter_id || 'role:waiter', `Guests seated at ${t.label}`, `${r.guest_name}, party of ${r.party_size}`);
  }

  function floor() {
    const today = nyToday();
    return list(db, 'SELECT t.*, u.name waiter_name FROM seating_tables t LEFT JOIN users u ON u.id=t.waiter_id WHERE t.active=1 ORDER BY t.label').map((t) => {
      const o = openOrder(t.id);
      const res = one(db, "SELECT id, guest_name, party_size, start_min, status, customer_category, pool, arrived_at, special_requests, guest_id FROM reservations WHERE table_id=? AND service_date=? AND status IN ('seated','confirmed','reconfirmed','arrived','waiting','in_experience') ORDER BY status='seated' DESC, start_min LIMIT 1", t.id, today);
      const items = o ? list(db, 'SELECT status FROM order_items WHERE order_id=?', o.id).map((i) => i.status) : [];
      let status = 'available';
      if (o) status = o.bill_requested_at ? (orderTotals(db, o).due_cents ? 'bill requested' : 'payment pending') : items.includes('ready') ? 'ready' : items.some((s) => ['sent', 'accepted', 'preparing'].includes(s)) ? 'preparing' : items.includes('served') ? 'served' : 'ordering';
      else if (res?.status === 'seated') status = 'seated';
      else if (res) status = 'reserved';
      else if (t.state) status = t.state;
      const diet = res?.guest_id ? one(db, 'SELECT preferences p FROM guests WHERE id=?', res.guest_id)?.p : null;
      return { id: t.id, label: t.label, seats: t.seats, zone: t.zone, waiter_id: t.waiter_id, waiter_name: t.waiter_name, status,
        guests: res?.party_size || 0, guest_name: res?.guest_name?.split(' ')[0] || null, category: res ? res.customer_category || res.pool : null, arrival: res?.arrived_at || (res ? hhmm(res.start_min) : null),
        dietary: diet || null, requests_note: res?.special_requests || null, order_id: o?.id || null, order_value_cents: o ? orderTotals(db, o).subtotal_cents : 0,
        pending: list(db, "SELECT id, body FROM service_requests WHERE table_id=? AND status='open'", t.id) };
    });
  }

  const menu = (all) => list(db, `SELECT * FROM menu_categories ${all ? '' : 'WHERE active=1'} ORDER BY position, name`).map((c) => ({ ...c, items: list(db, `SELECT * FROM menu_items WHERE category_id=? ${all ? '' : 'AND published=1 AND archived=0'} ORDER BY name`, c.id).map((i) => ({ ...i, modifiers: JSON.parse(i.modifiers) })) }));

  const orderView = (o) => {
    const t = one(db, 'SELECT label FROM seating_tables WHERE id=?', o.table_id);
    const r = o.reservation_id ? one(db, 'SELECT guest_id, guest_name, party_size FROM reservations WHERE id=?', o.reservation_id) : null;
    // Only the seated guest's own usable coins are offered.
    const coins = r?.guest_id ? list(db, "SELECT id, serial, balance_cents FROM coins WHERE guest_id=? AND status IN ('activated','partially_redeemed') AND balance_cents>0 AND (expires_at IS NULL OR expires_at>=?)", r.guest_id, nyToday()) : [];
    return { order: { ...o, table_label: t.label, guest_name: r?.guest_name || null, ...orderTotals(db, o) }, items: list(db, 'SELECT * FROM order_items WHERE order_id=? ORDER BY rowid', o.id), coins,
      discount_pending: Boolean(one(db, "SELECT 1 x FROM approvals WHERE kind='discount' AND subject_id=? AND status='pending'", o.id)) };
  };

  function elapsed(b) { return b.elapsed_ms + (b.running_since ? Date.now() - Date.parse(b.running_since) : 0); }
  const batchGuests = (id) => list(db, 'SELECT id, guest_name, party_size, status, table_label, reference FROM reservations WHERE batch_id=?', id);

  function arrivals(date) {
    return list(db, `SELECT r.id, r.reference, r.guest_name, r.party_size, r.start_min, r.status, r.pool, r.customer_category, r.payment_status, r.table_label, r.host, r.batch_id, r.arrived_at, r.escorted, r.garment, r.companions, r.special_requests, r.org_id, r.guest_id, o.name org_name,
      (SELECT membership_no FROM memberships m WHERE m.guest_id=r.guest_id AND m.status='active') membership_no FROM reservations r LEFT JOIN corporate_accounts o ON o.id=r.org_id WHERE r.service_date=? AND r.status NOT IN ('cancelled','rescheduled') ORDER BY r.start_min, r.guest_name`, date)
      .map((r) => ({ ...r, time: hhmm(r.start_min), type: r.membership_no ? 'VIP' : r.org_id || r.customer_category === 'corporate' ? 'Corporate' : 'Public' }));
  }

  return {
    // ----- waiter -----
    'GET /api/service/floor': ({ req }) => {
      const u = requireUser(req, 'service.use');
      const tables = floor(), mine = tables.filter((t) => t.waiter_id === u.id);
      const orders = list(db, "SELECT o.*, t.label table_label FROM orders o JOIN seating_tables t ON t.id=o.table_id WHERE o.status='open' ORDER BY o.created_at").map((o) => ({ ...o, ...orderTotals(db, o), items: list(db, 'SELECT id, name, qty, status FROM order_items WHERE order_id=?', o.id) }));
      const today = new Date(Date.now() - 24 * 3600_000).toISOString();
      const mineOrders = orders.filter((o) => o.waiter_id === u.id);
      return { me: u.id, tables, orders, menu: menu(false),
        shift: { assigned: mine.length, occupied: mine.filter((t) => !['available', 'reserved', 'cleaning'].includes(t.status)).length, active_orders: mineOrders.length,
          pending: mineOrders.filter((o) => o.items.some((i) => ['sent', 'accepted', 'preparing'].includes(i.status))).length, ready: mineOrders.reduce((s, o) => s + o.items.filter((i) => i.status === 'ready').length, 0),
          completed: sum(db, "SELECT COUNT(*) n FROM orders WHERE waiter_id=? AND status='closed' AND closed_at>=?", u.id, today), pending_bills: mineOrders.filter((o) => o.bill_requested_at).length,
          service_cents: sum(db, "SELECT COALESCE(SUM(p.amount_cents),0) n FROM payments p JOIN orders o ON o.id=p.order_id WHERE o.waiter_id=? AND p.status='succeeded' AND p.at>=?", u.id, today),
          tips_cents: sum(db, "SELECT COALESCE(SUM(tip_cents),0) n FROM orders WHERE waiter_id=? AND closed_at>=?", u.id, today), requests: mine.reduce((s, t) => s + t.pending.length, 0) } };
    },
    'POST /api/service/orders': ({ req, body }) => {
      const u = requireUser(req, 'service.use');
      return tx(db, () => {
        const t = one(db, 'SELECT * FROM seating_tables WHERE id=? AND active=1', body.table_id); if (!t) throw nf('Table');
        const have = openOrder(t.id); if (have) return { id: have.id };
        const r = one(db, "SELECT id FROM reservations WHERE table_id=? AND service_date=? AND status='seated'", t.id, nyToday());
        const id = uuid();
        db.prepare('INSERT INTO orders (id,order_no,table_id,reservation_id,waiter_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(id, nextNo(db, 'orders', 'order_no', 'K-'), t.id, r?.id ?? null, u.id, nowIso(), nowIso());
        db.prepare('UPDATE seating_tables SET state=NULL WHERE id=?').run(t.id);
        audit(u, 'open_order', 'order', id, 'ok');
        return { id };
      });
    },
    'GET /api/service/orders/:id': ({ req, params }) => { requireUser(req, 'service.use'); return orderView(getOrder(params.id)); },
    'POST /api/service/orders/:id/items': ({ req, params, body }) => {
      requireUser(req, 'service.use');
      return tx(db, () => {
        const o = openGuard(getOrder(params.id));
        const i = one(db, 'SELECT i.*, c.station FROM menu_items i JOIN menu_categories c ON c.id=i.category_id WHERE i.id=? AND i.published=1 AND i.archived=0', body.item_id);
        if (!i) throw nf('Menu item');
        if (i.sold_out) throw new ConflictError(`${i.name} is sold out.`);
        const qty = Number(body.qty || 1); if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw bad('Quantity must be 1–50.');
        const allowed = JSON.parse(i.modifiers), mods = (Array.isArray(body.modifiers) ? body.modifiers : []).filter((m) => allowed.includes(m));
        db.prepare('INSERT INTO order_items (id,order_id,item_id,name,price_cents,qty,modifiers,note,station) VALUES (?,?,?,?,?,?,?,?,?)').run(uuid(), o.id, i.id, i.name, i.price_cents, qty, mods.join(', ') || null, trim(body.note, 200) || null, i.station || 'Kitchen');
        db.prepare('UPDATE orders SET bill_requested_at=NULL, updated_at=? WHERE id=?').run(nowIso(), o.id);
        return { ok: true };
      });
    },
    'DELETE /api/service/items/:id': ({ req, params }) => { requireUser(req, 'service.use'); if (!db.prepare("DELETE FROM order_items WHERE id=? AND status='draft'").run(params.id).changes) throw new ConflictError('Only unsent items can be removed.'); return { ok: true }; },
    'POST /api/service/orders/:id/send': ({ req, params }) => {
      const u = requireUser(req, 'service.use');
      return tx(db, () => {
        const o = openGuard(getOrder(params.id));
        const n = db.prepare("UPDATE order_items SET status='sent', sent_at=? WHERE order_id=? AND status='draft'").run(nowIso(), o.id).changes;
        if (!n) throw bad('There is nothing new to send.');
        const t = one(db, 'SELECT label FROM seating_tables WHERE id=?', o.table_id);
        notify(db, 'role:kitchen', `New ticket ${o.order_no}`, `${t.label}: ${n} item(s)`);
        audit(u, 'send_order', 'order', o.id, 'ok', null, { items: n });
        return { ok: true, sent: n };
      });
    },
    'POST /api/service/items/:id/served': ({ req, params }) => { requireUser(req, 'service.use'); if (!db.prepare("UPDATE order_items SET status='served', served_at=? WHERE id=? AND status='ready'").run(nowIso(), params.id).changes) throw new ConflictError('Only ready items can be marked served.'); return { ok: true }; },
    'POST /api/service/orders/:id/bill': ({ req, params }) => {
      requireUser(req, 'service.use');
      const o = openGuard(getOrder(params.id));
      if (one(db, "SELECT 1 x FROM order_items WHERE order_id=? AND status IN ('draft','sent','accepted','preparing','ready')", o.id)) throw new ConflictError('Send and serve every item before requesting the bill.');
      db.prepare('UPDATE orders SET bill_requested_at=?, updated_at=? WHERE id=?').run(nowIso(), nowIso(), o.id);
      return { ok: true };
    },
    'POST /api/service/orders/:id/redeem': ({ req, params, body }) => {
      const u = requireUser(req, 'service.use');
      return tx(db, () => {
        const o = openGuard(getOrder(params.id));
        const key = `order:${o.id}:${body.coin_id}`;
        if (one(db, 'SELECT 1 x FROM coin_transactions WHERE idempotency_key=?', key)) throw new ConflictError('That coin was already applied to this bill.');
        if (!o.bill_requested_at) throw bad('Request the bill first.');
        const r = o.reservation_id && one(db, 'SELECT guest_id FROM reservations WHERE id=?', o.reservation_id);
        const c = r && one(db, "SELECT * FROM coins WHERE id=? AND guest_id=? AND status IN ('activated','partially_redeemed')", body.coin_id, r.guest_id);
        if (!c || (c.expires_at && c.expires_at < nyToday())) throw new ConflictError('That coin cannot be used on this bill.');
        // The amount always comes from the ledger and the bill, never from the device.
        const amount = Math.min(c.balance_cents, orderTotals(db, o).due_cents);
        if (amount <= 0) throw bad('Nothing is due, or the coin has no balance.');
        const after = applyLedger(db, c, u.id, 'redeemed', -amount, { reservationId: o.reservation_id, key, note: o.order_no });
        db.prepare('UPDATE coins SET status=? WHERE id=?').run(after === 0 ? 'fully_redeemed' : 'partially_redeemed', c.id);
        db.prepare('UPDATE orders SET credit_cents=credit_cents+?, updated_at=? WHERE id=?').run(amount, nowIso(), o.id);
        coinEvent(db, c.id, u.id, 'redeemed', `${o.order_no} $${(amount / 100).toFixed(2)}`);
        audit(u, 'redeem_coin', 'coin', c.id, 'ok', { balance: c.balance_cents }, { balance: after, order: o.order_no });
        return { ok: true, applied_cents: amount, balance_cents: after, due_cents: orderTotals(db, getOrder(o.id)).due_cents };
      });
    },
    'POST /api/service/orders/:id/discount': ({ req, params, body }) => {
      const u = requireUser(req, 'service.use');
      const o = openGuard(getOrder(params.id)), amount = Math.round(Number(body.amount_cents)), reason = trim(body.reason, 200);
      if (!(amount > 0) || amount > orderTotals(db, o).subtotal_cents || !reason) throw bad('Enter an amount within the bill and a reason.');
      if (one(db, "SELECT 1 x FROM approvals WHERE kind='discount' AND subject_id=? AND status='pending'", o.id)) throw new ConflictError('A discount request is already waiting.');
      db.prepare("INSERT INTO approvals (id,kind,subject_id,amount_cents,reason,requested_by,created_at) VALUES (?,'discount',?,?,?,?,?)").run(uuid(), o.id, amount, reason, u.id, nowIso());
      notify(db, 'role:owner', 'Discount awaiting approval', `${o.order_no}: $${(amount / 100).toFixed(2)} — ${reason}`);
      return { ok: true };
    },
    'POST /api/service/orders/:id/settle': ({ req, params, body }) => {
      const u = requireUser(req, 'service.use');
      return tx(db, () => {
        const o = getOrder(params.id);
        if (o.status === 'closed') return { ok: true, duplicate: true };
        if (!o.bill_requested_at) throw bad('Request the bill first.');
        const due = orderTotals(db, o).due_cents, tip = Math.max(0, Math.min(1_000_000, Math.round(Number(body.tip_cents) || 0)));
        const method = body.method === 'recorded' ? 'recorded' : 'sandbox';
        const ok = body.outcome !== 'fail';
        const gid = o.reservation_id ? one(db, 'SELECT guest_id g FROM reservations WHERE id=?', o.reservation_id).g : null;
        if (due + tip > 0) db.prepare('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(uuid(), nextNo(db, 'payments', 'receipt_no', 'RCPT-', 5), 'bill', due + tip, ok ? 'succeeded' : 'failed', method, method === 'sandbox' ? 'sandbox_card' : 'taken_outside_system', gid, null, o.reservation_id, o.id, ok ? `settle:${o.id}` : null, u.id, nowIso());
        if (!ok) return { ok: false, message: 'Sandbox payment declined. The bill is still open.' };
        db.prepare("UPDATE orders SET status='closed', paid_cents=paid_cents+?, tip_cents=?, closed_at=?, updated_at=? WHERE id=?").run(due, tip, nowIso(), nowIso(), o.id);
        db.prepare("UPDATE seating_tables SET state='cleaning' WHERE id=?").run(o.table_id);
        db.prepare("UPDATE service_requests SET status='done', done_at=? WHERE table_id=? AND status='open'").run(nowIso(), o.table_id);
        if (o.reservation_id) { const r = getRes(o.reservation_id); if (r.status === 'seated') history(r, 'completed', u.id, o.order_no); }
        audit(u, 'settle_bill', 'order', o.id, 'ok', null, { due_cents: due, method });
        return { ok: true, collected_cents: due + tip };
      });
    },
    'POST /api/service/tables/:id/clean': ({ req, params }) => { requireUser(req, 'service.use'); db.prepare("UPDATE seating_tables SET state=NULL WHERE id=?").run(params.id); return { ok: true }; },
    'POST /api/service/requests': ({ req, body }) => { requireUser(req, 'service.use'); const text = trim(body.body, 200); if (!text || !one(db, 'SELECT 1 x FROM seating_tables WHERE id=?', body.table_id)) throw bad('Choose a table and describe the request.'); db.prepare('INSERT INTO service_requests (id,table_id,body,created_at) VALUES (?,?,?,?)').run(uuid(), body.table_id, text, nowIso()); return { ok: true }; },
    'POST /api/service/requests/:id/done': ({ req, params }) => { requireUser(req, 'service.use'); db.prepare("UPDATE service_requests SET status='done', done_at=? WHERE id=?").run(nowIso(), params.id); return { ok: true }; },

    // ----- kitchen: only what is needed to prepare food -----
    'GET /api/kitchen/tickets': ({ req }) => {
      requireUser(req, 'kitchen.use');
      return { items: list(db, `SELECT i.id, i.name, i.qty, i.modifiers, i.note, i.station, i.status, i.sent_at, i.ready_at, o.order_no, t.label table_label FROM order_items i JOIN orders o ON o.id=i.order_id JOIN seating_tables t ON t.id=o.table_id WHERE i.status IN ('sent','accepted','preparing','ready') AND o.status='open' ORDER BY i.sent_at`) };
    },
    'POST /api/kitchen/items/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'kitchen.use');
      const moves = { accept: [['sent'], 'accepted'], start: [['sent', 'accepted'], 'preparing'], ready: [['accepted', 'preparing'], 'ready'], unavailable: [['sent', 'accepted', 'preparing'], 'unavailable'] };
      const m = moves[body.action]; if (!m) throw bad('Unknown action.');
      return tx(db, () => {
        const i = one(db, 'SELECT i.*, o.waiter_id, o.order_no, t.label FROM order_items i JOIN orders o ON o.id=i.order_id JOIN seating_tables t ON t.id=o.table_id WHERE i.id=?', params.id);
        if (!i) throw nf('Item');
        if (!m[0].includes(i.status)) throw new ConflictError(`That item is already ${i.status}.`);
        db.prepare('UPDATE order_items SET status=?, ready_at=CASE WHEN ?=\'ready\' THEN ? ELSE ready_at END WHERE id=?').run(m[1], m[1], nowIso(), i.id);
        if (m[1] === 'unavailable') { db.prepare('UPDATE menu_items SET sold_out=1 WHERE id=?').run(i.item_id); notify(db, i.waiter_id, `${i.name} unavailable`, `${i.label} · ${i.order_no}`); }
        if (m[1] === 'ready') notify(db, i.waiter_id, `Ready: ${i.name}`, `${i.label} · ${i.order_no}`);
        audit(u, `kitchen_${body.action}`, 'order_item', i.id, 'ok');
        return { ok: true };
      });
    },

    // ----- menu administration -----
    'GET /api/menu': ({ req }) => { requireUser(req, 'menu.manage'); return { categories: menu(true) }; },
    'POST /api/menu/categories': ({ req, body }) => { const u = requireUser(req, 'menu.manage'); const name = trim(body.name, 60); if (!name) throw bad('Name the category.'); db.prepare('INSERT INTO menu_categories (id,name,position,station) VALUES (?,?,?,?)').run(uuid(), name, Number(body.position) || 0, trim(body.station, 40) || 'Kitchen'); audit(u, 'menu_category', 'menu', null, 'ok'); return { ok: true }; },
    'PATCH /api/menu/categories/:id': ({ req, params, body }) => { requireUser(req, 'menu.manage'); const c = one(db, 'SELECT * FROM menu_categories WHERE id=?', params.id); if (!c) throw nf('Category'); db.prepare('UPDATE menu_categories SET name=?, position=?, station=?, active=? WHERE id=?').run(trim(body.name, 60) || c.name, body.position != null ? Number(body.position) || 0 : c.position, body.station !== undefined ? trim(body.station, 40) || 'Kitchen' : c.station, body.active === undefined ? c.active : body.active ? 1 : 0, c.id); return { ok: true }; },
    'POST /api/menu/items': ({ req, body }) => saveItem(req, null, body),
    'PATCH /api/menu/items/:id': ({ req, params, body }) => saveItem(req, params.id, body),

    // ----- concierge -----
    'GET /api/concierge/today': ({ req }) => {
      requireUser(req, 'concierge.use');
      const rows = arrivals(nyToday()), venue = venueTools(db).getVenue(), tables = floor();
      const here = rows.filter((r) => ['arrived', 'waiting', 'in_experience', 'seated'].includes(r.status));
      const n = (a) => a.reduce((s, r) => s + r.party_size, 0);
      const waits = here.filter((r) => r.arrived_at).map((r) => Math.max(0, (Date.now() - Date.parse(r.arrived_at)) / 60000));
      const nextB = one(db, "SELECT batch_no, status FROM journey_batches WHERE service_date=? AND status='waiting' ORDER BY created_at LIMIT 1", nyToday());
      return { rows, tables: tables.map((t) => ({ id: t.id, label: t.label, seats: t.seats, status: t.status })), next_batch: nextB?.batch_no || null,
        batches: list(db, "SELECT id, batch_no, status FROM journey_batches WHERE service_date=? AND status NOT IN ('completed','stopped') ORDER BY created_at", nyToday()),
        stats: { expected: n(rows.filter((r) => r.status !== 'no_show')), arrived: n(here) + n(rows.filter((r) => r.status === 'completed')), vip: n(rows.filter((r) => r.type === 'VIP')), corporate: n(rows.filter((r) => r.type === 'Corporate')), public: n(rows.filter((r) => r.type === 'Public')), waiting: n(rows.filter((r) => ['arrived', 'waiting'].includes(r.status))), seats_free: Math.max(0, venue.seats_total - n(here)), avg_wait_min: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : 0 } };
    },
    'POST /api/concierge/verify': ({ req, body }) => {
      const u = requireUser(req, 'concierge.use');
      const code = trim(body.code, 100).toUpperCase(), parts = code.split(':');
      let found = null;
      if (parts[0] === 'TS252' && parts[1] === 'MEMBER') found = { guest: parts[2] };
      else if (parts[0] === 'TS252') found = { res: one(db, 'SELECT id FROM reservations WHERE UPPER(reference)=? AND confirm_code=?', parts[1], parts[2]) };
      else found = { res: one(db, 'SELECT id FROM reservations WHERE UPPER(reference)=? OR confirm_code=?', code, code), guest: code };
      const g = found.guest ? one(db, 'SELECT g.id, g.full_name FROM guests g WHERE UPPER(g.customer_code)=? OR g.id=(SELECT guest_id FROM memberships WHERE UPPER(membership_no)=?) OR g.id=(SELECT guest_id FROM coins WHERE UPPER(serial)=?)', found.guest, found.guest, found.guest) : null;
      const r = found.res?.id ? getRes(found.res.id) : g ? one(db, "SELECT * FROM reservations WHERE guest_id=? AND service_date=? AND status NOT IN ('cancelled','no_show') ORDER BY start_min", g.id, nyToday()) : null;
      audit(u, 'verify_guest', 'reservation', r?.id, r || g ? 'ok' : 'failed');
      if (!r && !g) return { valid: false, message: 'No reservation, membership or coin matches that code.' };
      const gid = r?.guest_id || g?.id;
      const m = gid ? one(db, 'SELECT membership_no, status FROM memberships WHERE guest_id=? ORDER BY created_at DESC', gid) : null;
      const coins = gid ? list(db, 'SELECT serial, status, balance_cents FROM coins WHERE guest_id=?', gid) : [];
      return { valid: true, name: r?.guest_name || g.full_name, reservation: r ? { id: r.id, reference: r.reference, date: r.service_date, time: hhmm(r.start_min), party_size: r.party_size, status: r.status, payment_status: r.payment_status, today: r.service_date === nyToday() } : null, membership: m, coins };
    },
    'POST /api/concierge/reservations/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'concierge.use');
      return tx(db, () => {
        const r = getRes(params.id), a = body.action;
        if (r.service_date !== nyToday()) throw new ConflictError('That booking is not for today.');
        if (a === 'arrive') {
          if (r.status === 'awaiting_payment') throw new ConflictError('Payment is still outstanding.');
          if (!['confirmed', 'reconfirmed'].includes(r.status)) throw new ConflictError(`This booking is ${r.status}.`);
          history(r, 'arrived', u.id); db.prepare('UPDATE reservations SET arrived_at=?, companions=COALESCE(?,companions) WHERE id=?').run(nowIso(), trim(body.companions, 500) || null, r.id);
          notify(db, 'role:experience_host', 'Guest arrived', `${r.guest_name}, party of ${r.party_size}`);
          if (r.account_id) notify(db, r.account_id, 'Welcome to TS252', 'You are checked in.');
        } else if (a === 'waiting') { if (r.status !== 'arrived') throw new ConflictError('Check the guest in first.'); history(r, 'waiting', u.id); }
        else if (a === 'seat') seat(r, body.table_id, u.id);
        else if (a === 'batch') assignBatch(body.batch_id, r);
        else if (a === 'host') db.prepare('UPDATE reservations SET host=? WHERE id=?').run(trim(body.host, 60) || null, r.id);
        else if (a === 'garment') db.prepare('UPDATE reservations SET garment=1 WHERE id=?').run(r.id);
        else if (a === 'escort') db.prepare('UPDATE reservations SET escorted=1 WHERE id=?').run(r.id);
        else if (a === 'no_show') { if (!['confirmed', 'reconfirmed'].includes(r.status)) throw new ConflictError('Only confirmed bookings can be marked no-show.'); history(r, 'no_show', u.id); }
        else throw bad('Unknown action.');
        audit(u, `concierge_${a}`, 'reservation', r.id, 'ok');
        return { ok: true };
      });
    },
    'POST /api/concierge/walk-in': ({ req, body }) => {
      const u = requireUser(req, 'concierge.use');
      const name = trim(body.name, 120), size = Number(body.party_size);
      if (name.length < 2 || !Number.isInteger(size) || size < 1 || size > 8) throw bad('Enter a name and a party of 1–8.');
      return tx(db, () => {
        const v = venueTools(db), venue = v.getVenue(), start = Math.floor(nyNowMin() / 15) * 15;
        v.checkCapacity(venue, { date: nyToday(), pool: 'public', start, dur: venue.duration_min, size });
        const id = uuid(), now = nowIso();
        db.prepare("INSERT INTO reservations (id,reference,guest_name,party_size,pool,category,source,service_date,start_min,duration_min,status,created_by,created_at,updated_at,confirm_code,arrived_at,customer_category) VALUES (?,?,?,?,'public','walk_in','walk_in',?,?,?,'arrived',?,?,?,?,?,'general_public')")
          .run(id, nextCode(db, 'reservation', 'reservations', 'reference'), name, size, nyToday(), start, venue.duration_min, u.id, now, now, confirmCode(), now);
        audit(u, 'walk_in', 'reservation', id, 'ok');
        return { id };
      });
    },

    // ----- experience host -----
    'GET /api/journey': ({ req }) => {
      requireUser(req, 'journey.use');
      const batches = list(db, 'SELECT * FROM journey_batches WHERE service_date=? ORDER BY created_at', nyToday()).map((b) => ({ ...b, elapsed_ms: elapsed(b), running: Boolean(b.running_since), guests: batchGuests(b.id) }));
      return { chapters: CHAPTERS, total_ms: JOURNEY_MS, capacity: BATCH_CAP, batches,
        waiting: arrivals(nyToday()).filter((r) => ['arrived', 'waiting'].includes(r.status) && !r.batch_id), completed_today: batches.filter((b) => b.status === 'completed').length,
        tables: floor().filter((t) => t.status === 'available' || t.status === 'reserved').map((t) => ({ id: t.id, label: t.label, seats: t.seats })) };
    },
    'POST /api/journey/batches': ({ req }) => {
      const u = requireUser(req, 'journey.use');
      const id = uuid();
      db.prepare('INSERT INTO journey_batches (id,batch_no,service_date,host_id,created_at) VALUES (?,?,?,?,?)').run(id, nextNo(db, 'journey_batches', 'batch_no', 'BATCH-', 3), nyToday(), u.id, nowIso());
      audit(u, 'create_batch', 'batch', id, 'ok');
      return { id };
    },
    'POST /api/journey/batches/:id/assign': ({ req, params, body }) => { requireUser(req, 'journey.use'); return tx(db, () => { assignBatch(params.id, getRes(body.reservation_id)); return { ok: true }; }); },
    'POST /api/journey/batches/:id/action': ({ req, params, body }) => {
      const u = requireUser(req, 'journey.use');
      return tx(db, () => {
        const b = one(db, 'SELECT * FROM journey_batches WHERE id=?', params.id); if (!b) throw nf('Batch');
        const a = body.action, now = nowIso();
        const save = (o) => { const n = { ...b, ...o }; db.prepare('UPDATE journey_batches SET status=?, chapter=?, elapsed_ms=?, running_since=?, completed_at=?, escorted=? WHERE id=?').run(n.status, n.chapter, n.elapsed_ms, n.running_since, n.completed_at, n.escorted, b.id); };
        const need = (...s) => { if (!s.includes(b.status)) throw new ConflictError(`The batch is ${b.status}.`); };
        const guests = batchGuests(b.id);
        if (a === 'start') {
          need('waiting'); if (!guests.length) throw bad('Assign guests first.');
          if (one(db, "SELECT 1 x FROM journey_batches WHERE status IN ('running','paused') AND service_date=?", nyToday())) throw new ConflictError('Another batch is already in the journey.');
          save({ status: 'running', chapter: 1, elapsed_ms: 0, running_since: now });
          for (const g of guests) { const r = getRes(g.id); if (['arrived', 'waiting'].includes(r.status)) history(r, 'in_experience', u.id, b.batch_no); }
        } else if (a === 'pause') { need('running'); save({ status: 'paused', elapsed_ms: elapsed(b), running_since: null }); }
        else if (a === 'resume') { need('paused'); save({ status: 'running', running_since: now }); }
        else if (a === 'next') { need('running', 'paused'); if (b.chapter >= CHAPTERS.length) throw bad('This is the last chapter.'); save({ chapter: b.chapter + 1 }); }
        else if (a === 'complete') { need('running', 'paused'); save({ status: 'completed', chapter: CHAPTERS.length, elapsed_ms: elapsed(b), running_since: null, completed_at: now }); notify(db, 'role:concierge', `${b.batch_no} has completed the journey`, 'Escort guests to seating.'); notify(db, 'role:waiter', `${b.batch_no} is ready for seating`); }
        else if (a === 'stop') { need('running', 'paused'); save({ status: 'stopped', elapsed_ms: elapsed(b), running_since: null }); }
        else if (a === 'reset') { need('stopped', 'paused', 'running'); save({ status: 'waiting', chapter: 0, elapsed_ms: 0, running_since: null }); }
        else if (a === 'escort') { need('completed'); save({ escorted: 1 }); db.prepare('UPDATE reservations SET escorted=1 WHERE batch_id=?').run(b.id); }
        else throw bad('Unknown action.');
        audit(u, `journey_${a}`, 'batch', b.id, 'ok');
        return { ok: true };
      });
    },
    'POST /api/journey/seat': ({ req, body }) => { const u = requireUser(req, 'journey.use'); return tx(db, () => { seat(getRes(body.reservation_id), body.table_id, u.id); audit(u, 'journey_seat', 'reservation', body.reservation_id, 'ok'); return { ok: true }; }); },
  };

  function assignBatch(batchId, r) {
    const b = one(db, 'SELECT * FROM journey_batches WHERE id=?', batchId); if (!b) throw nf('Batch');
    if (b.status !== 'waiting') throw new ConflictError('That batch has already started.');
    if (!['arrived', 'waiting'].includes(r.status)) throw new ConflictError('Only checked-in guests can join a batch.');
    const have = sum(db, 'SELECT COALESCE(SUM(party_size),0) n FROM reservations WHERE batch_id=? AND id!=?', b.id, r.id);
    if (have + r.party_size > BATCH_CAP) throw new ConflictError(`A batch holds ${BATCH_CAP} guests; ${have} already assigned.`);
    db.prepare('UPDATE reservations SET batch_id=? WHERE id=?').run(b.id, r.id);
  }

  function saveItem(req, id, body) {
    const u = requireUser(req, 'menu.manage');
    const prev = id ? one(db, 'SELECT * FROM menu_items WHERE id=?', id) : null;
    if (id && !prev) throw nf('Item');
    const v = { description: '', image: null, dietary: '', sold_out: 0, published: 0, archived: 0, modifiers: '[]', ...prev, ...body };
    const name = trim(v.name, 80), price = Math.round(Number(v.price_cents));
    if (!name || !(price >= 0) || !one(db, 'SELECT 1 x FROM menu_categories WHERE id=?', v.category_id)) throw bad('Item needs a name, category and price.');
    const mods = Array.isArray(body.modifiers) ? JSON.stringify(body.modifiers.map((m) => trim(m, 40)).filter(Boolean)) : prev?.modifiers || '[]';
    if (v.image && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v.image)) throw bad('Upload a PNG, JPG or WebP image.');
    if (v.image && v.image.length > 700_000) throw bad('Images must be under 500 KB.');
    const vals = [v.category_id, name, trim(v.description, 500) || null, price, v.image || null, mods, trim(v.dietary, 200) || null, v.sold_out ? 1 : 0, v.published ? 1 : 0, v.archived ? 1 : 0, nowIso()];
    if (prev) db.prepare('UPDATE menu_items SET category_id=?,name=?,description=?,price_cents=?,image=?,modifiers=?,dietary=?,sold_out=?,published=?,archived=?,updated_at=? WHERE id=?').run(...vals, id);
    else db.prepare('INSERT INTO menu_items (category_id,name,description,price_cents,image,modifiers,dietary,sold_out,published,archived,updated_at,id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...vals, uuid(), nowIso());
    audit(u, 'menu_item', 'menu', id, 'ok', null, { name, price_cents: price });
    return { ok: true };
  }
}
