import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { emailHtml, varsIn } from './comms.js';
import { hashPassword, uuid, nowIso } from './security.js';

let db, handle, c, n = 0;
const addUser = (email, role) => db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, email.split('@')[0], hashPassword('correct horse battery'), role, nowIso(), nowIso());
async function call(method, path, body, cookie) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x.test', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: `7.7.7.${++n % 250}` } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s; } };
  await handle(req, res);
  let json = null; try { json = out ? JSON.parse(out) : null; } catch { /* */ }
  return { status: res.statusCode, json, headers: h };
}
const login = async (e) => (await call('POST', '/api/admin/login', { email: e, password: 'correct horse battery' })).headers['set-cookie'].split(';')[0];
const post = (p, b, ck = c) => call('POST', p, b ?? {}, ck);
const reg = (name, email, consent = true) => call('POST', '/api/public/registrations', { name, email, marketingConsent: consent });
const mkTemplate = async (o = {}) => { const t = await post('/api/admin/comms/templates', { key: `t_${++n}`, name: 'Promo', category: 'marketing', subject: 'Hello {{guest_name}}', body: 'Hi {{guest_name}}, news from TS252.', ...o }); await post(`/api/admin/comms/templates/${t.json.id}/approve`); return t.json.id; };
async function runCampaign(template_id, audience = {}) {
  const k = (await post('/api/admin/comms/campaigns', { name: 'Test', template_id, audience })).json.id;
  await post(`/api/admin/comms/campaigns/${k}/submit`); await post(`/api/admin/comms/campaigns/${k}/approve`);
  return k;
}
const logs = (k) => db.prepare('SELECT to_address, status, reason, body, provider FROM communication_logs WHERE campaign_id=? ORDER BY to_address').all(k);

beforeEach(async () => { db = openDb(':memory:'); handle = createApi(db); addUser('a@x.com', 'super_admin'); c = await login('a@x.com'); });

describe('templates', () => {
  it('seeds the 15 brief templates, all unapproved draft copy', async () => {
    const t = (await call('GET', '/api/admin/comms/templates', null, c)).json.rows;
    expect(t).toHaveLength(15); expect(t.every((x) => x.approved === 0)).toBe(true);
    expect(t.map((x) => x.key)).toContain('reservation_confirmation');
  });
  it('rejects unknown variables and resets approval when the text changes', async () => {
    expect((await post('/api/admin/comms/templates', { key: 'bad', name: 'Bad', body: 'Hi {{password}}' })).status).toBe(400);
    const id = await mkTemplate();
    expect(db.prepare('SELECT approved FROM message_templates WHERE id=?').get(id).approved).toBe(1);
    const r = await call('PATCH', `/api/admin/comms/templates/${id}`, { body: 'Changed {{guest_name}}' }, c);
    expect(r.json.approval_reset).toBe(true);
    expect(db.prepare('SELECT approved FROM message_templates WHERE id=?').get(id).approved).toBe(0);
  });
  it('previews with sample data in the black/red shell and escapes HTML', async () => {
    const p = (await post('/api/admin/comms/preview', { subject: 'Hi {{guest_name}}', body: 'Dear {{guest_name}}', category: 'marketing' })).json;
    expect(p.text).toContain('Sample Guest'); expect(p.text).toContain('Unsubscribe'); expect(p.html).toContain('#050505');
    expect(emailHtml('x', '<script>alert(1)</script>')).not.toContain('<script>');
    expect(varsIn('{{ guest_name }} {{party_size}}')).toEqual(['guest_name', 'party_size']);
  });
  it('a test send is recorded, labelled as a test, and not delivered', async () => {
    const t = db.prepare("SELECT id FROM message_templates WHERE key='welcome'").get();
    const r = await post(`/api/admin/comms/templates/${t.id}/test`);
    expect(r.json.live).toBe(false);
    expect(db.prepare("SELECT status, kind, subject FROM communication_logs").get()).toMatchObject({ status: 'test_logged', kind: 'test' });
  });
});

describe('campaigns', () => {
  it('only sends to consenting, unsuppressed guests; skips are logged with reasons; nothing is marked delivered', async () => {
    await reg('Anu Nair', 'anu@x.test', true); await reg('Bo Chen', 'bo@x.test', false); await reg('Cy Das', 'cy@x.test', true); await reg('Di Eze', 'di@x.test', true);
    await post('/api/admin/comms/suppressions', { address: 'di@x.test', reason: 'complaint' });
    await call('PATCH', `/api/admin/registrations/${db.prepare("SELECT r.id FROM registrations r JOIN guests g ON g.id=r.guest_id WHERE g.email='cy@x.test'").get().id}`, { status: 'archived' }, c);
    const k = await runCampaign(await mkTemplate());
    const r = await post(`/api/admin/comms/campaigns/${k}/send`);
    expect(r.json).toMatchObject({ recipients: 3, recorded: 1, skipped: 2, live: false });
    const l = logs(k);
    expect(l.find((x) => x.to_address === 'anu@x.test')).toMatchObject({ status: 'test_logged', provider: 'test_log' });
    expect(l.find((x) => x.to_address === 'anu@x.test').body).toMatch(/Hi Anu Nair[\s\S]*Unsubscribe: http:\/\/x\.test\/unsubscribe\?token=/);
    expect(l.find((x) => x.to_address === 'bo@x.test').reason).toMatch(/consent/i);
    expect(l.find((x) => x.to_address === 'di@x.test').reason).toMatch(/suppressed/i);
    expect(db.prepare("SELECT COUNT(*) n FROM communication_logs WHERE status IN ('sent','delivered')").get().n).toBe(0);
  });
  it('cannot be sent twice, edited after submission, or approved with an unapproved template', async () => {
    await reg('Anu Nair', 'anu@x.test');
    const tid = await mkTemplate();
    const k = await runCampaign(tid);
    expect((await call('PATCH', `/api/admin/comms/campaigns/${k}`, { name: 'x' }, c)).status).toBe(400);
    expect((await post(`/api/admin/comms/campaigns/${k}/send`)).status).toBe(200);
    expect((await post(`/api/admin/comms/campaigns/${k}/send`)).status).toBe(409);
    expect(db.prepare('SELECT COUNT(*) n FROM communication_logs WHERE campaign_id=?').get(k).n).toBe(1);
    const raw = db.prepare("SELECT id FROM message_templates WHERE key='thank_you'").get();      // unapproved seed
    const k2 = (await post('/api/admin/comms/campaigns', { name: 'T', template_id: raw.id })).json.id;
    await post(`/api/admin/comms/campaigns/${k2}/submit`);
    expect((await post(`/api/admin/comms/campaigns/${k2}/approve`)).status).toBe(409);
    expect((await post(`/api/admin/comms/campaigns/${k2}/send`)).status).toBe(409);             // never approved
  });
  it('refuses transactional templates in campaigns', async () => {
    const t = db.prepare("SELECT id FROM message_templates WHERE key='cancellation'").get();
    expect((await post('/api/admin/comms/campaigns', { name: 'X', template_id: t.id })).status).toBe(400);
  });
  it('skips guests for whom a variable cannot be filled instead of sending blanks', async () => {
    await reg('Anu Nair', 'anu@x.test');
    const k = await runCampaign(await mkTemplate({ body: 'Your table is on {{reservation_date}}.' }));
    await post(`/api/admin/comms/campaigns/${k}/send`);
    expect(logs(k)[0]).toMatchObject({ status: 'skipped' }); expect(logs(k)[0].reason).toMatch(/Missing \{\{reservation_date\}\}/);
  });
  it('previews audience counts with reasons before sending', async () => {
    await reg('Anu Nair', 'anu@x.test'); await reg('Bo Chen', 'bo@x.test', false);
    const p = (await post('/api/admin/comms/audience-preview', { audience: {}, subject: 'Hi', body: 'x' })).json;
    expect(p).toMatchObject({ total: 2, eligible: 1, skipped: 1 });
  });
  it('rejects past schedule times and sends scheduled campaigns when due', async () => {
    vi.useFakeTimers();
    try {
      handle = createApi(db, { scheduler: true });
      await reg('Anu Nair', 'anu@x.test');
      const k = await runCampaign(await mkTemplate());
      expect((await post(`/api/admin/comms/campaigns/${k}/schedule`, { scheduled_at: '2000-01-01T00:00:00Z' })).status).toBe(400);
      expect((await post(`/api/admin/comms/campaigns/${k}/schedule`, { scheduled_at: new Date(Date.now() + 60_000).toISOString() })).status).toBe(200);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(db.prepare('SELECT status FROM communication_campaigns WHERE id=?').get(k).status).toBe('scheduled'); // not yet due
      await vi.advanceTimersByTimeAsync(60_000);
      expect(db.prepare('SELECT status FROM communication_campaigns WHERE id=?').get(k).status).toBe('sent');
    } finally { vi.useRealTimers(); }
  });
});

describe('unsubscribe, bounces and consent', () => {
  it('the link withdraws consent once, marks the registration unsubscribed, and later campaigns skip the guest', async () => {
    await reg('Anu Nair', 'anu@x.test');
    const tid = await mkTemplate();
    const k = await runCampaign(tid); await post(`/api/admin/comms/campaigns/${k}/send`);
    const token = decodeURIComponent(logs(k)[0].body.match(/token=(\S+)/)[1]);
    expect((await call('POST', '/api/public/unsubscribe', { token: token + 'x' })).status).toBe(400);
    expect((await call('POST', '/api/public/unsubscribe', { token })).status).toBe(200);
    expect((await call('POST', '/api/public/unsubscribe', { token })).status).toBe(200);    // idempotent
    expect(db.prepare('SELECT status FROM registrations').get().status).toBe('unsubscribed');
    const k2 = await runCampaign(tid); await post(`/api/admin/comms/campaigns/${k2}/send`);
    expect(logs(k2)[0].status).toBe('skipped');
    const sup = (await call('GET', '/api/admin/comms/suppressions', null, c)).json;
    expect(sup.unsubscribed).toHaveLength(1); expect(sup.unsubscribed[0].source).toBe('unsubscribe_link');
  });
  it('a manually recorded bounce suppresses the address from then on', async () => {
    await reg('Anu Nair', 'anu@x.test');
    const tid = await mkTemplate(); const k = await runCampaign(tid); await post(`/api/admin/comms/campaigns/${k}/send`);
    const log = db.prepare("SELECT id FROM communication_logs WHERE status='test_logged'").get();
    expect((await post(`/api/admin/comms/logs/${log.id}/bounce`, {})).status).toBe(200);
    expect(db.prepare('SELECT status FROM communication_logs WHERE id=?').get(log.id).status).toBe('bounced');
    const k2 = await runCampaign(tid); await post(`/api/admin/comms/campaigns/${k2}/send`);
    expect(logs(k2)[0].reason).toMatch(/suppressed/i);
  });
});

describe('permissions and notifications', () => {
  it('marketing manager can draft and send but not approve; concierge sees nothing', async () => {
    addUser('m@x.com', 'marketing_manager'); const m = await login('m@x.com');
    const t = (await post('/api/admin/comms/templates', { key: 'mm', name: 'MM', category: 'marketing', subject: 's', body: 'b' }, m));
    expect(t.status).toBe(200);
    expect((await post(`/api/admin/comms/templates/${t.json.id}/approve`, {}, m)).status).toBe(403);
    addUser('h@x.com', 'concierge'); const h = await login('h@x.com');
    expect((await call('GET', '/api/admin/comms/templates', null, h)).status).toBe(403);
    expect((await call('GET', '/api/admin/comms/logs', null, h)).status).toBe(403);
  });
  it('new registrations raise an internal notification that can be marked read', async () => {
    await reg('Anu Nair', 'anu@x.test'); await reg('Anu Nair', 'anu@x.test');   // duplicate adds none
    let r = (await call('GET', '/api/admin/notifications', null, c)).json;
    expect(r.unread).toBe(1); expect(r.rows[0].title).toBe('New registration');
    await post('/api/admin/notifications/read');
    expect((await call('GET', '/api/admin/notifications', null, c)).json.unread).toBe(0);
  });
  it('the overview says plainly that email is test mode and SMS/WhatsApp need setup', async () => {
    const o = (await call('GET', '/api/admin/comms/overview', null, c)).json;
    expect(o.channels.find((x) => x.channel === 'email')).toMatchObject({ live: false, state: 'Test mode' });
    expect(o.channels.filter((x) => ['sms', 'whatsapp'].includes(x.channel)).every((x) => x.state === 'Setup required')).toBe(true);
  });
});
