import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { hashPassword, uuid, nowIso } from './security.js';

let db, handle, c, n = 0;
const addUser = (email, role) => db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, email.split('@')[0], hashPassword('correct horse battery'), role, nowIso(), nowIso());
async function call(method, path, body, cookie, ip = '8.8.8.8') {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: ip } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s; } };
  await handle(req, res);
  let json = null; try { json = out ? JSON.parse(out) : null; } catch { /* csv */ }
  return { status: res.statusCode, json, text: out, headers: h };
}
const login = async (e) => (await call('POST', '/api/admin/login', { email: e, password: 'correct horse battery' }, null, `10.0.0.${++n}`)).headers['set-cookie'].split(';')[0];
const post = (p, b, ck = c) => call('POST', p, b ?? {}, ck);

async function corporateWithCoins({ stock = 12 } = {}) {
  await post('/api/admin/coins/batches', { quantity: stock, coin_type: 'corporate' });
  const corp = (await post('/api/admin/corporate', { name: 'Acme Capital' })).json;
  const pkg = await post('/api/admin/corporate/packages', { name: 'Package B', coins_qty: 10, face_value_cents: 20000, price_cents: 200000 });
  const order = (await post(`/api/admin/corporate/${corp.id}/orders`, { package_id: pkg.json.id })).json;
  return { corp, order };
}
async function payAndAllocate(order) {
  await post(`/api/admin/corporate/orders/${order.id}/invoice`);
  await post(`/api/admin/corporate/orders/${order.id}/payment`, { amount_cents: 200000, method: 'wire', reference: 'W-1' });
  return post(`/api/admin/corporate/orders/${order.id}/allocate`);
}

beforeEach(async () => { db = openDb(':memory:'); handle = createApi(db); addUser('a@x.com', 'super_admin'); c = await login('a@x.com'); });

describe('corporate $2,000 package → ten $200 coins', () => {
  it('runs the whole workflow and leaves $1,800 after one $200 redemption', async () => {
    const { corp, order } = await corporateWithCoins();
    expect((await post(`/api/admin/corporate/orders/${order.id}/allocate`)).status).toBe(400);   // unpaid
    expect((await post(`/api/admin/corporate/orders/${order.id}/invoice`)).status).toBe(200);
    expect((await post(`/api/admin/corporate/orders/${order.id}/payment`, { amount_cents: 250000 })).status).toBe(400); // overpay
    expect((await post(`/api/admin/corporate/orders/${order.id}/payment`, { amount_cents: 200000, method: 'wire' })).status).toBe(200);
    const alloc = await post(`/api/admin/corporate/orders/${order.id}/allocate`);
    expect(alloc.json.allocated).toBe(10);
    expect((await post(`/api/admin/corporate/orders/${order.id}/allocate`)).status).toBe(409);   // once only
    let d = (await call('GET', `/api/admin/corporate/${corp.id}`, null, c)).json;
    expect(d.summary).toMatchObject({ paid_cents: 200000, coin_value_cents: 200000, outstanding_cents: 200000, redeemed_cents: 0, coins_allocated: 10 });
    const coin = d.coins[0];
    const a = await post(`/api/admin/coins/${coin.id}/assign`, { guest_name: 'Rhea Shah', email: 'rhea@acme.test' });
    expect(a.json.activation_code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 20000 })).status).toBe(409);  // not activated yet
    expect((await post(`/api/admin/coins/${coin.id}/activate`, { code: 'WRONG-CODE' })).status).toBe(400);
    expect((await post(`/api/admin/coins/${coin.id}/activate`, { code: a.json.activation_code.toLowerCase() })).status).toBe(200);
    const r = await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 20000, idempotency_key: 'bill-1' });
    expect(r.json).toMatchObject({ ok: true, duplicate: false, balance_cents: 0 });
    d = (await call('GET', `/api/admin/corporate/${corp.id}`, null, c)).json;
    expect(d.summary).toMatchObject({ outstanding_cents: 180000, redeemed_cents: 20000, paid_cents: 200000 });
    expect(d.coins.find((x) => x.id === coin.id).status).toBe('fully_redeemed');
  });
  it('blocks duplicate redemption: same key is a no-op, and a spent coin refuses a second redemption', async () => {
    const { order } = await corporateWithCoins(); await payAndAllocate(order);
    const coin = db.prepare("SELECT id FROM coins WHERE status='reserved' LIMIT 1").get();
    const a = await post(`/api/admin/coins/${coin.id}/assign`, { guest_name: 'Rhea Shah', email: 'rhea@acme.test' });
    await post(`/api/admin/coins/${coin.id}/activate`, { code: a.json.activation_code });
    expect((await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 12000, idempotency_key: 'k1' })).json.balance_cents).toBe(8000);
    const dup = await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 12000, idempotency_key: 'k1' });
    expect(dup.json).toMatchObject({ duplicate: true, balance_cents: 8000 });
    expect((await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 9000, idempotency_key: 'k1' })).status).toBe(409); // key reuse, different amount
    expect((await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 8000 })).json.balance_cents).toBe(0);
    expect((await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 1 })).status).toBe(409);
    expect(db.prepare("SELECT COUNT(*) n FROM coin_transactions WHERE kind='redeemed'").get().n).toBe(2);
  });
  it('never overdraws under simultaneous redemptions', async () => {
    const { order } = await corporateWithCoins(); await payAndAllocate(order);
    const coin = db.prepare("SELECT id FROM coins WHERE status='reserved' LIMIT 1").get();
    const a = await post(`/api/admin/coins/${coin.id}/assign`, { guest_name: 'Rhea Shah', email: 'rhea@acme.test' });
    await post(`/api/admin/coins/${coin.id}/activate`, { code: a.json.activation_code });
    const rs = await Promise.all(Array.from({ length: 6 }, () => post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 10000 })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(2);
    expect(db.prepare('SELECT balance_cents FROM coins WHERE id=?').get(coin.id).balance_cents).toBe(0);
  });
  it('reports a stock shortage instead of partially allocating', async () => {
    const { order } = await corporateWithCoins({ stock: 4 });
    const r = await payAndAllocate(order);
    expect(r.status).toBe(409); expect(r.json.error).toMatch(/Only 4 coins are in stock/);
    expect(db.prepare("SELECT COUNT(*) n FROM coins WHERE status='reserved'").get().n).toBe(0);
  });
});

describe('ledger integrity and secrets', () => {
  it('the coin ledger cannot be edited or deleted, and codes are stored only as hashes', async () => {
    await post('/api/admin/coins/batches', { quantity: 1 });
    const coin = db.prepare('SELECT id FROM coins').get();
    const a = await post(`/api/admin/coins/${coin.id}/assign`, { guest_name: 'Vee Rao', email: 'vee@x.test', face_value_cents: 5000 });
    expect(() => db.exec('UPDATE coin_transactions SET amount_cents=1')).toThrow(/immutable/);
    expect(() => db.exec('DELETE FROM coin_transactions')).toThrow(/immutable/);
    const row = db.prepare('SELECT activation_hash FROM coins').get();
    expect(row.activation_hash).not.toContain(a.json.activation_code.replace('-', ''));
    expect((await call('GET', `/api/admin/coins/${coin.id}`, null, c)).json.coin.activation_hash).toBeUndefined();
  });
  it('batches reject duplicate serials and import custom ones', async () => {
    expect((await post('/api/admin/coins/batches', { serials: ['TS-0001', 'TS-0002'] })).status).toBe(200);
    expect((await post('/api/admin/coins/batches', { serials: ['TS-0002'] })).status).toBe(409);
    expect((await post('/api/admin/coins/batches', { serials: ['bad serial!'] })).status).toBe(400);
  });
  it('replacing a coin moves the balance exactly once and retires the old coin', async () => {
    await post('/api/admin/coins/batches', { quantity: 2 });
    const [o, nw] = db.prepare('SELECT id, serial FROM coins ORDER BY serial').all();
    const a = await post(`/api/admin/coins/${o.id}/assign`, { guest_name: 'Vee Rao', email: 'vee@x.test', face_value_cents: 5000 });
    await post(`/api/admin/coins/${o.id}/activate`, { code: a.json.activation_code });
    await post(`/api/admin/coins/${o.id}/redeem`, { amount_cents: 1500 });
    const r = await post(`/api/admin/coins/${o.id}/replace`, { new_serial: nw.serial });
    expect(r.status).toBe(200);
    const rows = db.prepare('SELECT status, balance_cents FROM coins ORDER BY serial').all();
    expect(rows).toEqual([{ status: 'replaced', balance_cents: 0 }, { status: 'issued', balance_cents: 3500 }]);
    expect((await post(`/api/admin/coins/${o.id}/redeem`, { amount_cents: 100 })).status).toBe(409);
  });
  it('a blocked coin cannot be redeemed until unblocked', async () => {
    await post('/api/admin/coins/batches', { quantity: 1 });
    const coin = db.prepare('SELECT id FROM coins').get();
    const a = await post(`/api/admin/coins/${coin.id}/assign`, { guest_name: 'Vee Rao', email: 'vee@x.test', face_value_cents: 5000 });
    await post(`/api/admin/coins/${coin.id}/activate`, { code: a.json.activation_code });
    await post(`/api/admin/coins/${coin.id}/status`, { status: 'blocked', reason: 'lost pouch' });
    expect((await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 100 })).status).toBe(409);
    await post(`/api/admin/coins/${coin.id}/unblock`);
    expect((await post(`/api/admin/coins/${coin.id}/redeem`, { amount_cents: 100 })).status).toBe(200);
  });
});

describe('VIP membership', () => {
  const mk = async (extra = {}) => (await post('/api/admin/vip', { guest_name: 'Dev Menon', email: 'dev@vip.test', privileges: ['priority_booking', 'bogus'], ...extra })).json;
  it('activates once through a one-time link; reused or expired links fail', async () => {
    const m = await mk();
    expect(JSON.parse(db.prepare('SELECT privileges FROM memberships').get().privileges)).toEqual(['priority_booking']);
    const inv = await post(`/api/admin/vip/${m.id}/invite`);
    const token = new URL('http://x' + inv.json.link_path).searchParams.get('token');
    expect(db.prepare('SELECT activation_hash h FROM memberships').get().h).not.toContain(token);
    expect((await call('POST', '/api/public/vip/activate', { token: 'nope' })).status).toBe(400);
    expect((await call('POST', '/api/public/vip/activate', { token })).status).toBe(200);
    expect((await call('POST', '/api/public/vip/activate', { token })).status).toBe(400);
    const m2 = await mk({ email: 'dev2@vip.test', guest_name: 'Dev Two' });
    const t2 = new URL('http://x' + (await post(`/api/admin/vip/${m2.id}/invite`)).json.link_path).searchParams.get('token');
    db.prepare("UPDATE memberships SET activation_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(m2.id);
    expect((await call('POST', '/api/public/vip/activate', { token: t2 })).status).toBe(400);
  });
  it('a priority booking needs an active membership; a coin must be activated', async () => {
    const m = await mk();
    const book = (extra) => post('/api/admin/reservations', { guest_name: 'Dev Menon', party_size: 2, service_date: '2030-06-14', start_min: 1200, pool: 'vip_corporate', ...extra });
    expect((await book({ membership_id: m.id })).status).toBe(400);          // draft
    const token = new URL('http://x' + (await post(`/api/admin/vip/${m.id}/invite`)).json.link_path).searchParams.get('token');
    await call('POST', '/api/public/vip/activate', { token });
    const ok = await book({ membership_id: m.id });
    expect(ok.status).toBe(200);
    expect(db.prepare('SELECT category, membership_id FROM reservations').get()).toMatchObject({ category: 'vip', membership_id: m.id });
    await post('/api/admin/coins/batches', { quantity: 1 });
    expect((await book({ coin_serial: 'TS252-0001' })).status).toBe(400);   // in stock, not active
  });
  it('a coin activation activates the linked membership', async () => {
    const m = await mk();
    await post('/api/admin/coins/batches', { quantity: 1 });
    const coin = db.prepare('SELECT id FROM coins').get();
    const a = await post(`/api/admin/coins/${coin.id}/assign`, { membership_id: m.id, face_value_cents: 10000 });
    await post(`/api/admin/coins/${coin.id}/activate`, { code: a.json.activation_code });
    expect(db.prepare('SELECT status, coin_id FROM memberships').get()).toEqual({ status: 'active', coin_id: coin.id });
  });
});

describe('permissions', () => {
  it('concierge verifies coins but cannot see corporate money, manage coins or create VIPs', async () => {
    addUser('h@x.com', 'concierge'); const h = await login('h@x.com');
    await post('/api/admin/coins/batches', { quantity: 1 });
    const coin = db.prepare('SELECT serial FROM coins').get();
    expect((await post('/api/admin/coins/verify', { serial: coin.serial }, h)).json.valid).toBe(true);
    expect((await call('GET', '/api/admin/corporate', null, h)).status).toBe(403);
    expect((await call('GET', '/api/admin/coins', null, h)).status).toBe(403);
    expect((await post('/api/admin/coins/batches', { quantity: 1 }, h)).status).toBe(403);
    expect((await post('/api/admin/vip', { guest_name: 'X Y', email: 'x@y.test' }, h)).status).toBe(403);
  });
  it('finance can record payments but not allocate coins; content editor sees nothing', async () => {
    const { order } = await corporateWithCoins();
    addUser('f@x.com', 'finance_manager'); const f = await login('f@x.com');
    await post(`/api/admin/corporate/orders/${order.id}/invoice`);
    expect((await post(`/api/admin/corporate/orders/${order.id}/payment`, { amount_cents: 200000 }, f)).status).toBe(200);
    expect((await post(`/api/admin/corporate/orders/${order.id}/allocate`, {}, f)).status).toBe(403);
    addUser('e@x.com', 'content_editor'); const e = await login('e@x.com');
    for (const p of ['/api/admin/corporate', '/api/admin/coins', '/api/admin/vip']) expect((await call('GET', p, null, e)).status).toBe(403);
  });
  it('dashboard reports vault figures from real data', async () => {
    await post('/api/admin/coins/batches', { quantity: 5 });
    const d = (await call('GET', '/api/admin/dashboard', null, c)).json;
    expect(d.vault).toMatchObject({ total: 5, available: 5, outstanding_cents: 0 });
  });
});
