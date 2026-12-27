import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { hashPassword, uuid, nowIso } from './security.js';
import { qrMatrix, qrSvg } from './qr.js';

let db, handle, c, n = 0;
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile Safari/604.1';
const addUser = (email, role) => db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, email.split('@')[0], hashPassword('correct horse battery'), role, nowIso(), nowIso());
async function call(method, path, body, cookie, ua) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x.test', ...(cookie ? { cookie } : {}), ...(ua !== undefined ? { 'user-agent': ua } : {}) }, socket: { remoteAddress: `7.7.${Math.floor(++n / 250)}.${n % 250}` } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s ?? ''; } };
  await handle(req, res);
  let json = null; try { json = out ? JSON.parse(out) : null; } catch { /* */ }
  return { status: res.statusCode, json, headers: h, text: out };
}
const login = async (e) => (await call('POST', '/api/admin/login', { email: e, password: 'correct horse battery' })).headers['set-cookie'].split(';')[0];
const post = (p, b, ck = c) => call('POST', p, b ?? {}, ck);
const scan = (code, ua = PHONE) => call('GET', `/q/${code}`, null, null, ua);
async function setup(extra = {}) {
  const camp = (await post('/api/admin/marketing/campaigns', { name: 'Soho Posters', channel: 'print', budget_cents: 50000 })).json;
  await call('PATCH', `/api/admin/marketing/campaigns/${camp.id}`, { status: 'active' }, c);
  const link = (await post('/api/admin/marketing/links', { campaign_id: camp.id, label: 'Poster — Lower East Side', ...extra })).json;
  return { camp, link: link.link, id: link.id };
}

beforeEach(async () => { db = openDb(':memory:'); handle = createApi(db); addUser('a@x.com', 'super_admin'); c = await login('a@x.com'); });

describe('QR encoder', () => {
  it('produces valid-sized matrices with finder patterns, and rejects over-long input', () => {
    const m = qrMatrix('https://example.com/q/TSQ-ABC234');
    expect(m.length).toBe(29);                                    // version 3
    expect([m[0][0], m[0][6], m[6][0], m[6][6], m[3][3]]).toEqual([true, true, true, true, true]);
    expect(m[1][1]).toBe(false);
    expect(qrSvg('hello')).toMatch(/^<svg[^>]+viewBox="0 0 29 29"/);
    expect(() => qrMatrix('x'.repeat(214))).toThrow(/too long/i);
  });
});

describe('short-link redirect', () => {
  it('sends a live scan to the destination with campaign, source and code, and records one human scan', async () => {
    const { link } = await setup();
    const r = await scan(link.code);
    expect(r.status).toBe(302);
    const u = new URL(r.headers.location, 'http://x');
    expect(u.pathname).toBe('/home');
    expect(Object.fromEntries(u.searchParams)).toEqual({ utm_source: 'poster-lower-east-side', utm_medium: 'qr', utm_campaign: 'soho-posters', qr: link.code });
    const row = db.prepare('SELECT outcome, device, visitor_hash FROM link_scans').get();
    expect(row).toMatchObject({ outcome: 'ok', device: 'mobile' });
    expect(row.visitor_hash).toHaveLength(16);
    expect(JSON.stringify(db.prepare('SELECT * FROM link_scans').all())).not.toMatch(/7\.7\./);   // no raw IP stored
  });
  it('is case-tolerant, and unknown or malformed codes go to the normal site without error or tracking', async () => {
    const { link } = await setup();
    expect((await scan(link.code.toLowerCase())).headers.location).toContain('qr=' + link.code);
    for (const bad of ['TSQ-ZZZZZZ', 'x', "'; DROP TABLE users;--"]) { const r = await scan(encodeURIComponent(bad)); expect(r.status).toBe(302); expect(r.headers.location).toBe('/home'); }
    expect(db.prepare('SELECT COUNT(*) n FROM link_scans').get().n).toBe(1);
  });
  it('counts bots and link-preview fetchers separately and never as scans', async () => {
    const { link } = await setup();
    await scan(link.code, 'Slackbot-LinkExpanding 1.0'); await scan(link.code, 'facebookexternalhit/1.1'); await scan(link.code, '');
    await scan(link.code);
    const d = (await call('GET', `/api/admin/marketing/campaigns/${link.campaign_id}`, null, c)).json;
    expect(d.metrics).toMatchObject({ scans: 1, bot_scans: 3 });
  });
  it('a paused, retired, draft or out-of-window link lands on the plain site untracked and is logged as inactive', async () => {
    const { camp, link, id } = await setup();
    await call('PATCH', `/api/admin/marketing/links/${id}`, { status: 'paused' }, c);
    let r = await scan(link.code); expect(r.headers.location).toBe('/home');
    await call('PATCH', `/api/admin/marketing/links/${id}`, { status: 'active' }, c);
    expect((await scan(link.code)).headers.location).toContain('qr=');
    await call('PATCH', `/api/admin/marketing/campaigns/${camp.id}`, { status: 'paused' }, c);
    expect((await scan(link.code)).headers.location).toBe('/home');
    await call('PATCH', `/api/admin/marketing/campaigns/${camp.id}`, { status: 'active', starts_on: '2099-01-01' }, c);
    expect((await scan(link.code)).headers.location).toBe('/home');                              // not started yet
    await call('PATCH', `/api/admin/marketing/campaigns/${camp.id}`, { starts_on: null, ends_on: '2000-01-01' }, c);
    expect((await scan(link.code)).headers.location).toBe('/home');                              // already ended
    expect(db.prepare("SELECT COUNT(*) n FROM link_scans WHERE outcome='inactive'").get().n).toBe(4);
    await call('PATCH', `/api/admin/marketing/links/${id}`, { status: 'retired' }, c);
    expect((await call('PATCH', `/api/admin/marketing/links/${id}`, { label: 'again' }, c)).status).toBe(400);   // retired is final
  });
  it('cannot be turned into an open redirect, and the printed code never changes when the link is edited', async () => {
    const { link, id } = await setup();
    for (const d of ['https://evil.example', '//evil.example', '/admin', 'javascript:alert(1)']) {
      expect((await call('PATCH', `/api/admin/marketing/links/${id}`, { destination: d }, c)).status).toBe(400);
      expect((await post('/api/admin/marketing/links', { label: 'Bad one', destination: d })).status).toBe(400);
    }
    expect((await call('PATCH', `/api/admin/marketing/links/${id}`, { destination: '/request-invitation', label: 'Renamed' }, c)).status).toBe(200);
    const r = await scan(link.code);
    expect(new URL(r.headers.location, 'http://x').pathname).toBe('/request-invitation');
    expect(db.prepare('SELECT code FROM tracking_links WHERE id=?').get(id).code).toBe(link.code);
  });
});

describe('QR image', () => {
  it('is SVG, encodes the configured public address, and needs a signed-in user', async () => {
    const { id, link } = await setup();
    expect((await call('GET', `/api/admin/marketing/links/${id}/qr.svg`)).status).toBe(401);
    const r = await call('GET', `/api/admin/marketing/links/${id}/qr.svg`, null, c);
    expect(r.headers['content-type']).toBe('image/svg+xml'); expect(r.text).toMatch(/^<svg/);
    expect(link.short_url).toBe(`http://x.test/q/${link.code}`);
    expect((await call('PUT', '/api/admin/marketing/settings', { public_base_url: 'https://ts252.example/path' }, c)).status).toBe(400);
    expect((await call('PUT', '/api/admin/marketing/settings', { public_base_url: 'javascript:1' }, c)).status).toBe(400);
    const ok = await call('PUT', '/api/admin/marketing/settings', { public_base_url: 'https://ts252.example/' }, c);
    expect(ok.json.base_url).toBe('https://ts252.example'); expect(ok.json.base_warning).toBeNull();
    expect((await call('GET', '/api/admin/marketing/links', null, c)).json.rows[0].short_url).toBe(`https://ts252.example/q/${link.code}`);
  });
  it('warns when the public address is local or not https', async () => {
    const o = (await call('GET', '/api/admin/marketing/overview', null, c)).json;
    expect(o.base_warning).toMatch(/before printing/);
  });
});

describe('attribution', () => {
  it('follows a guest from scan to registration, request, invitation and booking, counted once each', async () => {
    const { camp, link } = await setup();
    await call('PUT', '/api/admin/site-control/draft', { mode: 'invitation_only', flags: { registration: true, invitation_request: true } }, c); await post('/api/admin/site-control/publish');
    await scan(link.code);
    const sid = uuid();
    await call('POST', '/api/public/events', { sessionId: sid, landing: { path: '/home', utm_source: 'poster-lower-east-side', utm_medium: 'qr', utm_campaign: 'soho-posters', qr: link.code }, events: [{ name: 'page_view', path: '/home' }] });
    const attribution = { sessionId: sid, source: 'poster-lower-east-side', medium: 'qr', campaign: 'soho-posters', qr: link.code };
    await call('POST', '/api/public/invitation-requests', { name: 'Anu Nair', email: 'anu@x.test', party_size: 2, attribution });
    await call('POST', '/api/public/registrations', { name: 'Bo Chen', email: 'bo@x.test', marketingConsent: true, attribution });
    await call('POST', '/api/public/registrations', { name: 'Direct Dee', email: 'dee@x.test', attribution: { source: 'direct' } });   // not from this campaign
    const w = db.prepare('SELECT w.id FROM waitlist_entries w JOIN guests g ON g.id=w.guest_id WHERE g.email=?').get('anu@x.test').id;
    await post(`/api/admin/waitlist/${w}/decide`, { decision: 'approve' }); await post(`/api/admin/waitlist/${w}/invite`);
    const inv = db.prepare('SELECT id FROM invitations').get().id;
    await post('/api/admin/reservations', { guest_name: 'Anu Nair', party_size: 2, service_date: '2030-06-14', start_min: 1200, pool: 'public', invitation_id: inv });
    const d = (await call('GET', `/api/admin/marketing/campaigns/${camp.id}`, null, c)).json;
    expect(d.metrics).toMatchObject({ scans: 1, sessions: 1, registrations: 2, requests: 1, invitations: 1, accepted: 0, reservations: 1, arrived: 0 });
    expect(d.metrics.cost_per_registration).toBe(25000);                                              // 50,000¢ budget ÷ 2
    expect(d.links[0]).toMatchObject({ scans: 1, registrations: 2 });
    const list = (await call('GET', '/api/admin/marketing/overview', null, c)).json;
    expect(list.campaigns[0]).toMatchObject({ registrations: 2, reservations: 1 });
    expect(list.scans_30d).toBe(1);
  });
  it('shows no cost per registration when there are none or no budget', async () => {
    const { camp } = await setup();
    expect((await call('GET', `/api/admin/marketing/campaigns/${camp.id}`, null, c)).json.metrics.cost_per_registration).toBeNull();
  });
});

describe('campaign rules and permissions', () => {
  it('keys are unique, dates sane, ended campaigns stay ended and take no new links', async () => {
    const a = (await post('/api/admin/marketing/campaigns', { name: 'Launch' })).json;
    expect((await post('/api/admin/marketing/campaigns', { name: 'Launch' })).status).toBe(409);
    expect((await post('/api/admin/marketing/campaigns', { name: 'X1', starts_on: '2030-02-01', ends_on: '2030-01-01' })).status).toBe(400);
    expect((await post('/api/admin/marketing/campaigns', { name: 'X2', budget_cents: 12.5 })).status).toBe(400);
    await call('PATCH', `/api/admin/marketing/campaigns/${a.id}`, { status: 'ended' }, c);
    expect((await call('PATCH', `/api/admin/marketing/campaigns/${a.id}`, { status: 'active' }, c)).status).toBe(400);
    expect((await post('/api/admin/marketing/links', { campaign_id: a.id, label: 'Late one' })).status).toBe(400);
    expect(db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='campaign_ended'").get().n).toBe(1);
  });
  it('marketing manager can build; analyst can only look; concierge is refused', async () => {
    addUser('m@x.com', 'marketing_manager'); addUser('r@x.com', 'readonly_analyst'); addUser('h@x.com', 'concierge');
    const [m, r, h] = [await login('m@x.com'), await login('r@x.com'), await login('h@x.com')];
    expect((await call('POST', '/api/admin/marketing/campaigns', { name: 'Mine' }, m)).status).toBe(200);
    expect((await call('GET', '/api/admin/marketing/overview', null, r)).status).toBe(200);
    expect((await call('POST', '/api/admin/marketing/campaigns', { name: 'Nope' }, r)).status).toBe(403);
    expect((await call('PUT', '/api/admin/marketing/settings', { public_base_url: 'https://a.example' }, r)).status).toBe(403);
    expect((await call('GET', '/api/admin/marketing/overview', null, h)).status).toBe(403);
    expect((await call('GET', '/api/admin/marketing/overview')).status).toBe(401);
  });
});
