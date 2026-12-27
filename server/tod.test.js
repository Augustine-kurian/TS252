import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { writeXlsx, readXlsx } from './xlsx.js';
import { IMPORT_COLUMNS } from './cards.js';
import { nyToday } from './core.js';
import { hashPassword, uuid, nowIso } from './security.js';

let db, handle, admin, n = 0;
const PW = 'correct horse battery';
const DATE = new Date(Date.parse(`${nyToday()}T12:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);

async function call(method, path, body, cookie) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  n++;
  Object.assign(req, { method, url: path, headers: { host: 'x.test', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: `7.${Math.floor(n / 65000)}.${Math.floor(n / 250) % 250}.${n % 250}` } });
  const h = {}; let out = '';
  const res = { statusCode: 200, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (s) => { out = s ?? ''; } };
  await handle(req, res);
  let json = null; try { json = out ? JSON.parse(out) : null; } catch { /* binary */ }
  return { status: res.statusCode, json, raw: out, headers: h, cookie: h['set-cookie']?.split(';')[0] };
}
async function staff(role = 'super_admin') {
  const email = `${role}@x.com`;
  db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)').run(uuid(), email, role, hashPassword(PW), role, nowIso(), nowIso());
  return (await call('POST', '/api/admin/login', { email, password: PW })).cookie;
}
const signup = async (email, name = 'Guest Person') => (await call('POST', '/api/public/members/signup', { email, password: PW, name, phone: '+1 212 555 0101' })).cookie;
const segment = async (extra = {}) => (await call('POST', '/api/admin/booking/segments', { name: 'Evening', categories: ['general_public'], days: [0, 1, 2, 3, 4, 5, 6], start_min: 1080, last_start_min: 1200, step_min: 120, duration_min: 90, seats: 4, tables: 2, max_guests: 4, ...extra }, admin)).json.id;
const book = (cookie, segment_id, extra = {}) => call('POST', '/api/public/booking', { segment_id, date: DATE, start_min: 1080, party_size: 2, ...extra }, cookie);
const org = async (extra = {}) => (await call('POST', '/api/admin/organizations', { name: 'KCK Trading', org_code: 'KCK', org_type: 'corporate', ...extra }, admin)).json.id;
const cards = (org_id, quantity) => call('POST', '/api/admin/cards/generate', { org_id, quantity }, admin);
const activate = (code, email, extra = {}) => call('POST', '/api/public/members/card/activate', { code, email, full_name: 'Rakesh Kumar', mobile: '+1 212 555 0102', company_name: 'KCK Trading', password: PW, ...extra });
const approve = async (email) => {
  const a = (await call('GET', '/api/admin/activations', null, admin)).json.rows.find((x) => x.email === email);
  return call('POST', `/api/admin/activations/${a.id}`, { decision: 'approve' }, admin);
};

beforeEach(async () => {
  db = openDb(':memory:'); handle = createApi(db);
  db.prepare('INSERT INTO settings VALUES (?,?,?)').run('site_control_published', JSON.stringify({ mode: 'live', flags: { public_booking: true, vip_booking: true, corporate_booking: true }, closed_message: '' }), nowIso());
  admin = await staff();
});

describe('general public journey', () => {
  it('registers, gets a customer code, sees only public segments, books and gets a confirmation code', async () => {
    const pub = await segment();
    await segment({ name: 'Members only', categories: ['corporate'] });
    const c = await signup('gp@x.com');
    const o = (await call('GET', '/api/public/booking/options', null, c)).json;
    expect(o.customer.code).toBe('GP-000001');
    expect(o.customer.category).toBe('general_public');
    expect(o.segments.map((s) => s.name)).toEqual(['Evening']);
    const slots = (await call('GET', `/api/public/booking/slots?segment_id=${pub}&date=${DATE}&party_size=2`, null, c)).json.slots;
    expect(slots.map((s) => [s.start_min, s.available])).toEqual([[1080, true], [1200, true]]);
    const r = await book(c, pub);
    expect(r.status).toBe(200);
    expect(r.json.reference).toBe('TOD-RES-000001');
    expect(r.json.confirm_code).toMatch(/^[A-Z2-9]{8}$/);
    const board = (await call('GET', `/api/admin/board?from=${DATE}&to=${DATE}`, null, admin)).json;
    expect(board.rows[0]).toMatchObject({ reference: 'TOD-RES-000001', customer_code: 'GP-000001', category: 'general_public', status: 'confirmed' });
    expect(board.stats).toMatchObject({ total: 1, confirmed: 1, by_category: { general_public: 1 } });
  });

  it('refuses a full slot, takes a waiting list entry, and offers it on cancellation in order', async () => {
    const s = await segment();
    const [a, b, c] = [await signup('a@x.com'), await signup('b@x.com'), await signup('c@x.com')];
    const first = await book(a, s, { party_size: 4 });
    const full = await book(b, s);
    expect(full.status).toBe(409);
    expect(full.json.info).toMatchObject({ full: true, waitlist: true });
    expect((await call('POST', '/api/public/booking/waitlist', { segment_id: s, date: DATE, start_min: 1080, party_size: 2 }, b)).status).toBe(200);
    expect((await call('POST', '/api/public/booking/waitlist', { segment_id: s, date: DATE, start_min: 1080, party_size: 2 }, c)).status).toBe(200);
    expect((await call('POST', `/api/public/booking/${first.json.reference}/cancel`, {}, b)).status).toBe(404);   // not theirs
    expect((await call('POST', `/api/public/booking/${first.json.reference}/cancel`, {}, a)).status).toBe(200);
    const w = (await call('GET', '/api/admin/booking/waitlist', null, admin)).json.rows;
    expect(w.map((x) => [x.position, x.status])).toEqual([[1, 'notified'], [2, 'waiting']]);
    expect((await call('GET', '/api/public/booking/options', null, b)).json.waitlist[0].status).toBe('notified');
    expect((await book(b, s)).status).toBe(200);
    expect(db.prepare("SELECT COUNT(*) n FROM booking_waitlist WHERE status='converted'").get().n).toBe(1);
  });

  it('enforces the table limit, party size, listed times, one booking per time and the site switch', async () => {
    const s = await segment({ tables: 1 });
    const [a, b] = [await signup('a@x.com'), await signup('b@x.com')];
    expect((await book(a, s, { party_size: 5 })).status).toBe(400);
    expect((await book(a, s, { start_min: 1090 })).status).toBe(400);
    expect((await book(a, s, { date: '2020-01-01' })).status).toBe(400);
    expect((await book(a, s, { party_size: 1 })).status).toBe(200);
    expect((await book(a, s, { party_size: 1 })).status).toBe(409);
    expect((await book(b, s, { party_size: 1 })).status).toBe(409);   // only one table
    db.prepare("UPDATE settings SET value_json=? WHERE key='site_control_published'").run(JSON.stringify({ mode: 'live', flags: {}, closed_message: '' }));
    expect((await book(b, s, { start_min: 1200 })).status).toBe(403);
  });
});

describe('corporate journey', () => {
  it('generates KCK cards, activates with approval, and applies corporate segments only after approval', async () => {
    const corp = await segment({ name: 'Corporate evening', categories: ['corporate'], start_min: 1140, last_start_min: 1140 });
    await segment();
    const id = await org();
    expect((await cards(id, 12)).json).toEqual({ count: 12, first: 'KCK-001', last: 'KCK-012' });
    const check = await call('POST', '/api/public/members/card/check', { code: 'kck-001' });
    expect(check.json).toMatchObject({ state: 'available', type: 'corporate', organization: { name: 'KCK Trading' } });
    const act = await activate('KCK-001', 'rakesh@kck.com');
    expect(act.json).toMatchObject({ status: 'pending' });
    expect((await book(act.cookie, corp, { start_min: 1140 })).status).toBe(403);
    expect((await approve('rakesh@kck.com')).status).toBe(200);
    const o = (await call('GET', '/api/public/booking/options', null, act.cookie)).json;
    expect(o.customer).toMatchObject({ code: 'TOD-M-000001', category: 'corporate', card: 'KCK-001', organization: { code: 'KCK' } });
    expect(o.segments.map((s) => s.name)).toEqual(['Corporate evening']);
    expect((await book(act.cookie, corp, { start_min: 1140 })).status).toBe(200);
    const row = (await call('GET', `/api/admin/board?from=${DATE}&to=${DATE}&org=${id}`, null, admin)).json.rows[0];
    expect(row).toMatchObject({ category: 'corporate', org_name: 'KCK Trading', card_code: 'KCK-001' });
    const view = (await call('GET', '/api/admin/organizations', null, admin)).json.rows[0];
    expect(view.cards).toMatchObject({ total: 12, activated: 1, unactivated: 11, blocked: 0 });
  });

  it('rejects unknown, mismatched, repeated, blocked and expired activations', async () => {
    const id = await org();
    await cards(id, 3);
    expect((await call('POST', '/api/public/members/card/check', { code: 'KCK-999' })).status).toBe(404);
    expect((await activate('KCK-999', 'a@kck.com')).status).toBe(404);
    expect((await activate('KCK-001', 'a@kck.com', { company_name: 'Other Co' })).status).toBe(400);
    expect((await activate('KCK-001', 'a@kck.com')).status).toBe(200);
    expect((await activate('KCK-001', 'b@kck.com')).status).toBe(409);   // same card
    expect((await activate('KCK-002', 'a@kck.com')).status).toBe(409);   // same person
    const row = db.prepare("SELECT id FROM membership_cards WHERE code='KCK-002'").get().id;
    await call('PATCH', `/api/admin/cards/${row}`, { blocked: true }, admin);
    expect((await activate('KCK-002', 'b@kck.com')).status).toBe(403);
    db.prepare("UPDATE membership_cards SET valid_until='2020-01-01' WHERE code='KCK-003'").run();
    expect((await activate('KCK-003', 'b@kck.com')).status).toBe(403);
  });

  it('approved list: only listed people activate, and an existing account needs its password', async () => {
    const id = await org({ verification: 'approved_list' });
    await cards(id, 2);
    await call('POST', `/api/admin/organizations/${id}/employees`, { lines: 'asif@kck.com, Asif, E-2' }, admin);
    expect((await activate('KCK-001', 'intruder@x.com')).status).toBe(403);
    await signup('asif@kck.com');
    expect((await activate('KCK-001', 'asif@kck.com', { employee_id: 'E-2', password: 'not the password' })).status).toBe(401);
    expect((await activate('KCK-001', 'asif@kck.com', { employee_id: 'E-9' })).status).toBe(403);
    expect((await activate('KCK-001', 'asif@kck.com', { employee_id: 'E-2' })).json.status).toBe('approved');
  });

  it('keeps pre-printed serials unallocated until mapped, and never creates duplicates', async () => {
    const id = await org();
    expect((await call('POST', '/api/admin/cards/register', { serials: 'PP0001\nPP0002\nPP0003' }, admin)).json.count).toBe(3);
    expect((await call('POST', '/api/public/members/card/check', { code: 'PP0001' })).status).toBe(403);
    expect((await call('POST', '/api/admin/cards/register', { serials: 'PP0002' }, admin)).status).toBe(409);
    expect((await call('POST', '/api/admin/cards/allocate', { org_id: id, from: 'PP0001', to: 'PP0002' }, admin)).json.count).toBe(2);
    expect((await call('POST', '/api/admin/cards/allocate', { org_id: id, from: 'PP0002', to: 'PP0003' }, admin)).status).toBe(409);
    expect((await call('POST', '/api/public/members/card/check', { code: 'PP0001' })).json.state).toBe('available');
  });
});

describe('access control and audit', () => {
  it('blocks signed-out customers and staff without permission, and records sensitive actions', async () => {
    expect((await call('GET', '/api/public/booking/options')).status).toBe(401);
    expect((await call('POST', '/api/public/booking', {})).status).toBe(401);
    const member = await signup('a@x.com');
    for (const p of ['/api/admin/board', '/api/admin/cards', '/api/admin/organizations', '/api/admin/import/export.xlsx']) expect((await call('GET', p, null, member)).status).toBe(401);
    const reception = await staff('concierge');
    expect((await call('GET', '/api/admin/board', null, reception)).status).toBe(200);
    for (const [m, p] of [['POST', '/api/admin/cards/generate'], ['POST', '/api/admin/booking/segments'], ['PUT', '/api/admin/booking/rules'], ['GET', '/api/admin/import/export.xlsx']]) expect((await call(m, p, m === 'GET' ? null : {}, reception)).status).toBe(403);
    const mm = await staff('membership_manager');
    expect((await call('GET', '/api/admin/import/template.xlsx', null, mm)).status).toBe(200);
    expect((await call('POST', '/api/admin/booking/segments', {}, mm)).status).toBe(403);
    const id = await org(); await cards(id, 1);
    const actions = db.prepare('SELECT action FROM audit_logs').all().map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['create_organization', 'generate_cards']));
  });

  it('numbering formats are configurable', async () => {
    await call('PUT', '/api/admin/booking/numbering', { customer: { prefix: 'TOD-C-', width: 4 } }, admin);
    const c = await signup('a@x.com');
    expect((await call('GET', '/api/public/booking/options', null, c)).json.customer.code).toBe('TOD-C-0001');
  });
});

describe('excel import', () => {
  const file = (rows) => ({ file: writeXlsx([IMPORT_COLUMNS, ...rows]).toString('base64'), filename: 't.xlsx' });
  const row = (name, email, code, extra = {}) => [name, email, '+1 212 555 0103', extra.category || 'Corporate Member', extra.company ?? 'KCK Trading', extra.companyCode ?? 'KCK', '', '', code, 'No', '', '', ''];

  it('round-trips text through the xlsx writer and reader', () => {
    const rows = [['a', '<b> & "c"'], ['', 'മലയാളം']];
    expect(readXlsx(writeXlsx(rows))).toEqual(rows);
  });

  it('previews without saving, reports bad and duplicate rows, then imports only the good ones', async () => {
    await org();
    const body = file([row('Rakesh', 'r@kck.com', 'KCK-001'), row('Asif', 'a@kck.com', 'KCK-001'), row('Mohan', 'bad-email', 'KCK-003'), row('Wrong', 'w@kck.com', 'KCK-004', { company: 'Someone Else' }), row('Walk In', 'gp@x.com', '', { category: 'General Public', company: '', companyCode: '' })]);
    const p = (await call('POST', '/api/admin/import/preview', body, admin)).json;
    expect(p).toMatchObject({ total: 5, valid: 2, invalid: 3 });
    expect(p.errors[0].errors.join(' ')).toContain('duplicates row 2');
    expect(db.prepare('SELECT COUNT(*) n FROM membership_cards').get().n).toBe(0);
    expect(readXlsx(Buffer.from(p.error_report, 'base64'))).toHaveLength(4);
    const c = (await call('POST', '/api/admin/import/commit', body, admin)).json;
    expect(c).toMatchObject({ imported: 2, failed: 3 });
    expect(db.prepare("SELECT holder_email, status FROM membership_cards WHERE code='KCK-001'").get()).toEqual({ holder_email: 'r@kck.com', status: 'available' });
    expect((await activate('KCK-001', 'someone@x.com')).status).toBe(403);   // assigned to Rakesh
    expect((await call('GET', '/api/admin/import/history', null, admin)).json.rows[0]).toMatchObject({ total: 5, imported: 2, failed: 3 });
  });

  it('rejects a file that is not a spreadsheet or lacks columns', async () => {
    expect((await call('POST', '/api/admin/import/preview', { file: Buffer.from('nope').toString('base64') }, admin)).status).toBe(400);
    expect((await call('POST', '/api/admin/import/preview', { file: writeXlsx([['Name']]).toString('base64') }, admin)).status).toBe(400);
  });
});
