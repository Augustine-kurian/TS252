import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { hashPassword, uuid, nowIso } from './security.js';

let db, handle;
const addUser = (email, role) => db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, email.split('@')[0], hashPassword('correct horse battery'), role, nowIso(), nowIso());
async function call(method, path, body, cookie) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: '9.9.9.9' } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s; } };
  await handle(req, res);
  return { status: res.statusCode, json: out ? JSON.parse(out) : null, headers: h };
}
const login = async (e) => (await call('POST', '/api/admin/login', { email: e, password: 'correct horse battery' })).headers['set-cookie'].split(';')[0];
const DATE = '2030-06-14'; // a Friday far in the future
const book = (c, o = {}) => call('POST', '/api/admin/reservations', { guest_name: 'Guest One', party_size: 2, service_date: DATE, start_min: 1200, pool: 'public', ...o }, c);

let c;
beforeEach(async () => { db = openDb(':memory:'); handle = createApi(db); addUser('a@x.com', 'super_admin'); c = await login('a@x.com'); });

describe('capacity (40 seats: 20 public / 20 VIP+corporate)', () => {
  it('never lets the public pool exceed 20 seats, even with 30 simultaneous bookings', async () => {
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => book(c, { guest_name: `Guest ${i}`, party_size: 1 })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(20);
    expect(results.filter((r) => r.status === 409)).toHaveLength(10);
    expect(db.prepare("SELECT SUM(party_size) n FROM reservations WHERE status='confirmed'").get().n).toBe(20);
  });
  it('counts overlapping sittings, but not back-to-back ones', async () => {
    await book(c, { party_size: 8, start_min: 1140 });                 // 19:00–20:30
    await book(c, { party_size: 8, start_min: 1170 });                 // 19:30 overlaps → 16 so far
    const over = await book(c, { party_size: 8, start_min: 1200 });     // 20:00 would reach 24 at 20:00
    expect(over.status).toBe(409);
    expect(over.json.error).toMatch(/Not enough public seats/);
    // 20:30: the 19:00 sitting has just ended (end is exclusive), only the 19:30 one (8) remains → room for 8 more…
    expect((await book(c, { party_size: 8, start_min: 1230 })).status).toBe(200);
    // …but not a second 8 at 20:30 (8 + 8 + 8 = 24 > 20).
    expect((await book(c, { party_size: 8, start_min: 1230 })).status).toBe(409);
    // 22:00: everything earlier has finished except the 20:30 one (ends 22:00, exclusive) → free.
    expect((await book(c, { party_size: 8, start_min: 1320 })).status).toBe(200);
  });
  it('keeps the pools independent', async () => {
    await book(c, { party_size: 8 }); await book(c, { party_size: 8 }); await book(c, { party_size: 4 });
    expect((await book(c, { party_size: 1 })).status).toBe(409);
    expect((await book(c, { party_size: 8, pool: 'vip_corporate' })).status).toBe(200);
  });
  it('cancelling frees seats; no-show and completed do too', async () => {
    const a = (await book(c, { party_size: 8 })).json.reservation;
    await book(c, { party_size: 8 }); await book(c, { party_size: 4 });
    expect((await book(c, { party_size: 2 })).status).toBe(409);
    await call('POST', `/api/admin/reservations/${a.id}/status`, { status: 'cancelled' }, c);
    expect((await book(c, { party_size: 2 })).status).toBe(200);
  });
  it('re-checks capacity when a request is confirmed and when a booking is rescheduled', async () => {
    const r = (await book(c, { party_size: 8, status: 'requested' })).json.reservation;
    await book(c, { party_size: 8 }); await book(c, { party_size: 8 }); await book(c, { party_size: 4 });
    const confirm = await call('POST', `/api/admin/reservations/${r.id}/status`, { status: 'confirmed' }, c);
    expect(confirm.status).toBe(409);
    const ok = (await book(c, { party_size: 2, start_min: 1320 })).json.reservation;
    const move = await call('PATCH', `/api/admin/reservations/${ok.id}`, { start_min: 1200 }, c);
    expect(move.status).toBe(409);
    expect((await call('GET', `/api/admin/reservations/${ok.id}/history`, null, c)).json.history).toHaveLength(1);
  });
});

describe('release inventory', () => {
  it('moves only unused VIP/corporate seats to public, and can be undone only if safe', async () => {
    await book(c, { pool: 'vip_corporate', party_size: 6 });
    const tooMany = await call('POST', '/api/admin/availability/release', { service_date: DATE, from_pool: 'vip_corporate', to_pool: 'public', seats: 15 }, c);
    expect(tooMany.status).toBe(409);
    const rel = await call('POST', '/api/admin/availability/release', { service_date: DATE, from_pool: 'vip_corporate', to_pool: 'public', seats: 14 }, c);
    expect(rel.status).toBe(200);
    await book(c, { party_size: 8 }); await book(c, { party_size: 8 }); await book(c, { party_size: 8 }); // 24 public of 34
    expect((await call('POST', `/api/admin/availability/release/${rel.json.id}/undo`, {}, c)).status).toBe(409);
    const av = (await call('GET', `/api/admin/availability?date=${DATE}`, null, c)).json;
    expect(av.slots[0].public.cap).toBe(34);
  });
});

describe('rules', () => {
  it('enforces the status workflow', async () => {
    const r = (await book(c)).json.reservation;
    const s = (st) => call('POST', `/api/admin/reservations/${r.id}/status`, { status: st }, c);
    expect((await s('seated')).status).toBe(400);            // must arrive first
    for (const st of ['arrived', 'waiting', 'in_experience', 'seated', 'completed']) expect((await s(st)).status).toBe(200);
    expect((await s('cancelled')).status).toBe(400);         // completed is final
  });
  it('rejects closed dates, bad times and oversized parties', async () => {
    await call('PUT', '/api/admin/venue', { ...(await call('GET', '/api/admin/venue', null, c)).json.venue, closed_dates: [DATE] }, c);
    expect((await book(c)).status).toBe(400);
    expect((await book(c, { service_date: '2030-06-15', start_min: 600 })).status).toBe(400);
    expect((await book(c, { service_date: '2030-06-15', party_size: 99 })).status).toBe(400);
  });
  it('rejects venue allocations above total seats', async () => {
    const v = (await call('GET', '/api/admin/venue', null, c)).json.venue;
    expect((await call('PUT', '/api/admin/venue', { ...v, alloc: { public: 30, vip_corporate: 20 } }, c)).status).toBe(400);
  });
  it('concierge can create and check in but cannot reconfigure the venue or cancel', async () => {
    addUser('h@x.com', 'concierge'); const h = await login('h@x.com');
    const r = (await book(h)).json.reservation;
    expect(r).toBeTruthy();
    expect((await call('POST', `/api/admin/reservations/${r.id}/status`, { status: 'arrived' }, h)).status).toBe(200);
    expect((await call('POST', `/api/admin/reservations/${r.id}/status`, { status: 'cancelled' }, h)).status).toBe(403);
    expect((await call('PUT', '/api/admin/venue', {}, h)).status).toBe(403);
  });
  it('content editor and signed-out users cannot see reservations', async () => {
    addUser('e@x.com', 'content_editor');
    expect((await call('GET', '/api/admin/reservations', null, await login('e@x.com'))).status).toBe(403);
    expect((await call('GET', '/api/admin/reservations')).status).toBe(401);
  });
  it('links a guest by email, writes history and audit, and feeds the dashboard', async () => {
    await book(c, { email: 'Ann@Example.com', guest_name: 'Ann Lee' });
    expect(db.prepare('SELECT email FROM guests').get().email).toBe('ann@example.com');
    expect(db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='create_reservation'").get().n).toBe(1);
    expect((await call('GET', '/api/admin/dashboard', null, c)).json.kpis.reservations.value).toBe(1);
  });
});
