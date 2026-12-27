import crypto from 'node:crypto';
import { tx } from './db.js';
import { ACTIVE } from './reservations.js';
import { hashPassword, verifyPassword, sha256, uuid, nowIso, ROLES, can } from './security.js';

const TASK_STATUSES = ['todo', 'doing', 'blocked', 'done'];
const csvCell = (v) => { if (v == null) return ''; const s = String(v); return /^[=+\-@\t\r]/.test(s) ? `"'${s.replace(/"/g, '""')}"` : /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const ny = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const dateOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`));
const tempPassword = () => `${crypto.randomBytes(9).toString('base64url')}-${crypto.randomInt(10, 99)}`;
const emailOk = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e) && e.length <= 254;
export const GENERAL_FIELDS = { venue_name: 120, address: 240, contact_email: 254, contact_phone: 40, launch_date: 10, cancellation_policy: 1000, age_policy: 500, dress_code: 300 };

export const INTEGRATIONS = [
  { id: 'email', name: 'Email', purpose: 'Confirmations, invitations, campaigns', env: ['EMAIL_API_KEY'], status: 'test_mode', note: 'Messages are recorded in the delivery log but never sent. No email provider is connected.' },
  { id: 'sms', name: 'SMS', purpose: 'Reminders and arrival notes', env: ['SMS_ACCOUNT', 'SMS_TOKEN'], status: 'setup_required', note: 'Not built. Needs a provider account and a consent policy.' },
  { id: 'whatsapp', name: 'WhatsApp', purpose: 'Guest messaging', env: ['WHATSAPP_TOKEN'], status: 'setup_required', note: 'Not built. Needs a verified WhatsApp Business account.' },
  { id: 'booking', name: 'Table booking platform', purpose: 'External reservation sync', env: ['BOOKING_API_KEY'], status: 'setup_required', note: 'Not built. Reservations live only in this system.' },
  { id: 'analytics', name: 'Analytics', purpose: 'Anonymous first-party events', env: [], status: 'built_in', note: 'Built in: anonymous events stored in this database. No third-party analytics. Consent wording is pending legal review.' },
];

export function opsRoutes({ db, requireUser, audit, HttpError, trim }) {
  const bad = (m) => new HttpError(400, m);
  const getSetting = (k, d) => { const r = db.prepare('SELECT value_json FROM settings WHERE key=?').get(k); return r ? JSON.parse(r.value_json) : d; };
  const putSetting = (k, v) => db.prepare('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at').run(k, JSON.stringify(v), nowIso());
  const cookieToken = (req) => (/(?:^|;\s*)ts252_admin=([^;]+)/.exec(req.headers.cookie || '') || [])[1];
  const activeSuperAdmins = () => db.prepare("SELECT COUNT(*) c FROM users WHERE role_id='super_admin' AND active=1").get().c;
  const range = (url) => {
    const to = url.searchParams.get('to') || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const from = url.searchParams.get('from') || new Date(Date.parse(`${to}T12:00:00Z`) - 29 * 86400_000).toISOString().slice(0, 10);
    if (!dateOk(from) || !dateOk(to) || from > to) throw bad('Choose a valid date range.');
    if (Date.parse(to) - Date.parse(from) > 366 * 86400_000) throw bad('Date range is limited to one year.');
    return { from, to };
  };
  const inRange = (iso, { from, to }) => { const d = ny(iso); return d >= from && d <= to; };
  const tally = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r) || '—'; m.set(k, (m.get(k) || 0) + 1); } return [...m].map(([k, count]) => ({ key: k, count })).sort((a, b) => b.count - a.count); };

  return {
    // ================= Guest directory =================
    'GET /api/admin/guests': ({ req, url }) => {
      requireUser(req, 'registrations.view');
      const q = trim(url.searchParams.get('q') || '', 80).replace(/[%_]/g, '');
      const cat = trim(url.searchParams.get('category') || '', 30);
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1), size = 25;
      const w = ['g.archived_at IS NULL'], a = [];
      if (q) { w.push('(g.full_name LIKE ? OR g.email LIKE ? OR g.phone LIKE ?)'); a.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      if (cat) { w.push('g.category=?'); a.push(cat); }
      const where = w.join(' AND ');
      const total = db.prepare(`SELECT COUNT(*) c FROM guests g WHERE ${where}`).get(...a).c;
      const rows = db.prepare(`SELECT g.id, g.full_name, g.email, g.phone, g.city, g.category, g.created_at,
        (SELECT status FROM registrations r WHERE r.guest_id=g.id) registration_status,
        (SELECT COUNT(*) FROM reservations s WHERE s.guest_id=g.id) reservations,
        (SELECT COUNT(*) FROM reservations s WHERE s.guest_id=g.id AND s.status IN ('arrived','waiting','in_experience','seated','completed')) visits,
        (SELECT MAX(service_date) FROM reservations s WHERE s.guest_id=g.id) last_booking,
        (SELECT granted FROM guest_consents c WHERE c.guest_id=g.id AND c.kind='marketing_email' ORDER BY at DESC LIMIT 1) marketing_consent,
        (SELECT verified FROM member_accounts m WHERE m.guest_id=g.id) member_verified
        FROM guests g WHERE ${where} ORDER BY g.created_at DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size);
      return { rows, total, page, size };
    },
    'GET /api/admin/guests/:id': ({ req, params }) => {
      requireUser(req, 'registrations.view');
      const g = db.prepare('SELECT * FROM guests WHERE id=?').get(params.id);
      if (!g) throw new HttpError(404, 'Guest not found');
      const consents = []; const seen = new Set();
      for (const c of db.prepare('SELECT kind, granted, source, at FROM guest_consents WHERE guest_id=? ORDER BY at DESC').all(g.id)) if (!seen.has(c.kind)) { seen.add(c.kind); consents.push(c); }
      return {
        guest: g, consents,
        registration: db.prepare('SELECT reference, status, source, medium, campaign, qr_ref, created_at FROM registrations WHERE guest_id=?').get(g.id) || null,
        reservations: db.prepare('SELECT reference, service_date, start_min, party_size, pool, status, table_label FROM reservations WHERE guest_id=? ORDER BY service_date DESC, start_min DESC LIMIT 100').all(g.id),
        membership: db.prepare('SELECT membership_no, status, guest_allowance FROM memberships WHERE guest_id=? ORDER BY created_at DESC LIMIT 1').get(g.id) || null,
        coins: db.prepare('SELECT serial, status, balance_cents, face_value_cents FROM coins WHERE guest_id=?').all(g.id),
        waitlist: db.prepare('SELECT status, created_at FROM waitlist_entries WHERE guest_id=? ORDER BY created_at DESC LIMIT 5').all(g.id),
        member_account: db.prepare('SELECT verified, active, last_login_at FROM member_accounts WHERE guest_id=?').get(g.id) || null,
        notes: db.prepare('SELECT n.body, n.at, u.name author FROM guest_notes n LEFT JOIN users u ON u.id=n.user_id WHERE n.guest_id=? ORDER BY n.at DESC').all(g.id),
      };
    },
    'PATCH /api/admin/guests/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'registrations.edit');
      const g = db.prepare('SELECT * FROM guests WHERE id=?').get(params.id);
      if (!g) throw new HttpError(404, 'Guest not found');
      const next = { full_name: g.full_name, phone: g.phone, city: g.city, state: g.state, country: g.country };
      if (body.full_name !== undefined) { next.full_name = trim(body.full_name, 120); if (next.full_name.length < 2) throw bad('Enter the guest\'s name.'); }
      for (const [k, max] of [['phone', 30], ['city', 80], ['state', 80], ['country', 80]]) if (body[k] !== undefined) next[k] = trim(body[k], max) || null;
      db.prepare('UPDATE guests SET full_name=?, phone=?, city=?, state=?, country=?, updated_at=? WHERE id=?').run(next.full_name, next.phone, next.city, next.state, next.country, nowIso(), g.id);
      audit(u, 'update_guest', 'guest', g.id, 'ok', { full_name: g.full_name, phone: g.phone, city: g.city }, next);
      return { ok: true };
    },
    'POST /api/admin/guests/:id/notes': ({ req, params, body }) => {
      const u = requireUser(req, 'registrations.edit');
      const text = trim(body.body, 2000);
      if (!text) throw bad('Write a note first.');
      if (!db.prepare('SELECT 1 FROM guests WHERE id=?').get(params.id)) throw new HttpError(404, 'Guest not found');
      db.prepare('INSERT INTO guest_notes VALUES (?,?,?,?,?)').run(uuid(), params.id, u.id, text, nowIso());
      audit(u, 'add_guest_note', 'guest', params.id, 'ok');
      return { ok: true };
    },

    // ================= Staff =================
    'GET /api/admin/staff': ({ req }) => {
      requireUser(req, 'staff.manage');
      return { rows: db.prepare('SELECT id, email, name, role_id, active, must_change, created_at FROM users ORDER BY created_at').all().map((r) => ({ ...r, role_label: ROLES[r.role_id]?.label })), roles: Object.entries(ROLES).map(([id, r]) => ({ id, label: r.label })) };
    },
    'POST /api/admin/staff': ({ req, body }) => {
      const u = requireUser(req, 'staff.manage');
      const email = trim(body.email, 254).toLowerCase(), name = trim(body.name, 120);
      if (!emailOk(email)) throw bad('Enter a valid email address.');
      if (name.length < 2) throw bad('Enter a name.');
      if (!ROLES[body.role]) throw bad('Choose a role.');
      if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('A staff account with that email already exists.');
      const temp = tempPassword(); const id = uuid(); const now = nowIso();
      db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,must_change,created_at,updated_at) VALUES (?,?,?,?,?,1,1,?,?)').run(id, email, name, hashPassword(temp), body.role, now, now);
      audit(u, 'create_staff', 'user', id, 'ok', null, { email, role: body.role });
      return { id, temp_password: temp };   // shown once; only the hash is stored
    },
    'PATCH /api/admin/staff/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'staff.manage');
      const t = db.prepare('SELECT * FROM users WHERE id=?').get(params.id);
      if (!t) throw new HttpError(404, 'Staff member not found');
      const role = body.role ?? t.role_id, active = body.active === undefined ? t.active : (body.active ? 1 : 0);
      if (!ROLES[role]) throw bad('Choose a role.');
      if (t.id === u.id && (role !== t.role_id || !active)) throw bad('You cannot change your own role or disable your own account.');
      if (t.role_id === 'super_admin' && t.active && (role !== 'super_admin' || !active) && activeSuperAdmins() <= 1) throw bad('There must always be one active Super Admin.');
      tx(db, () => {
        db.prepare('UPDATE users SET role_id=?, active=?, updated_at=? WHERE id=?').run(role, active, nowIso(), t.id);
        if (!active || role !== t.role_id) db.prepare('DELETE FROM sessions WHERE user_id=?').run(t.id);
      });
      audit(u, 'update_staff', 'user', t.id, 'ok', { role: t.role_id, active: t.active }, { role, active });
      return { ok: true };
    },
    'POST /api/admin/staff/:id/reset-password': ({ req, params }) => {
      const u = requireUser(req, 'staff.manage');
      const t = db.prepare('SELECT id FROM users WHERE id=?').get(params.id);
      if (!t) throw new HttpError(404, 'Staff member not found');
      const temp = tempPassword();
      tx(db, () => {
        db.prepare('UPDATE users SET password_hash=?, must_change=1, failed_logins=0, locked_until=NULL, updated_at=? WHERE id=?').run(hashPassword(temp), nowIso(), t.id);
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(t.id);
      });
      audit(u, 'reset_staff_password', 'user', t.id, 'ok');
      return { temp_password: temp };
    },
    'POST /api/admin/password': ({ req, body }) => {
      const u = requireUser(req);
      const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(u.id);
      if (!verifyPassword(String(body.current || ''), row.password_hash)) throw bad('Current password is incorrect.');
      const next = String(body.next || '');
      if (next.length < 12) throw bad('New password must be at least 12 characters.');
      if (next.length > 128) throw bad('New password must be at most 128 characters.');
      if (next === body.current) throw bad('Choose a password you have not used just now.');
      const keep = cookieToken(req);
      tx(db, () => {
        db.prepare('UPDATE users SET password_hash=?, must_change=0, updated_at=? WHERE id=?').run(hashPassword(next), nowIso(), u.id);
        db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(u.id, keep ? sha256(keep) : '');
      });
      audit(u, 'change_password', 'user', u.id, 'ok');
      return { ok: true };
    },

    // ================= Reports =================
    'GET /api/admin/reports': ({ req, url }) => {
      const u = requireUser(req, 'reports.view');
      const r = range(url);
      const regs = db.prepare('SELECT status, source, created_at FROM registrations').all().filter((x) => inRange(x.created_at, r));
      const byDay = (rows, f) => { const m = new Map(); for (const x of rows) { const d = f(x); m.set(d, (m.get(d) || 0) + 1); } return [...m].sort().map(([date, count]) => ({ date, count })); };
      const res = db.prepare('SELECT status, pool, party_size, service_date FROM reservations WHERE service_date BETWEEN ? AND ?').all(r.from, r.to);
      const attended = res.filter((x) => ['arrived', 'waiting', 'in_experience', 'seated', 'completed'].includes(x.status)).length;
      const noShow = res.filter((x) => x.status === 'no_show').length;
      const perDay = new Map(); for (const x of res.filter((y) => ACTIVE.includes(y.status) || y.status === 'completed')) { const p = perDay.get(x.service_date) || { reservations: 0, covers: 0 }; p.reservations++; p.covers += x.party_size; perDay.set(x.service_date, p); }
      const wl = db.prepare('SELECT status, created_at FROM waitlist_entries').all().filter((x) => inRange(x.created_at, r));
      const scans = db.prepare("SELECT s.at, COALESCE(c.name,'(no campaign)') campaign FROM link_scans s JOIN tracking_links l ON l.id=s.link_id LEFT JOIN marketing_campaigns c ON c.id=l.campaign_id WHERE s.outcome='ok'").all().filter((x) => inRange(x.at, r));
      const out = {
        range: r,
        registrations: { total: regs.length, by_day: byDay(regs, (x) => ny(x.created_at)), by_source: tally(regs, (x) => x.source), by_status: tally(regs, (x) => x.status) },
        reservations: { total: res.length, covers: res.filter((x) => ACTIVE.includes(x.status) || x.status === 'completed').reduce((s, x) => s + x.party_size, 0), by_status: tally(res, (x) => x.status), by_pool: tally(res, (x) => x.pool), by_day: [...perDay].sort().map(([date, v]) => ({ date, ...v })), no_show_rate: attended + noShow ? Math.round((noShow / (attended + noShow)) * 1000) / 10 : null },
        waitlist: { total: wl.length, by_status: tally(wl, (x) => x.status) },
        campaigns: { scans: scans.length, by_campaign: tally(scans, (x) => x.campaign) },
        coins: null,
      };
      if (can(u.role, 'coins.view')) {
        const tx_ = db.prepare("SELECT at, kind, amount_cents FROM coin_transactions").all().filter((x) => inRange(x.at, r));
        out.coins = { credited_cents: tx_.filter((x) => x.amount_cents > 0).reduce((s, x) => s + x.amount_cents, 0), redeemed_cents: -tx_.filter((x) => x.amount_cents < 0).reduce((s, x) => s + x.amount_cents, 0), outstanding_cents: db.prepare("SELECT COALESCE(SUM(balance_cents),0) s FROM coins WHERE status IN ('reserved','issued','delivered','activated','partially_redeemed','blocked')").get().s };
      }
      return out;
    },
    'GET /api/admin/reports/reservations.csv': ({ req, url, res }) => {
      const u = requireUser(req, 'registrations.export');
      const r = range(url);
      const rows = db.prepare('SELECT reference, guest_name, email, party_size, pool, service_date, start_min, status, table_label, source FROM reservations WHERE service_date BETWEEN ? AND ? ORDER BY service_date, start_min').all(r.from, r.to);
      audit(u, 'export_reservations', 'reservations', null, 'ok', null, { count: rows.length, ...r });
      res.setHeader('Content-Disposition', `attachment; filename="ts252-reservations-${r.from}-to-${r.to}.csv"`);
      const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const cols = ['reference', 'guest_name', 'email', 'party_size', 'pool', 'service_date', 'start_time', 'status', 'table', 'source'];
      return { __raw: [cols.join(','), ...rows.map((x) => [x.reference, x.guest_name, x.email, x.party_size, x.pool, x.service_date, hm(x.start_min), x.status, x.table_label, x.source].map(csvCell).join(','))].join('\n'), type: 'text/csv; charset=utf-8' };
    },

    // ================= Launch planner =================
    'GET /api/admin/launch': ({ req }) => {
      requireUser(req, 'planner.view');
      const general = getSetting('general', {});
      const base = getSetting('public_base_url', '');
      const tpl = db.prepare('SELECT COUNT(*) total, COALESCE(SUM(approved),0) approved FROM message_templates WHERE active=1').get();
      const realAdmin = db.prepare("SELECT COUNT(*) c FROM users WHERE active=1 AND role_id IN ('super_admin','owner') AND email NOT LIKE '%.test' AND email NOT LIKE '%@example.%'").get().c;
      const mode = getSetting('site_control_published', { mode: 'pre_launch' }).mode;
      const readiness = [
        { key: 'admin', label: 'A real admin account exists (not a .test address)', ok: realAdmin > 0, detail: realAdmin ? '' : 'Create one with npm run admin:create, then delete preview admins.' },
        { key: 'domain', label: 'Public web address is set to your live https domain', ok: /^https:\/\//.test(base) && !/localhost|127\.0\.0\.1/.test(base), detail: base ? `Currently ${base}` : 'Not set. QR codes would point at a local address.' },
        { key: 'email', label: 'An email provider is connected', ok: false, detail: 'No provider is connected: messages are recorded, never delivered.' },
        { key: 'templates', label: 'All email templates are approved', ok: tpl.total > 0 && tpl.approved === tpl.total, detail: `${tpl.approved} of ${tpl.total} approved.` },
        { key: 'details', label: 'Venue details are filled in (Settings)', ok: Boolean(general.venue_name && general.address && general.contact_email), detail: 'Name, address and contact email.' },
        { key: 'policies', label: 'Cancellation and age policies are written (Settings)', ok: Boolean(general.cancellation_policy && general.age_policy), detail: 'Wording must come from the client and legal.' },
        { key: 'launch_date', label: 'A launch date is set (Settings)', ok: Boolean(general.launch_date), detail: general.launch_date || 'Not set.' },
        { key: 'mode', label: 'Website mode is not Teaser or Closed', ok: !['teaser', 'closed'].includes(mode), detail: `Current mode: ${mode.replace(/_/g, ' ')}.` },
      ];
      return { tasks: db.prepare("SELECT * FROM launch_tasks ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, due_date IS NULL, due_date, created_at").all(), readiness, launch_date: general.launch_date || null };
    },
    'POST /api/admin/launch/tasks': ({ req, body }) => {
      const u = requireUser(req, 'planner.edit');
      const title = trim(body.title, 160);
      if (title.length < 3) throw bad('Write a task title.');
      const due = trim(body.due_date, 10);
      if (due && !dateOk(due)) throw bad('Use a valid due date.');
      const id = uuid(), now = nowIso();
      db.prepare('INSERT INTO launch_tasks (id,title,owner,due_date,status,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id, title, trim(body.owner, 80) || null, due || null, 'todo', trim(body.notes, 1000) || null, u.id, now, now);
      audit(u, 'create_launch_task', 'launch_task', id, 'ok');
      return { id };
    },
    'PATCH /api/admin/launch/tasks/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'planner.edit');
      const t = db.prepare('SELECT * FROM launch_tasks WHERE id=?').get(params.id);
      if (!t) throw new HttpError(404, 'Task not found');
      const n = { ...t };
      if (body.title !== undefined) { n.title = trim(body.title, 160); if (n.title.length < 3) throw bad('Write a task title.'); }
      if (body.owner !== undefined) n.owner = trim(body.owner, 80) || null;
      if (body.notes !== undefined) n.notes = trim(body.notes, 1000) || null;
      if (body.due_date !== undefined) { const d = trim(body.due_date, 10); if (d && !dateOk(d)) throw bad('Use a valid due date.'); n.due_date = d || null; }
      if (body.status !== undefined) { if (!TASK_STATUSES.includes(body.status)) throw bad('Unknown status.'); n.status = body.status; n.done_at = body.status === 'done' ? (t.done_at || nowIso()) : null; }
      db.prepare('UPDATE launch_tasks SET title=?,owner=?,due_date=?,status=?,notes=?,done_at=?,updated_at=? WHERE id=?').run(n.title, n.owner, n.due_date, n.status, n.notes, n.done_at, nowIso(), t.id);
      audit(u, 'update_launch_task', 'launch_task', t.id, 'ok', { status: t.status }, { status: n.status });
      return { ok: true };
    },
    'DELETE /api/admin/launch/tasks/:id': ({ req, params }) => {
      const u = requireUser(req, 'planner.edit');
      if (!db.prepare('DELETE FROM launch_tasks WHERE id=?').run(params.id).changes) throw new HttpError(404, 'Task not found');
      audit(u, 'delete_launch_task', 'launch_task', params.id, 'ok');
      return { ok: true };
    },
    'POST /api/admin/launch/starter': ({ req }) => {
      const u = requireUser(req, 'planner.edit');
      const starter = ['Legal review: consent wording, age gate, analytics notice', 'Client approves every email template', 'Choose and connect an email provider', 'Point the live domain at the server and set the public web address', 'Create real admin accounts and delete preview admins', 'Fill in venue details and policies in Settings', 'Set up database backups', 'Print QR codes only after the public web address is final'];
      const now = nowIso(); let added = 0;
      tx(db, () => { for (const t of starter) if (!db.prepare('SELECT 1 FROM launch_tasks WHERE title=?').get(t)) { db.prepare('INSERT INTO launch_tasks (id,title,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(uuid(), t, 'todo', u.id, now, now); added++; } });
      audit(u, 'add_starter_tasks', 'launch_task', null, 'ok', null, { added });
      return { added };
    },

    // ================= Settings & integrations =================
    'GET /api/admin/settings/general': ({ req }) => { requireUser(req, 'settings.view'); return { values: { ...Object.fromEntries(Object.keys(GENERAL_FIELDS).map((k) => [k, ''])), ...getSetting('general', {}) } }; },
    'PUT /api/admin/settings/general': ({ req, body }) => {
      const u = requireUser(req, 'settings.edit');
      const next = {};
      for (const [k, max] of Object.entries(GENERAL_FIELDS)) next[k] = trim(body[k], max);
      if (next.contact_email && !emailOk(next.contact_email)) throw bad('Enter a valid contact email.');
      if (next.launch_date && !dateOk(next.launch_date)) throw bad('Enter a valid launch date.');
      const before = getSetting('general', {});
      putSetting('general', next);
      audit(u, 'update_settings', 'settings', 'general', 'ok', before, next);
      return { ok: true };
    },
    'GET /api/admin/integrations': ({ req }) => {
      requireUser(req, 'integrations.view');
      const sent = db.prepare("SELECT COUNT(*) c FROM communication_logs WHERE status='test_logged'").get().c;
      return { rows: INTEGRATIONS.map((i) => (i.id === 'email' ? { ...i, note: `${i.note} ${sent} message${sent === 1 ? '' : 's'} recorded so far.` } : i)) };
    },

    // ================= Credits & redemptions =================
    'GET /api/admin/credits': ({ req, url }) => {
      requireUser(req, 'coins.view');
      const kind = url.searchParams.get('kind') || '';
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1), size = 25;
      const w = ['1=1'], a = [];
      if (kind === 'credit') w.push('t.amount_cents>0'); else if (kind === 'redemption') w.push('t.amount_cents<0');
      const where = w.join(' AND ');
      const total = db.prepare(`SELECT COUNT(*) c FROM coin_transactions t WHERE ${where}`).get(...a).c;
      const sums = db.prepare(`SELECT COALESCE(SUM(CASE WHEN amount_cents>0 THEN amount_cents END),0) credited, COALESCE(-SUM(CASE WHEN amount_cents<0 THEN amount_cents END),0) redeemed FROM coin_transactions t WHERE ${where}`).get(...a);
      const rows = db.prepare(`SELECT t.id, t.at, t.kind, t.amount_cents, t.balance_after_cents, t.note, c.serial, g.full_name holder, ca.name corporate, r.reference reservation, u.name staff
        FROM coin_transactions t JOIN coins c ON c.id=t.coin_id LEFT JOIN guests g ON g.id=c.guest_id LEFT JOIN corporate_accounts ca ON ca.id=c.corporate_id LEFT JOIN reservations r ON r.id=t.reservation_id LEFT JOIN users u ON u.id=t.user_id
        WHERE ${where} ORDER BY t.at DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size);
      const outstanding = db.prepare("SELECT COALESCE(SUM(balance_cents),0) s FROM coins WHERE status IN ('reserved','issued','delivered','activated','partially_redeemed','blocked')").get().s;
      return { rows, total, page, size, credited_cents: sums.credited, redeemed_cents: sums.redeemed, outstanding_cents: outstanding };
    },
    'GET /api/admin/credits/export.csv': ({ req, res }) => {
      const u = requireUser(req, 'coins.export');
      const rows = db.prepare('SELECT t.at, t.kind, t.amount_cents, t.balance_after_cents, c.serial, g.full_name holder, r.reference reservation FROM coin_transactions t JOIN coins c ON c.id=t.coin_id LEFT JOIN guests g ON g.id=c.guest_id LEFT JOIN reservations r ON r.id=t.reservation_id ORDER BY t.at').all();
      audit(u, 'export_coin_ledger', 'coins', null, 'ok', null, { count: rows.length });
      res.setHeader('Content-Disposition', 'attachment; filename="ts252-coin-ledger.csv"');
      const usd = (c) => (c / 100).toFixed(2);
      const cols = ['at_utc', 'kind', 'amount_usd', 'balance_after_usd', 'coin_serial', 'holder', 'reservation'];
      return { __raw: [cols.join(','), ...rows.map((x) => [x.at, x.kind, usd(x.amount_cents), usd(x.balance_after_cents), x.serial, x.holder, x.reservation].map(csvCell).join(','))].join('\n'), type: 'text/csv; charset=utf-8' };
    },

    // ================= Seating =================
    'GET /api/admin/seating/tables': ({ req }) => { requireUser(req, 'seating.view'); return { rows: db.prepare('SELECT * FROM seating_tables ORDER BY zone IS NULL, zone, label').all() }; },
    'POST /api/admin/seating/tables': ({ req, body }) => {
      const u = requireUser(req, 'seating.edit');
      const label = trim(body.label, 30).toUpperCase(), seats = Number(body.seats);
      if (!label) throw bad('Give the table a label.');
      if (!Number.isInteger(seats) || seats < 1 || seats > 50) throw bad('Seats must be 1–50.');
      if (db.prepare('SELECT 1 FROM seating_tables WHERE label=?').get(label)) throw bad('A table with that label already exists.');
      const id = uuid();
      db.prepare('INSERT INTO seating_tables (id,label,seats,zone,active,created_at) VALUES (?,?,?,?,1,?)').run(id, label, seats, trim(body.zone, 40) || null, nowIso());
      audit(u, 'create_table', 'seating_table', id, 'ok', null, { label, seats });
      return { id };
    },
    'PATCH /api/admin/seating/tables/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'seating.edit');
      const t = db.prepare('SELECT * FROM seating_tables WHERE id=?').get(params.id);
      if (!t) throw new HttpError(404, 'Table not found');
      const seats = body.seats === undefined ? t.seats : Number(body.seats);
      if (!Number.isInteger(seats) || seats < 1 || seats > 50) throw bad('Seats must be 1–50.');
      const zone = body.zone === undefined ? t.zone : (trim(body.zone, 40) || null);
      const active = body.active === undefined ? t.active : (body.active ? 1 : 0);
      db.prepare('UPDATE seating_tables SET seats=?, zone=?, active=? WHERE id=?').run(seats, zone, active, t.id);
      audit(u, 'update_table', 'seating_table', t.id, 'ok', { seats: t.seats, zone: t.zone, active: t.active }, { seats, zone, active });
      return { ok: true };
    },
    'GET /api/admin/seating/plan': ({ req, url }) => {
      requireUser(req, 'seating.view');
      const date = url.searchParams.get('date') || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      if (!dateOk(date)) throw bad('Choose a valid date.');
      const marks = ACTIVE.map(() => '?').join(',');
      const reservations = db.prepare(`SELECT id, reference, guest_name, party_size, pool, start_min, duration_min, status, table_label FROM reservations WHERE service_date=? AND status IN (${marks}) ORDER BY start_min, guest_name`).all(date, ...ACTIVE);
      return { date, tables: db.prepare('SELECT * FROM seating_tables WHERE active=1 ORDER BY zone IS NULL, zone, label').all(), reservations };
    },
    'POST /api/admin/seating/assign': ({ req, body }) => {
      const u = requireUser(req, 'seating.edit');
      const r = db.prepare('SELECT * FROM reservations WHERE id=?').get(body.reservation_id);
      if (!r) throw new HttpError(404, 'Reservation not found');
      if (!ACTIVE.includes(r.status)) throw bad('Only active reservations can be seated at a table.');
      let label = null;
      if (body.table_label) {
        const t = db.prepare('SELECT * FROM seating_tables WHERE label=? AND active=1').get(String(body.table_label));
        if (!t) throw bad('That table does not exist or is switched off.');
        const marks = ACTIVE.map(() => '?').join(',');
        const clash = db.prepare(`SELECT reference, guest_name FROM reservations WHERE id<>? AND service_date=? AND table_label=? AND status IN (${marks}) AND start_min < ? AND start_min + duration_min > ?`).get(r.id, r.service_date, t.label, ...ACTIVE, r.start_min + r.duration_min, r.start_min);
        if (clash) throw new HttpError(409, `${t.label} is already taken then by ${clash.guest_name} (${clash.reference}).`);
        if (r.party_size > t.seats && body.force !== true) { const e = new HttpError(409, `${t.label} seats ${t.seats} but the party is ${r.party_size}.`); e.info = { oversize: true }; throw e; }
        label = t.label;
      }
      db.prepare('UPDATE reservations SET table_label=?, updated_at=? WHERE id=?').run(label, nowIso(), r.id);
      audit(u, label ? 'seat_reservation' : 'unseat_reservation', 'reservation', r.id, 'ok', { table: r.table_label }, { table: label, forced: Boolean(body.force) });
      return { ok: true };
    },
  };
}
