// Role logins, access rules and the connected journey, run against a throwaway copy of the demo data.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { nyToday } from './core.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts252-demo-'));
const env = { ...process.env, TS252_DEMO_DB: path.join(dir, 'demo.db'), TS252_DEMO_CREDS: path.join(dir, 'logins.txt') };
let db, handle, creds, n = 0;
const jar = {};

async function call(method, url, body, who) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  n++;
  Object.assign(req, { method, url, headers: { host: 'x.test', ...(jar[who] ? { cookie: jar[who] } : {}) }, socket: { remoteAddress: `8.0.${Math.floor(n / 250)}.${n % 250}` } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, getHeader: (k) => h[k.toLowerCase()], end: (s) => { out = s ?? ''; } };
  await handle(req, res);
  let json = null; try { json = JSON.parse(out); } catch { /* not json */ }
  return { status: res.statusCode, json, raw: String(out), cookie: [h['set-cookie']].flat(2).find((c) => c && !/^[^=]+=;/.test(c))?.split(';')[0] };
}
const ok = async (method, url, body, who) => { const r = await call(method, url, body, who); expect(r.status, `${method} ${url} as ${who}: ${r.json?.error}`).toBe(200); return r.json; };
const login = async (name) => {
  const email = `${name}@ts252.test`;
  const r = await call('POST', '/api/auth/login', { email, password: creds[email] });
  expect(r.status, `${email}: ${r.json?.error}`).toBe(200);
  jar[name] = r.cookie;
  return r.json;
};

beforeAll(async () => {
  execFileSync(process.execPath, ['scripts/demo.mjs', 'seed'], { env, stdio: 'ignore' });
  creds = Object.fromEntries([...fs.readFileSync(env.TS252_DEMO_CREDS, 'utf8').matchAll(/Username: +(\S+)\nTemporary password: (\S+)/g)].map((m) => [m[1], m[2]]));
  process.env.TS252_DEMO = '1';
  db = openDb(env.TS252_DEMO_DB); handle = createApi(db);
}, 60_000);
afterAll(() => { delete process.env.TS252_DEMO; db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const ROLES = { admin: '/admin/dashboard', owner: '/management/dashboard', vip: '/vip/dashboard', corporate: '/corporate/dashboard', employee: '/corporate-member/dashboard', member: '/member/dashboard', sales: '/sales/dashboard', waiter: '/waiter/dashboard', concierge: '/concierge/dashboard', host: '/host/dashboard', marketing: '/marketing/dashboard', finance: '/finance/dashboard', kitchen: '/kitchen/dashboard' };

describe('demo accounts', () => {
  it('each signs in and is sent to its own dashboard, with distinct passwords', async () => {
    for (const [name, home] of Object.entries(ROLES)) expect((await login(name)).home, name).toBe(home);
    expect(new Set(Object.values(creds)).size).toBe(Object.keys(creds).length);
    expect((fs.statSync(env.TS252_DEMO_CREDS).mode & 0o777)).toBe(0o600);
  });
  it('are refused when demo mode is off', async () => {
    delete process.env.TS252_DEMO;
    for (const name of ['admin', 'vip']) expect((await call('POST', '/api/auth/login', { email: `${name}@ts252.test`, password: creds[`${name}@ts252.test`] })).status).toBe(401);
    expect((await call('GET', '/api/demo/roles')).status).toBe(404);
    process.env.TS252_DEMO = '1';
    expect((await ok('GET', '/api/demo/roles')).roles).toHaveLength(13);
  });
  it('can only reach what their role allows', async () => {
    const denied = [['waiter', '/api/finance/overview'], ['waiter', '/api/users'], ['kitchen', '/api/sales/overview'], ['sales', '/api/finance/overview'], ['host', '/api/management/overview'], ['vip', '/api/users'], ['vip', '/api/portal/corporate'], ['employee', '/api/portal/corporate'], ['member', '/api/service/floor'], ['marketing', '/api/users'], ['concierge', '/api/finance/overview']];
    for (const [who, url] of denied) expect([401, 403, 404], `${who} ${url}`).toContain((await call('GET', url, null, who)).status);
    expect((await call('GET', '/api/users')).status).toBe(401);
  });
  it('lets the super admin see the whole pipeline', async () => {
    expect((await ok('GET', '/api/sales/overview', null, 'admin')).leads).toHaveLength(18);
  });
  it('saves, restores and publishes the home video settings', async () => {
    await ok('PUT', '/api/admin/intro', { loop: false, position_mobile: '10% 50%', overlay_desktop: 500, position_desktop: 'url(x)' }, 'admin');
    expect((await ok('GET', '/api/admin/intro', null, 'admin')).draft).toMatchObject({ loop: false, position_mobile: '10% 50%', overlay_desktop: 95, position_desktop: '50% 50%' });
    await ok('POST', '/api/admin/intro/defaults', {}, 'admin');
    await ok('POST', '/api/admin/intro/publish', {}, 'admin');
    expect(await ok('GET', '/api/public/intro')).toMatchObject({ background: true, loop: true, position_mobile: '42% 50%', overlay_desktop: 78 });
    expect((await call('POST', '/api/admin/intro/defaults', {}, 'waiter')).status).toBeGreaterThanOrEqual(400);
  });
  it('never return password hashes', async () => {
    for (const url of ['/api/users', '/api/admin/users']) { const r = await call('GET', url, null, 'admin'); expect(r.raw).not.toMatch(/password_hash|scrypt/); }
  });
  it('show the connected figures', async () => {
    const m = (await ok('GET', '/api/management/overview', null, 'owner')).stats;
    expect(m).toMatchObject({ registrations: 3284, target: 5000, vip_active: 41, corporate_accounts: 12 });
    const s = (await ok('GET', '/api/sales/overview', null, 'sales')).kpi;
    expect(s).toMatchObject({ target_cents: 2000000, achieved_cents: 1200000, leads: 18, accounts: 8 });
    const c = await ok('GET', '/api/portal/corporate', null, 'corporate');
    expect(c.company.name).toBe('Hudson Crest Group');
    expect(JSON.stringify(c)).not.toContain('Demo Harbor');
    const e = await ok('GET', '/api/portal/overview', null, 'employee');
    expect(e.balance_cents).toBe(20000);
    const f = await ok('GET', '/api/service/floor', null, 'waiter');
    expect(f.shift).toMatchObject({ assigned: 3, active_orders: 3 });
    expect((await ok('GET', '/api/concierge/today', null, 'concierge')).stats).toMatchObject({ expected: 24, vip: 4, corporate: 8, public: 12 });
    expect((await ok('GET', '/api/admin/dashboard', null, 'admin'))).toBeTruthy();
    for (const [who, url] of [['vip', '/api/portal/overview'], ['member', '/api/portal/overview'], ['host', '/api/journey'], ['marketing', '/api/marketing/summary'], ['finance', '/api/finance/overview'], ['kitchen', '/api/kitchen/tickets']]) await ok('GET', url, null, who);
  });
});

describe('connected journey', () => {
  it('invite, book, pay, check in, journey, table, order, kitchen, credit, finance, history, management', async () => {
    // Public member: approved invitation, books today and pays the sandbox fee.
    const before = await ok('GET', '/api/portal/overview', null, 'member');
    expect(before.journey.stage).toBe('Invitation approved');
    const book = await ok('POST', '/api/public/booking', { segment_id: 'seg-demo', date: new Date(Date.parse(`${nyToday()}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10), start_min: 1200, party_size: 2 }, 'member');
    expect(book.status).toBe('awaiting_payment');
    await ok('POST', `/api/portal/reservations/${book.reference}/pay`, {}, 'member');
    expect((await ok('POST', `/api/portal/reservations/${book.reference}/pay`, {}, 'member')).duplicate).toBe(true);
    expect(db.prepare("SELECT COUNT(*) n FROM payments WHERE kind='reservation_fee' AND status='succeeded'").get().n).toBe(1);
    // The arrival is today in real use; move the demo booking to today.
    db.prepare('UPDATE reservations SET service_date=? WHERE reference=?').run(nyToday(), book.reference);

    // Corporate member: books today, then the concierge checks them in.
    const gift = await ok('POST', '/api/public/booking', { segment_id: 'seg-demo', date: new Date(Date.parse(`${nyToday()}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10), start_min: 1140, party_size: 2 }, 'employee');
    db.prepare('UPDATE reservations SET service_date=? WHERE reference=?').run(nyToday(), gift.reference);
    const found = await ok('POST', '/api/concierge/verify', { code: gift.reference }, 'concierge');
    expect(found).toMatchObject({ valid: true, name: 'Daniel Mathew' });
    const rid = found.reservation.id;
    await ok('POST', `/api/concierge/reservations/${rid}`, { action: 'arrive' }, 'concierge');
    expect((await call('POST', `/api/concierge/reservations/${rid}`, { action: 'arrive' }, 'concierge')).status).toBeGreaterThanOrEqual(400);

    // Host runs the five chapters.
    const batch = await ok('POST', '/api/journey/batches', {}, 'host');
    const bid = batch.id ?? (await ok('GET', '/api/journey', null, 'host')).batches.find((b) => b.status === 'waiting').id;
    await ok('POST', `/api/journey/batches/${bid}/assign`, { reservation_id: rid }, 'host');
    await ok('POST', `/api/journey/batches/${bid}/action`, { action: 'start' }, 'host');
    for (let i = 0; i < 4; i++) await ok('POST', `/api/journey/batches/${bid}/action`, { action: 'next' }, 'host');
    await ok('POST', `/api/journey/batches/${bid}/action`, { action: 'complete' }, 'host');
    const table = (await ok('GET', '/api/service/floor', null, 'waiter')).tables.find((t) => t.label === 'T04');
    await ok('POST', '/api/journey/seat', { reservation_id: rid, table_id: table.id }, 'host');

    // Waiter orders, kitchen cooks, waiter serves and applies the coin.
    const order = await ok('POST', '/api/service/orders', { table_id: table.id }, 'waiter');
    const floor = await ok('GET', '/api/service/floor', null, 'waiter');
    const dish = floor.menu.flatMap((c) => c.items).find((i) => i.name === 'Demo Karimeen Pollichathu');
    await ok('POST', `/api/service/orders/${order.id}/items`, { item_id: dish.id, qty: 8, modifiers: [], note: '' }, 'waiter');   // $256
    await ok('POST', `/api/service/orders/${order.id}/send`, {}, 'waiter');
    let item = (await ok('GET', `/api/service/orders/${order.id}`, null, 'waiter')).items[0];
    for (const action of ['accept', 'start', 'ready']) await ok('POST', `/api/kitchen/items/${item.id}`, { action }, 'kitchen');
    await ok('POST', `/api/service/items/${item.id}/served`, {}, 'waiter');
    await ok('POST', `/api/service/orders/${order.id}/bill`, {}, 'waiter');
    const bill = await ok('GET', `/api/service/orders/${order.id}`, null, 'waiter');
    const coin = bill.coins.find((c) => c.serial === 'TS252-CORP-003');
    await ok('POST', `/api/service/orders/${order.id}/redeem`, { coin_id: coin.id }, 'waiter');
    expect((await call('POST', `/api/service/orders/${order.id}/redeem`, { coin_id: coin.id }, 'waiter')).status).toBeGreaterThanOrEqual(400);
    expect((await ok('GET', `/api/service/orders/${order.id}`, null, 'waiter')).order.due_cents).toBe(5600);
    await ok('POST', `/api/service/orders/${order.id}/settle`, { method: 'sandbox', tip_cents: 500 }, 'waiter');

    // Finance, customer history and management all see it.
    const fin = await ok('GET', '/api/finance/overview', null, 'finance');
    expect(fin.redemptions.some((r) => r.serial === 'TS252-CORP-003' && r.amount_cents === -20000)).toBe(true);
    expect(fin.reconciliation.mismatched).toEqual([]);
    const after = await ok('GET', '/api/portal/overview', null, 'employee');
    expect(after.balance_cents).toBe(0);
    expect(after.reservations.find((r) => r.reference === gift.reference).status).toBe('completed');
    expect((await ok('GET', '/api/management/overview', null, 'owner')).stats.redeemed_cents).toBeGreaterThanOrEqual(60000);
  });

  it('keeps a refund maker-checker', async () => {
    const fin = await ok('GET', '/api/finance/overview', null, 'finance');
    const paid = fin.payments.find((p) => p.status === 'succeeded');
    await ok('POST', '/api/approvals', { kind: 'refund', subject_id: paid.receipt_no, amount_cents: paid.amount_cents, reason: 'Test' }, 'finance');
    const ap = (await ok('GET', '/api/finance/overview', null, 'finance')).approvals.find((a) => a.status === 'pending');
    expect((await call('POST', `/api/approvals/${ap.id}`, { decision: 'approve' }, 'finance')).status).toBeGreaterThanOrEqual(400);
    await ok('POST', `/api/approvals/${ap.id}`, { decision: 'approve' }, 'owner');
  });

  it('sales: move a lead, quote, close and request an invoice without touching money', async () => {
    const d = await ok('GET', '/api/sales/overview', null, 'sales');
    const lead = d.leads.find((l) => l.stage === 'new');
    await ok('PATCH', `/api/sales/leads/${lead.id}`, { stage: 'negotiation' }, 'sales');
    await ok('POST', `/api/sales/leads/${lead.id}/proposals`, { package_id: 'pkg-10' }, 'sales');
    await ok('POST', `/api/sales/leads/${lead.id}/close`, {}, 'sales');
    const order = (await ok('GET', '/api/sales/overview', null, 'sales')).orders.find((o) => o.status === 'draft');
    expect((await call('POST', `/api/admin/corporate/orders/${order.id}/payment`, { amount_cents: 1, method: 'sandbox' }, 'sales')).status).toBeGreaterThanOrEqual(400);
    await ok('POST', `/api/sales/orders/${order.id}/request`, { kind: 'invoice' }, 'sales');
    await ok('POST', `/api/admin/corporate/orders/${order.id}/invoice`, {}, 'finance');
    await ok('POST', `/api/admin/corporate/orders/${order.id}/payment`, { amount_cents: order.price_cents, method: 'sandbox' }, 'finance');
  });

  it('corporate admin assigns a coin and the recipient can activate', async () => {
    const r = await ok('POST', '/api/portal/corporate/assign', { name: 'New Recipient', email: 'recipient@ts252.test' }, 'corporate');
    expect(r.activation_code).toBeTruthy();
    expect(r.invite_link).toMatch(/\/reset\?token=/);
  });

  it('logout and reset work', async () => {
    const users = await ok('GET', '/api/users?q=kitchen', null, 'admin');
    const k = users.users.find((u) => u.email === 'kitchen@ts252.test');
    const { link } = await ok('POST', `/api/users/${k.kind}/${k.id}`, { action: 'reset' }, 'admin');
    await ok('POST', '/api/auth/reset', { token: new URL(link, 'http://x').searchParams.get('token'), password: 'a brand new passphrase' });
    expect((await call('GET', '/api/kitchen/tickets', null, 'kitchen')).status).toBe(401);   // old session revoked
    creds['kitchen@ts252.test'] = 'a brand new passphrase';
    await login('kitchen');
    await ok('POST', '/api/auth/logout', {}, 'kitchen');
    expect((await call('GET', '/api/kitchen/tickets', null, 'kitchen')).status).toBe(401);
  });
});
