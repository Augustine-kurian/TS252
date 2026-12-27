import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { hashPassword, uuid, nowIso } from './security.js';

let db, handle, n = 0;
const PW = 'correct horse battery';
async function call(method, path, body, cookie) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x.test', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: `6.6.${Math.floor(++n / 250)}.${n % 250}` } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s ?? ''; } };
  await handle(req, res);
  let json = null; try { json = out ? JSON.parse(out) : null; } catch { /* */ }
  return { status: res.statusCode, json, headers: h, text: out };
}
const addUser = (email, role, pw = PW) => db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, email.split('@')[0], hashPassword(pw), role, nowIso(), nowIso());
const login = async (email, pw = PW) => { const r = await call('POST', '/api/admin/login', { email, password: pw }); return { ck: r.headers['set-cookie']?.split(';')[0], r }; };
const as = async (role) => { addUser(`${role}@x.com`, role); return (await login(`${role}@x.com`)).ck; };
const uid = (e) => db.prepare('SELECT id FROM users WHERE email=?').get(e).id;
const now = nowIso();
const guest = (email, name = 'Guest One') => { const id = uuid(); db.prepare('INSERT INTO guests (id,email,full_name,category,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(id, email, name, 'public', now, now); return id; };
const resv = (g, ref, { date = '2030-03-01', start = 1200, dur = 120, size = 2, status = 'confirmed', table = null } = {}) => { const id = uuid(); db.prepare("INSERT INTO reservations (id,reference,guest_id,guest_name,party_size,pool,category,source,service_date,start_min,duration_min,status,table_label,created_at,updated_at) VALUES (?,?,?,?,?,'public','public','admin',?,?,?,?,?,?,?)").run(id, ref, g, 'Guest', size, date, start, dur, status, table, now, now); return id; };

beforeEach(() => { db = openDb(':memory:'); handle = createApi(db); });

describe('staff management', () => {
  it('creates staff with a one-time temporary password that must be changed', async () => {
    const sa = await as('super_admin');
    const c = await call('POST', '/api/admin/staff', { email: 'New@X.com', name: 'New Person', role: 'concierge' }, sa);
    expect(c.status).toBe(200);
    expect(c.json.temp_password.length).toBeGreaterThanOrEqual(12);
    expect(db.prepare('SELECT password_hash FROM users WHERE email=?').get('new@x.com').password_hash).not.toContain(c.json.temp_password);
    const l = await login('new@x.com', c.json.temp_password);
    expect(l.r.json.user.must_change).toBe(true);
    expect((await call('POST', '/api/admin/password', { current: c.json.temp_password, next: 'short' }, l.ck)).status).toBe(400);
    expect((await call('POST', '/api/admin/password', { current: c.json.temp_password, next: 'a brand new long password' }, l.ck)).status).toBe(200);
    expect((await call('GET', '/api/admin/me', null, l.ck)).status).toBeLessThan(500);
    expect((await login('new@x.com', 'a brand new long password')).r.json.user.must_change).toBe(false);
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_logs').all())).not.toContain(c.json.temp_password);
  });
  it('only staff.manage can manage staff; rejects bad input and duplicates', async () => {
    const sa = await as('super_admin'); const own = await as('owner');
    expect((await call('GET', '/api/admin/staff', null, own)).status).toBe(403);
    expect((await call('POST', '/api/admin/staff', { email: 'bad', name: 'X Y', role: 'owner' }, sa)).status).toBe(400);
    expect((await call('POST', '/api/admin/staff', { email: 'a@b.com', name: 'X Y', role: 'god' }, sa)).status).toBe(400);
    expect((await call('POST', '/api/admin/staff', { email: 'owner@x.com', name: 'X Y', role: 'owner' }, sa)).status).toBe(400);
  });
  it('cannot disable yourself or the last super admin; disabling ends sessions', async () => {
    const sa = await as('super_admin'); const con = await as('concierge');
    expect((await call('PATCH', `/api/admin/staff/${uid('super_admin@x.com')}`, { active: false }, sa)).status).toBe(400);
    addUser('second@x.com', 'super_admin');
    expect((await call('PATCH', `/api/admin/staff/${uid('second@x.com')}`, { role: 'owner' }, sa)).status).toBe(200);
    expect((await call('PATCH', `/api/admin/staff/${uid('concierge@x.com')}`, { active: false }, sa)).status).toBe(200);
    expect((await call('GET', '/api/admin/dashboard', null, con)).status).toBe(401);
    expect((await login('concierge@x.com')).r.status).toBe(401);
  });
  it('reset gives a new temporary password, signs the person out and clears lockout', async () => {
    const sa = await as('super_admin'); const con = await as('concierge');
    const r = await call('POST', `/api/admin/staff/${uid('concierge@x.com')}/reset-password`, {}, sa);
    expect((await call('GET', '/api/admin/dashboard', null, con)).status).toBe(401);
    expect((await login('concierge@x.com')).r.status).toBe(401);
    expect((await login('concierge@x.com', r.json.temp_password)).r.json.user.must_change).toBe(true);
  });
  it('changing your own password needs the current one and keeps this session only', async () => {
    const a = await as('owner');
    const b = (await login('owner@x.com')).ck;
    expect((await call('POST', '/api/admin/password', { current: 'wrong password!!', next: 'another long password' }, a)).status).toBe(400);
    expect((await call('POST', '/api/admin/password', { current: PW, next: 'another long password' }, a)).status).toBe(200);
    expect((await call('GET', '/api/admin/dashboard', null, a)).status).toBe(200);
    expect((await call('GET', '/api/admin/dashboard', null, b)).status).toBe(401);
  });
});

describe('guest directory', () => {
  it('lists, searches and shows one guest\'s full history; edits and notes are audited', async () => {
    const sa = await as('super_admin');
    const g = guest('amy@x.com', 'Amy Adams'); guest('bob@x.com', 'Bob Brown');
    resv(g, 'R1', { status: 'completed' }); resv(g, 'R2');
    db.prepare("INSERT INTO guest_consents VALUES (?,?,?,?,?,?)").run(uuid(), g, 'marketing_email', 1, 'form', now);
    const list = await call('GET', '/api/admin/guests?q=amy', null, sa);
    expect(list.json.total).toBe(1);
    expect(list.json.rows[0]).toMatchObject({ reservations: 2, visits: 1, marketing_consent: 1 });
    const d = (await call('GET', `/api/admin/guests/${g}`, null, sa)).json;
    expect(d.reservations).toHaveLength(2); expect(d.consents[0].kind).toBe('marketing_email');
    expect((await call('POST', `/api/admin/guests/${g}/notes`, { body: 'Prefers the corner table' }, sa)).status).toBe(200);
    expect((await call('PATCH', `/api/admin/guests/${g}`, { phone: '555-0100', city: 'Queens' }, sa)).status).toBe(200);
    const after = (await call('GET', `/api/admin/guests/${g}`, null, sa)).json;
    expect(after.notes[0].body).toMatch(/corner/); expect(after.guest.city).toBe('Queens');
    expect(db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action='update_guest'").get().c).toBe(1);
  });
  it('read-only roles cannot edit and anonymous users see nothing', async () => {
    const an = await as('readonly_analyst'); const g = guest('amy@x.com');
    expect((await call('GET', '/api/admin/guests')).status).toBe(401);
    expect((await call('GET', '/api/admin/guests', null, an)).status).toBe(200);
    expect((await call('PATCH', `/api/admin/guests/${g}`, { city: 'X' }, an)).status).toBe(403);
    expect((await call('POST', `/api/admin/guests/${g}/notes`, { body: 'x' }, an)).status).toBe(403);
  });
});

describe('reports', () => {
  it('counts registrations and reservations in the range, computes no-show rate, hides coins without permission', async () => {
    const sa = await as('super_admin'); const mk = await as('marketing_manager');
    const g = guest('a@x.com');
    db.prepare("INSERT INTO registrations (id,reference,guest_id,status,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").run(uuid(), 'RR1', g, 'new', 'poster', now, now);
    resv(g, 'A', { status: 'completed', size: 4 }); resv(g, 'B', { status: 'no_show' }); resv(g, 'C', { status: 'cancelled' }); resv(g, 'D', { date: '2031-01-01' });
    const rep = (await call('GET', '/api/admin/reports?from=2030-03-01&to=2030-03-31', null, sa)).json;
    expect(rep.reservations.total).toBe(3); expect(rep.reservations.covers).toBe(4);
    expect(rep.reservations.no_show_rate).toBe(50);
    expect(rep.coins).not.toBeNull();
    const rep2 = (await call('GET', '/api/admin/reports', null, sa)).json;
    expect(rep2.registrations.total).toBe(1); expect(rep2.registrations.by_source[0].key).toBe('poster');
    expect((await call('GET', '/api/admin/reports', null, mk)).json.coins).toBeNull();
    expect((await call('GET', '/api/admin/reports?from=2030-05-01&to=2030-04-01', null, sa)).status).toBe(400);
  });
  it('CSV export needs export permission and neutralises spreadsheet formulas', async () => {
    const sa = await as('super_admin'); const an = await as('readonly_analyst');
    const g = guest('a@x.com'); const id = resv(g, 'EXP1'); db.prepare("UPDATE reservations SET guest_name='=HYPERLINK(\"x\")' WHERE id=?").run(id);
    expect((await call('GET', '/api/admin/reports/reservations.csv?from=2030-03-01&to=2030-03-31', null, an)).status).toBe(403);
    const r = await call('GET', '/api/admin/reports/reservations.csv?from=2030-03-01&to=2030-03-31', null, sa);
    expect(r.text).toContain('EXP1'); expect(r.text).not.toMatch(/^=|,=HYPER/m);
  });
});

describe('launch planner, settings and integrations', () => {
  it('tasks go through their lifecycle and readiness reflects real state, never claiming email is connected', async () => {
    const sa = await as('super_admin'); const ro = await as('readonly_analyst');
    const t = (await call('POST', '/api/admin/launch/tasks', { title: 'Approve templates', owner: 'Augustine', due_date: '2030-01-05' }, sa)).json;
    expect((await call('PATCH', `/api/admin/launch/tasks/${t.id}`, { status: 'done' }, sa)).status).toBe(200);
    expect(db.prepare('SELECT done_at FROM launch_tasks').get().done_at).toBeTruthy();
    expect((await call('PATCH', `/api/admin/launch/tasks/${t.id}`, { status: 'bogus' }, sa)).status).toBe(400);
    expect((await call('POST', '/api/admin/launch/tasks', { title: 'x' }, sa)).status).toBe(400);
    expect((await call('POST', '/api/admin/launch/tasks', { title: 'Nope nope' }, ro)).status).toBe(403);
    const starter = (await call('POST', '/api/admin/launch/starter', {}, sa)).json.added;
    expect((await call('POST', '/api/admin/launch/starter', {}, sa)).json.added).toBe(0);
    expect(starter).toBeGreaterThan(3);
    const l = (await call('GET', '/api/admin/launch', null, ro)).json;
    const by = Object.fromEntries(l.readiness.map((r) => [r.key, r.ok]));
    expect(by.email).toBe(false); expect(by.templates).toBe(false); expect(by.domain).toBe(false); expect(by.admin).toBe(true);
    expect((await call('DELETE', `/api/admin/launch/tasks/${t.id}`, null, sa)).status).toBe(200);
  });
  it('settings validate and are permissioned; integrations never report a connected provider', async () => {
    const sa = await as('super_admin'); const con = await as('concierge');
    expect((await call('PUT', '/api/admin/settings/general', { contact_email: 'nope' }, sa)).status).toBe(400);
    expect((await call('PUT', '/api/admin/settings/general', { launch_date: '2030-13-45' }, sa)).status).toBe(400);
    expect((await call('PUT', '/api/admin/settings/general', { venue_name: 'TS252', contact_email: 'hi@x.com', launch_date: '2030-05-01' }, sa)).status).toBe(200);
    expect((await call('GET', '/api/admin/settings/general', null, sa)).json.values.venue_name).toBe('TS252');
    expect((await call('GET', '/api/admin/settings/general', null, con)).status).toBe(403);
    const ints = (await call('GET', '/api/admin/integrations', null, sa)).json.rows;
    expect(ints.find((i) => i.id === 'payments')).toBeUndefined();
    expect(ints.find((i) => i.id === 'email').status).toBe('test_mode');
    expect(ints.some((i) => i.status === 'connected')).toBe(false);
  });
});

describe('seating', () => {
  it('manages tables and enforces clashes, size and permissions on the server', async () => {
    const sa = await as('super_admin'); const mk = await as('marketing_manager');
    const t1 = (await call('POST', '/api/admin/seating/tables', { label: 't1', seats: 4, zone: 'Main' }, sa)).json.id;
    await call('POST', '/api/admin/seating/tables', { label: 'T2', seats: 2 }, sa);
    expect((await call('POST', '/api/admin/seating/tables', { label: 'T1', seats: 4 }, sa)).status).toBe(400);
    expect((await call('POST', '/api/admin/seating/tables', { label: 'T9', seats: 0 }, sa)).status).toBe(400);
    expect((await call('POST', '/api/admin/seating/tables', { label: 'T9', seats: 4 }, mk)).status).toBe(403);
    const g = guest('a@x.com');
    const a = resv(g, 'A', { start: 1200, size: 4 }), b = resv(g, 'B', { start: 1260, size: 2 }), c = resv(g, 'C', { start: 1500, size: 2 }), d = resv(g, 'D', { size: 6, start: 600 });
    expect((await call('POST', '/api/admin/seating/assign', { reservation_id: a, table_label: 'T1' }, sa)).status).toBe(200);
    const clash = await call('POST', '/api/admin/seating/assign', { reservation_id: b, table_label: 'T1' }, sa);
    expect(clash.status).toBe(409); expect(clash.json.error).toMatch(/already taken/);
    expect((await call('POST', '/api/admin/seating/assign', { reservation_id: c, table_label: 'T1' }, sa)).status).toBe(200);   // later, no overlap
    const over = await call('POST', '/api/admin/seating/assign', { reservation_id: d, table_label: 'T1' }, sa);
    expect(over.status).toBe(409); expect(over.json.info.oversize).toBe(true);
    expect((await call('POST', '/api/admin/seating/assign', { reservation_id: d, table_label: 'T1', force: true }, sa)).status).toBe(200);
    expect((await call('POST', '/api/admin/seating/assign', { reservation_id: d, table_label: 'NOPE' }, sa)).status).toBe(400);
    const plan = (await call('GET', '/api/admin/seating/plan?date=2030-03-01', null, sa)).json;
    expect(plan.reservations.filter((r) => r.table_label === 'T1')).toHaveLength(3);
    expect((await call('POST', '/api/admin/seating/assign', { reservation_id: a, table_label: null }, sa)).status).toBe(200);
    expect((await call('PATCH', `/api/admin/seating/tables/${t1}`, { active: false }, sa)).status).toBe(200);
    expect((await call('POST', '/api/admin/seating/assign', { reservation_id: b, table_label: 'T1' }, sa)).status).toBe(400);
  });
  it('will not seat a cancelled reservation', async () => {
    const sa = await as('super_admin'); await call('POST', '/api/admin/seating/tables', { label: 'T1', seats: 4 }, sa);
    const x = resv(guest('a@x.com'), 'X', { status: 'cancelled' });
    expect((await call('POST', '/api/admin/seating/assign', { reservation_id: x, table_label: 'T1' }, sa)).status).toBe(400);
  });
});

describe('credits & redemptions', () => {
  it('summarises the ledger and filters by kind; export needs coins.export', async () => {
    const sa = await as('super_admin'); const con = await as('concierge');
    const g = guest('a@x.com'); const cid = uuid();
    db.prepare("INSERT INTO coins (id,serial,coin_type,status,face_value_cents,balance_cents,guest_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)").run(cid, 'S1', 'vip', 'partially_redeemed', 10000, 7000, g, now, now);
    const ins = db.prepare('INSERT INTO coin_transactions (id,coin_id,at,kind,amount_cents,balance_after_cents) VALUES (?,?,?,?,?,?)');
    ins.run(uuid(), cid, now, 'credit_added', 10000, 10000); ins.run(uuid(), cid, now, 'redeemed', -3000, 7000);
    const all = (await call('GET', '/api/admin/credits', null, sa)).json;
    expect(all).toMatchObject({ total: 2, credited_cents: 10000, redeemed_cents: 3000, outstanding_cents: 7000 });
    expect((await call('GET', '/api/admin/credits?kind=redemption', null, sa)).json.rows).toHaveLength(1);
    expect((await call('GET', '/api/admin/credits/export.csv', null, con)).status).toBe(403);
    expect((await call('GET', '/api/admin/credits/export.csv', null, sa)).text).toContain('S1');
  });
});
