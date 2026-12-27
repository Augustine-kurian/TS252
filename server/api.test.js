import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { hashPassword, uuid, nowIso } from './security.js';

let db, handle;
function addUser(email, role, pw = 'correct horse battery') {
  db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, email.split('@')[0], hashPassword(pw), role, nowIso(), nowIso());
}
async function call(method, path, body, cookie) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: '1.1.1.1' } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s; } };
  await handle(req, res);
  let json; try { json = JSON.parse(out); } catch { /* csv */ }
  return { status: res.statusCode, json, text: out, headers: h };
}
async function login(email, pw = 'correct horse battery') {
  const r = await call('POST', '/api/admin/login', { email, password: pw });
  return r.headers['set-cookie']?.split(';')[0];
}

beforeEach(() => { db = openDb(':memory:'); handle = createApi(db); });

describe('registration', () => {
  it('saves a guest, consent separately, and shows it in the dashboard', async () => {
    addUser('boss@x.com', 'super_admin');
    const r = await call('POST', '/api/public/registrations', { name: 'Anu Nair', email: 'Anu@Example.com', marketingConsent: true, attribution: { source: 'Instagram', qr: 'TS252-TSQ-001' } });
    expect(r.status).toBe(200);
    expect(r.json.reference).toMatch(/^TS252-R-/);
    const c = await login('boss@x.com');
    const list = await call('GET', '/api/admin/registrations', null, c);
    expect(list.json.total).toBe(1);
    expect(list.json.rows[0]).toMatchObject({ email: 'anu@example.com', source: 'instagram', qr_ref: 'TS252-TSQ-001', marketing_consent: 1 });
    const dash = await call('GET', '/api/admin/dashboard', null, c);
    expect(dash.json.registrationTarget.total).toBe(1);
  });
  it('dedupes by email and does not reveal that the email existed', async () => {
    const a = await call('POST', '/api/public/registrations', { name: 'Anu Nair', email: 'a@b.co' });
    const b = await call('POST', '/api/public/registrations', { name: 'Anu N', email: 'A@B.co' });
    expect(b.json).toEqual(a.json);
    expect(db.prepare('SELECT COUNT(*) n FROM registrations').get().n).toBe(1);
  });
  it('rejects bad input', async () => {
    expect((await call('POST', '/api/public/registrations', { name: 'A', email: 'nope' })).status).toBe(400);
  });
  it('is refused in teaser mode (no false success)', async () => {
    addUser('boss@x.com', 'super_admin');
    const c = await login('boss@x.com');
    const flags = { registration: true };
    await call('PUT', '/api/admin/site-control/draft', { mode: 'teaser', flags }, c);
    await call('POST', '/api/admin/site-control/publish', {}, c);
    expect((await call('GET', '/api/public/site-config')).json.registration_open).toBe(false);
    expect((await call('POST', '/api/public/registrations', { name: 'Anu Nair', email: 'a@b.co' })).status).toBe(403);
  });
});

describe('auth and permissions', () => {
  it('requires sign-in, hides credentials, and locks after repeated failures', async () => {
    addUser('c@x.com', 'concierge');
    expect((await call('GET', '/api/admin/registrations')).status).toBe(401);
    for (let i = 0; i < 5; i++) await call('POST', '/api/admin/login', { email: 'c@x.com', password: 'wrong' });
    expect((await call('POST', '/api/admin/login', { email: 'c@x.com', password: 'correct horse battery' })).status).toBe(423);
    expect(db.prepare('SELECT password_hash FROM users').get().password_hash).not.toContain('correct');
  });
  it('concierge cannot export, publish or read the audit log; denial is audited', async () => {
    addUser('c@x.com', 'concierge');
    const c = await login('c@x.com');
    expect((await call('GET', '/api/admin/registrations', null, c)).status).toBe(200);
    expect((await call('GET', '/api/admin/registrations/export.csv', null, c)).status).toBe(403);
    expect((await call('POST', '/api/admin/site-control/publish', {}, c)).status).toBe(403);
    expect((await call('GET', '/api/admin/audit', null, c)).status).toBe(403);
    expect(db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE outcome='forbidden'").get().n).toBe(3);
  });
  it('content editor cannot edit guest records', async () => {
    addUser('e@x.com', 'content_editor');
    const c = await login('e@x.com');
    expect((await call('GET', '/api/admin/registrations', null, c)).status).toBe(403);
  });
  it('logout invalidates the session', async () => {
    addUser('a@x.com', 'super_admin');
    const c = await login('a@x.com');
    await call('POST', '/api/admin/logout', {}, c);
    expect((await call('GET', '/api/admin/me', null, c)).status).toBe(401);
  });
  it('refuses cross-origin writes', async () => {
    const req = Readable.from([Buffer.from('{}')]);
    Object.assign(req, { method: 'POST', url: '/api/public/events', headers: { host: 'x', origin: 'https://evil.test' }, socket: {} });
    const res = { setHeader() {}, end() {} }; await handle(req, res);
    expect(res.statusCode).toBe(403);
  });
});

describe('csv export', () => {
  it('neutralises spreadsheet formulas', async () => {
    addUser('a@x.com', 'super_admin');
    await call('POST', '/api/public/registrations', { name: '=HYPERLINK("http://e.test")', email: 'f@b.co' });
    const csv = (await call('GET', '/api/admin/registrations/export.csv', null, await login('a@x.com'))).text;
    expect(csv).toContain(`"'=HYPERLINK`);
  });
});

describe('site control', () => {
  it('draft does not affect live until published; rollback restores', async () => {
    addUser('a@x.com', 'super_admin');
    const c = await login('a@x.com');
    await call('PUT', '/api/admin/site-control/draft', { mode: 'invitation_only', flags: { registration: true } }, c);
    expect((await call('GET', '/api/public/site-config')).json.mode).toBe('pre_launch');
    await call('POST', '/api/admin/site-control/publish', {}, c);
    expect((await call('GET', '/api/public/site-config')).json.mode).toBe('invitation_only');
    await call('PUT', '/api/admin/site-control/draft', { mode: 'live', flags: {} }, c);
    await call('POST', '/api/admin/site-control/publish', {}, c);
    const hist = (await call('GET', '/api/admin/site-control', null, c)).json.history;
    const io = hist.find((h) => h.config.mode === 'invitation_only');
    await call('POST', '/api/admin/site-control/publish', { rollbackTo: io.id }, c);
    expect((await call('GET', '/api/public/site-config')).json.mode).toBe('invitation_only');
  });
});

describe('analytics', () => {
  it('records an anonymous session with source and events', async () => {
    addUser('a@x.com', 'super_admin');
    const sid = uuid();
    await call('POST', '/api/public/events', { sessionId: sid, landing: { path: '/', referrer: 'https://www.instagram.com/x', qr: 'TS252-PENN-001' }, events: [{ name: 'page_view', path: '/home' }, { name: 'BAD NAME' }] });
    const d = (await call('GET', '/api/admin/dashboard', null, await login('a@x.com'))).json;
    expect(d.kpis.visitors.value).toBe(1);
    expect(d.sources[0].source).toBe('instagram.com');
    expect(d.funnel[1].value).toBe(1);
    expect(db.prepare('SELECT COUNT(*) n FROM analytics_events').get().n).toBe(1);
  });
});
