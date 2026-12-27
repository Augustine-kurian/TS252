import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { hashPassword, uuid, nowIso } from './security.js';

let db, handle, n = 0;
const PW = 'correct horse battery';
async function call(method, path, body, cookie, addr) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x.test', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: addr || `8.8.${Math.floor(++n / 250)}.${n % 250}` } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s ?? ''; } };
  await handle(req, res);
  let json = null; try { json = out ? JSON.parse(out) : null; } catch { /* */ }
  return { status: res.statusCode, json, headers: h };
}
const addUser = (email, role) => db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, 'x', hashPassword(PW), role, nowIso(), nowIso());
const staff = async (role = 'super_admin') => { const e = `${role}@x.com`; addUser(e, role); return (await call('POST', '/api/admin/login', { email: e, password: PW })).headers['set-cookie'].split(';')[0]; };
const signup = (email = 'guest@x.com', password = PW, name = 'Guest One') => call('POST', '/api/public/members/signup', { email, password, name, phone: '+1 212 555 0100' });
const mlogin = async (email = 'guest@x.com', password = PW) => call('POST', '/api/public/members/login', { email, password });
const ck = (r) => r.headers['set-cookie'].split(';')[0];

beforeEach(() => { db = openDb(':memory:'); handle = createApi(db); });

describe('member accounts', () => {
  it('signs up, logs in and sees an unverified account with no personal data', async () => {
    expect((await signup()).status).toBe(200);
    const row = db.prepare('SELECT password_hash FROM member_accounts').get();
    expect(row.password_hash).toMatch(/^scrypt\$/);
    expect(row.password_hash).not.toContain(PW);
    const l = await mlogin();
    expect(l.status).toBe(200);
    expect(l.headers['set-cookie']).toMatch(/HttpOnly/);
    expect(l.headers['set-cookie']).toMatch(/SameSite=Strict/);
    const me = (await call('GET', '/api/public/members/me', null, ck(l))).json.member;
    expect(me.verified).toBe(false);
    expect(me.reservations).toBeUndefined();
    expect(me.coins).toBeUndefined();
  });

  it('validates input and never stores a weak or malformed signup', async () => {
    expect((await signup('guest@x.com', 'short')).status).toBe(400);
    expect((await signup('not-an-email')).status).toBe(400);
    expect((await signup('guest@x.com', PW, 'x')).status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) c FROM member_accounts').get().c).toBe(0);
  });

  it('refuses an existing email and does not overwrite that account', async () => {
    await signup('guest@x.com', PW);
    const again = await signup('guest@x.com', 'a totally different password');
    expect(again.status).toBe(409);
    expect((await mlogin('guest@x.com', 'a totally different password')).status).toBe(401);
    expect((await mlogin()).status).toBe(200);
  });

  it('wrong password and unknown email look identical; five failures lock the account', async () => {
    await signup();
    const a = await mlogin('guest@x.com', 'wrong password here');
    const b = await mlogin('nobody@x.com', 'wrong password here');
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.json.error).toBe(b.json.error);
    for (let i = 0; i < 4; i++) await mlogin('guest@x.com', 'wrong password here');
    expect((await mlogin()).status).toBe(423);
  });

  it('a staff cookie is not a member session and a member cookie opens no admin route', async () => {
    const s = await staff();
    expect((await call('GET', '/api/public/members/me', null, s)).json.member).toBeNull();
    await signup();
    const m = ck(await mlogin());
    expect((await call('GET', '/api/admin/members', null, m)).status).toBe(401);
    expect((await call('GET', '/api/admin/registrations', null, m)).status).toBe(401);
  });

  it('shows reservations, membership and coin balance only after staff verify, and only the member\'s own', async () => {
    const s = await staff();
    await signup('guest@x.com'); await signup('other@x.com', PW, 'Other Person');
    const gid = (e) => db.prepare('SELECT id FROM guests WHERE email=?').get(e).id;
    const now = nowIso();
    const res = (g, ref, name) => db.prepare("INSERT INTO reservations (id,reference,guest_id,guest_name,email,party_size,pool,category,source,service_date,start_min,duration_min,status,created_at,updated_at) VALUES (?,?,?,?,?,?,'public','public','admin','2030-01-01',1200,120,'confirmed',?,?)").run(uuid(), ref, g, name, null, 2, now, now);
    res(gid('guest@x.com'), 'RES-MINE', 'Guest One'); res(gid('other@x.com'), 'RES-THEIRS', 'Other Person');
    db.prepare("INSERT INTO coins (id,serial,coin_type,status,face_value_cents,balance_cents,guest_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)").run(uuid(), 'TS-VIP-000123', 'vip', 'activated', 10000, 7500, gid('guest@x.com'), now, now);
    const m = ck(await mlogin());
    expect((await call('GET', '/api/public/members/me', null, m)).json.member.reservations).toBeUndefined();
    const id = db.prepare("SELECT id FROM member_accounts WHERE email='guest@x.com'").get().id;
    expect((await call('POST', `/api/admin/members/${id}/verify`, {}, s)).status).toBe(200);
    const me = (await call('GET', '/api/public/members/me', null, m)).json.member;
    expect(me.verified).toBe(true);
    expect(me.reservations.map((r) => r.reference)).toEqual(['RES-MINE']);
    expect(me.coins).toEqual([{ last4: '0123', status: 'activated', balance_cents: 7500, expires_at: null }]);
    expect(JSON.stringify(me)).not.toContain('TS-VIP-000123');
  });

  it('staff need permission to verify; concierge cannot', async () => {
    await signup();
    const id = db.prepare('SELECT id FROM member_accounts').get().id;
    const c = await staff('concierge');
    expect((await call('POST', `/api/admin/members/${id}/verify`, {}, c)).status).toBe(403);
    expect(db.prepare('SELECT verified FROM member_accounts').get().verified).toBe(0);
  });

  it('logout ends the session; disabling an account ends it too', async () => {
    const s = await staff();
    await signup();
    const m = ck(await mlogin());
    await call('POST', '/api/public/members/logout', {}, m);
    expect((await call('GET', '/api/public/members/me', null, m)).json.member).toBeNull();
    const m2 = ck(await mlogin());
    const id = db.prepare('SELECT id FROM member_accounts').get().id;
    await call('POST', `/api/admin/members/${id}/active`, { active: false }, s);
    expect((await call('GET', '/api/public/members/me', null, m2)).json.member).toBeNull();
    expect((await mlogin()).status).toBe(401);
  });

  it('changing the password needs the current one and signs out other sessions', async () => {
    await signup();
    const m = ck(await mlogin()); const other = ck(await mlogin());
    expect((await call('POST', '/api/public/members/password', { current: 'nope nope nope', next: 'brand new password 1' }, m)).status).toBe(400);
    expect((await call('POST', '/api/public/members/password', { current: PW, next: 'short' }, m)).status).toBe(400);
    expect((await call('POST', '/api/public/members/password', { current: PW, next: 'brand new password 1' }, m)).status).toBe(200);
    expect((await call('GET', '/api/public/members/me', null, other)).json.member).toBeNull();
    expect((await mlogin('guest@x.com', PW)).status).toBe(401);
    expect((await mlogin('guest@x.com', 'brand new password 1')).status).toBe(200);
  });

  it('audit log never contains a password', async () => {
    await signup(); await mlogin();
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_logs').all())).not.toContain(PW);
  });
});
