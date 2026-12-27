import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { hashPassword, uuid, nowIso } from './security.js';

let db, handle, c, n = 0;
const addUser = (email, role) => db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, email.split('@')[0], hashPassword('correct horse battery'), role, nowIso(), nowIso());
async function call(method, path, body, cookie) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x.test', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: `6.6.${Math.floor(++n / 250)}.${n % 250}` } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s; } };
  await handle(req, res);
  let json = null; try { json = out ? JSON.parse(out) : null; } catch { /* */ }
  return { status: res.statusCode, json, headers: h };
}
const login = async (e) => (await call('POST', '/api/admin/login', { email: e, password: 'correct horse battery' })).headers['set-cookie'].split(';')[0];
const post = (p, b, ck = c) => call('POST', p, b ?? {}, ck);
const tok = (link) => new URL(link).searchParams.get('token');
const openRequests = async () => { await call('PUT', '/api/admin/site-control/draft', { mode: 'invitation_only', flags: { registration: true, invitation_request: true } }, c); await post('/api/admin/site-control/publish'); };
const request = (name, email, extra = {}) => call('POST', '/api/public/invitation-requests', { name, email, party_size: 2, ...extra });
const entryId = (email) => db.prepare('SELECT w.id FROM waitlist_entries w JOIN guests g ON g.id=w.guest_id WHERE g.email=?').get(email).id;
async function invited(name = 'Anu Nair', email = 'anu@x.test') {
  await request(name, email); const id = entryId(email);
  await post(`/api/admin/waitlist/${id}/decide`, { decision: 'approve' });
  const inv = (await post(`/api/admin/waitlist/${id}/invite`)).json;
  return { id, link: inv.link, token: tok(inv.link), inv };
}
const invRow = (email) => db.prepare('SELECT i.* FROM invitations i JOIN guests g ON g.id=i.guest_id WHERE g.email=? ORDER BY issued_at DESC').get(email);
const DATE = '2030-06-14';
const book = (extra) => post('/api/admin/reservations', { guest_name: 'Anu Nair', party_size: 2, service_date: DATE, start_min: 1200, pool: 'public', ...extra });

beforeEach(async () => { db = openDb(':memory:'); handle = createApi(db); addUser('a@x.com', 'super_admin'); c = await login('a@x.com'); });

describe('requests', () => {
  it('are refused until the switch is on and mode allows, then create one waitlist entry', async () => {
    expect((await request('Anu Nair', 'anu@x.test')).status).toBe(403);
    expect((await call('GET', '/api/public/site-config')).json.invitation_request_open).toBe(false);
    await openRequests();
    expect((await call('GET', '/api/public/site-config')).json.invitation_request_open).toBe(true);
    const a = await request('Anu Nair', 'Anu@X.test'), b = await request('Anu N', 'anu@x.test');
    expect(a.status).toBe(200); expect(b.json).toEqual(a.json);                           // repeat is indistinguishable
    expect(db.prepare('SELECT COUNT(*) n FROM waitlist_entries').get().n).toBe(1);
    expect(db.prepare('SELECT status FROM registrations').get().status).toBe('waitlisted');
    expect((await call('GET', '/api/admin/notifications', null, c)).json.rows[0].title).toBe('New invitation request');
    expect((await request('A', 'bad')).status).toBe(400);
    expect((await request('Anu Nair', 'z@x.test', { party_size: 9 })).status).toBe(400);   // above max party
  });
  it('count toward the dashboard waitlist and funnel', async () => {
    await openRequests(); await request('Anu Nair', 'anu@x.test');
    const d = (await call('GET', '/api/admin/dashboard', null, c)).json;
    expect(d.kpis.waitlist.value).toBe(1); expect(d.funnel.find((f) => f.label === 'Invitation requests').value).toBe(1);
  });
});

describe('decisions', () => {
  it('approve, decline and defer follow the rules and keep a history', async () => {
    await openRequests(); await request('Anu Nair', 'anu@x.test'); await request('Bo Chen', 'bo@x.test'); await request('Cy Das', 'cy@x.test');
    const [a, b, d] = ['anu', 'bo', 'cy'].map((x) => entryId(`${x}@x.test`));
    expect((await post(`/api/admin/waitlist/${a}/decide`, { decision: 'approve', note: 'VIP referral' })).status).toBe(200);
    expect((await post(`/api/admin/waitlist/${b}/decide`, { decision: 'decline' })).status).toBe(200);
    expect((await post(`/api/admin/waitlist/${d}/decide`, { decision: 'defer', defer_until: '2030-01-01' })).status).toBe(200);
    expect((await post(`/api/admin/waitlist/${b}/decide`, { decision: 'approve' })).status).toBe(400);     // declined is final
    expect((await post(`/api/admin/waitlist/${a}/decide`, { decision: 'nonsense' })).status).toBe(400);
    const h = (await call('GET', `/api/admin/waitlist/${a}`, null, c)).json.decisions;
    expect(h.map((x) => x.to_status)).toEqual(['pending', 'approved']); expect(h[1].note).toBe('VIP referral');
    await request('Bo Chen', 'bo@x.test');                                                                  // a declined guest may ask again
    expect(db.prepare("SELECT COUNT(*) n FROM waitlist_entries WHERE status='pending'").get().n).toBe(1);
  });
  it('"process next N" approves the oldest pending requests first', async () => {
    await openRequests();
    for (const x of ['a', 'b', 'c']) { await request(`Guest ${x}`, `${x}@x.test`); await new Promise((r) => setTimeout(r, 3)); }
    expect((await post('/api/admin/waitlist/process', { count: 2 })).json.approved).toBe(2);
    expect(db.prepare("SELECT g.email FROM waitlist_entries w JOIN guests g ON g.id=w.guest_id WHERE w.status='pending'").all().map((r) => r.email)).toEqual(['c@x.test']);
  });
});

describe('invitations', () => {
  it('need approval first; the link is shown once, stored hashed, accepted once, and moves the guest forward', async () => {
    await openRequests(); await request('Anu Nair', 'anu@x.test');
    const id = entryId('anu@x.test');
    expect((await post(`/api/admin/waitlist/${id}/invite`)).status).toBe(400);
    await post(`/api/admin/waitlist/${id}/decide`, { decision: 'approve' });
    const r = (await post(`/api/admin/waitlist/${id}/invite`)).json;
    const token = tok(r.link);
    expect(db.prepare('SELECT token_hash FROM invitations').get().token_hash).not.toContain(token);
    expect((await post(`/api/admin/waitlist/${id}/invite`)).status).toBe(400);               // already holds one
    expect((await call('GET', `/api/public/invitations/${token}`)).json).toMatchObject({ valid: true, accepted: false, party_size: 2 });
    expect((await call('GET', `/api/public/invitations/${token}`)).json.valid).toBe(true);   // GET changes nothing
    expect(invRow('anu@x.test').status).toBe('issued');
    expect((await call('POST', '/api/public/invitations/accept', { token })).status).toBe(200);
    expect((await call('POST', '/api/public/invitations/accept', { token })).status).toBe(200); // idempotent
    expect(invRow('anu@x.test').status).toBe('accepted');
    expect(db.prepare('SELECT status FROM waitlist_entries').get().status).toBe('accepted');
    expect(db.prepare('SELECT status FROM registrations').get().status).toBe('accepted');
    expect((await call('POST', '/api/public/invitations/accept', { token: 'nope' })).status).toBe(400);
  });
  it('respect daily and weekly limits and the party-size cap', async () => {
    await openRequests();
    await call('PUT', '/api/admin/access-control', { daily_limit: 1, weekly_limit: 5, validity_hours: 48, max_party: 4 }, c);
    await request('A One', 'a1@x.test'); await request('B Two', 'b2@x.test');
    const [a, b] = [entryId('a1@x.test'), entryId('b2@x.test')];
    await post('/api/admin/waitlist/process', { count: 2 });
    expect((await post(`/api/admin/waitlist/${a}/invite`, { party_size: 5 })).status).toBe(400);
    expect((await post(`/api/admin/waitlist/${a}/invite`)).status).toBe(200);
    const second = await post(`/api/admin/waitlist/${b}/invite`);
    expect(second.status).toBe(409); expect(second.json.error).toMatch(/daily invitation limit/);
    expect(db.prepare("SELECT status FROM waitlist_entries WHERE id=?").get(b).status).toBe('approved');   // nothing half-done
    expect((await call('PUT', '/api/admin/access-control', { daily_limit: 9, weekly_limit: 5, validity_hours: 48, max_party: 4 }, c)).status).toBe(400);
  });
  it('an expired invitation is refused everywhere and its guest returns to the eligible list', async () => {
    await openRequests(); const { id, token } = await invited();
    db.prepare("UPDATE invitations SET expires_at='2000-01-01T00:00:00Z'").run();
    expect((await call('GET', `/api/public/invitations/${token}`)).json).toMatchObject({ valid: false, reason: expect.stringMatching(/expired/) });
    expect((await call('POST', '/api/public/invitations/accept', { token })).status).toBe(400);
    expect(db.prepare('SELECT status FROM waitlist_entries WHERE id=?').get(id).status).toBe('approved');
    expect((await post(`/api/admin/waitlist/${id}/invite`)).status).toBe(200);               // re-invite works
  });
  it('an expired invitation can never create a reservation, even if the sweep has not run', async () => {
    await openRequests(); await invited();
    const inv = invRow('anu@x.test');
    db.prepare("UPDATE invitations SET expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(inv.id);   // status still 'issued'
    const r = await book({ invitation_id: inv.id });
    expect(r.status).toBe(400); expect(r.json.error).toMatch(/expired/);
    expect(db.prepare('SELECT COUNT(*) n FROM reservations').get().n).toBe(0);
  });
  it('a revoked invitation can never create a reservation, and its link stops working', async () => {
    await openRequests(); const { token } = await invited();
    const inv = invRow('anu@x.test');
    expect((await post(`/api/admin/invitations/${inv.id}/revoke`, { reason: 'sent in error' })).status).toBe(200);
    expect((await book({ invitation_id: inv.id })).json.error).toMatch(/revoked/);
    expect((await call('POST', '/api/public/invitations/accept', { token })).status).toBe(400);
    expect(db.prepare('SELECT status FROM waitlist_entries').get().status).toBe('approved');
  });
  it('backs exactly one reservation within its party size, then is used up', async () => {
    await openRequests(); await invited();
    const inv = invRow('anu@x.test');
    expect((await book({ invitation_id: inv.id, party_size: 3 })).status).toBe(400);          // allowed 2
    const ok = await book({ invitation_id: inv.id });
    expect(ok.status).toBe(200);
    expect(db.prepare('SELECT invitation_id FROM reservations').get().invitation_id).toBe(inv.id);
    expect(db.prepare('SELECT status FROM invitations').get().status).toBe('used');
    expect(db.prepare('SELECT status FROM waitlist_entries').get().status).toBe('reserved');
    expect(db.prepare('SELECT status FROM registrations').get().status).toBe('reserved');
    expect((await book({ invitation_id: inv.id, start_min: 1260 })).json.error).toMatch(/already been used/);
    expect(db.prepare('SELECT COUNT(*) n FROM reservations').get().n).toBe(1);
  });
  it('a booking that fails on capacity does not consume the invitation', async () => {
    await openRequests(); await invited();
    const inv = invRow('anu@x.test');
    for (let i = 0; i < 3; i++) await book({ guest_name: `Fill ${i}`, party_size: 8 });
    await book({ guest_name: 'Fill 4', party_size: 4 });                                      // public pool (20) now full
    expect((await book({ invitation_id: inv.id })).status).toBe(409);
    expect(db.prepare('SELECT status FROM invitations').get().status).toBe('issued');
  });
  it('staff can invite a guest directly, and not twice', async () => {
    const r = await post('/api/admin/invitations', { guest_name: 'Dev Menon', email: 'dev@x.test', party_size: 2 });
    expect(r.status).toBe(200); expect(r.json.link).toMatch(/\/invite\?token=/);
    expect(db.prepare("SELECT origin, status FROM waitlist_entries").get()).toEqual({ origin: 'admin', status: 'invited' });
    expect((await post('/api/admin/invitations', { guest_name: 'Dev Menon', email: 'dev@x.test' })).status).toBe(409);
  });
});

describe('invitation emails (test mode)', () => {
  it('are recorded only from an approved template and never contain the link', async () => {
    await openRequests(); await request('Anu Nair', 'anu@x.test'); const id = entryId('anu@x.test');
    await post(`/api/admin/waitlist/${id}/decide`, { decision: 'approve' });
    const first = (await post(`/api/admin/waitlist/${id}/invite`)).json;
    expect(first.email.recorded).toBe(false); expect(first.email.reason).toMatch(/not approved/);
    await post(`/api/admin/invitations/${invRow('anu@x.test').id}/revoke`, {});
    const t = db.prepare("SELECT id FROM message_templates WHERE key='invitation_approved'").get();
    await post(`/api/admin/comms/templates/${t.id}/approve`);
    const second = (await post(`/api/admin/waitlist/${id}/invite`)).json;
    expect(second.email).toMatchObject({ recorded: true, live: false });
    const log = db.prepare("SELECT status, kind, body FROM communication_logs WHERE template_key='invitation_approved'").get();
    expect(log).toMatchObject({ status: 'test_logged', kind: 'transactional' });
    expect(log.body).not.toContain(tok(second.link)); expect(log.body).toContain('withheld');
  });
});

describe('permissions', () => {
  it('only reservation managers and owners decide and invite; marketing can look; concierge cannot', async () => {
    await openRequests(); await request('Anu Nair', 'anu@x.test'); const id = entryId('anu@x.test');
    addUser('m@x.com', 'marketing_manager'); const m = await login('m@x.com');
    expect((await call('GET', '/api/admin/waitlist', null, m)).status).toBe(200);
    expect((await post(`/api/admin/waitlist/${id}/decide`, { decision: 'approve' }, m)).status).toBe(403);
    expect((await call('PUT', '/api/admin/access-control', {}, m)).status).toBe(403);
    addUser('h@x.com', 'concierge'); const h = await login('h@x.com');
    expect((await call('GET', '/api/admin/waitlist', null, h)).status).toBe(403);
    addUser('r@x.com', 'reservation_manager'); const r = await login('r@x.com');
    expect((await post(`/api/admin/waitlist/${id}/decide`, { decision: 'approve' }, r)).status).toBe(200);
    expect((await post(`/api/admin/waitlist/${id}/invite`, {}, r)).status).toBe(200);
  });
});
