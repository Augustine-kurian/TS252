import { tx } from './db.js';
import { commercialRoutes } from './commercial.js';
import { commsRoutes } from './comms.js';
import { waitlistRoutes, expireDue } from './waitlist.js';
import { marketingRoutes } from './marketing.js';
import { memberRoutes } from './members.js';
import { opsRoutes } from './ops.js';
import { bookingRoutes } from './booking.js';
import { cardRoutes } from './cards.js';
import { authRoutes } from './auth.js';
import { portalRoutes } from './portal.js';
import { serviceRoutes } from './service.js';
import { businessRoutes } from './business.js';
import { mediaRoutes, serveMedia } from './media.js';
import { isDemo } from './shared.js';
import { reservationRoutes, nyToday, ACTIVE } from './reservations.js';
import { hashPassword, verifyPassword, newToken, sha256, uuid, nowIso, can, makeLimiter, ROLES } from './security.js';

export const MODES = ['teaser', 'pre_launch', 'invitation_only', 'soft_launch', 'live', 'closed'];
export const FLAG_KEYS = ['registration', 'voice_challenge', 'alternative_entry', 'public_booking', 'vip_booking', 'corporate_booking', 'location_visibility', 'menu_visibility', 'invitation_request', 'walk_in_requests', 'launch_countdown', 'maintenance'];
export const REG_STATUSES = ['new', 'verified', 'interested', 'waitlisted', 'pending_approval', 'invited', 'accepted', 'reserved', 'visited', 'repeat_guest', 'unsubscribed', 'archived'];
export const DEFAULT_SITE = {
  mode: 'pre_launch',
  flags: Object.fromEntries(FLAG_KEYS.map((k) => [k, ['registration', 'alternative_entry'].includes(k)])),
  closed_message: '',
};
const TARGET = 5000;
const SESSION_COOKIE = 'ts252_admin';

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m) => new HttpError(400, m);

export function createApi(db, { secureCookies = false, scheduler = false } = {}) {
  const sendAsSystem = { fn: null };
  const limitLogin = makeLimiter(10, 10 * 60_000);
  const limitReg = makeLimiter(8, 10 * 60_000);
  const limitEvents = makeLimiter(120, 60_000);

  // ---------- helpers ----------
  const getSetting = (key, fallback) => {
    const r = db.prepare('SELECT value_json FROM settings WHERE key=?').get(key);
    return r ? JSON.parse(r.value_json) : fallback;
  };
  const putSetting = (key, val) => db.prepare('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at').run(key, JSON.stringify(val), nowIso());
  const published = () => getSetting('site_control_published', DEFAULT_SITE);
  const audit = (user, action, entity, entityId, outcome, before, after) =>
    db.prepare('INSERT INTO audit_logs VALUES (?,?,?,?,?,?,?,?,?,?)').run(uuid(), nowIso(), user?.id ?? null, user?.email ?? null, action, entity ?? null, entityId ?? null, outcome, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null);

  const parseCookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, v.join('=')]));
  const ip = (req) => sha256(req.socket?.remoteAddress || 'x'); // hashed in memory only for rate limiting, never stored

  function currentUser(req) {
    const tok = parseCookies(req)[SESSION_COOKIE];
    if (!tok) return null;
    const row = db.prepare('SELECT u.id,u.email,u.name,u.role_id,u.active,u.must_change,s.expires_at,s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?').get(sha256(tok));
    if (!row || !row.active) return null;
    if (row.expires_at < nowIso()) { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(row.token_hash); return null; }
    return { id: row.id, email: row.email, name: row.name, role: row.role_id, must_change: Boolean(row.must_change) };
  }
  const requireUser = (req, perm) => {
    const u = currentUser(req);
    if (!u) throw new HttpError(401, 'Sign in required');
    if (perm && !can(u.role, perm)) { audit(u, `denied:${perm}`, null, null, 'forbidden'); throw new HttpError(403, 'You do not have permission to do that'); }
    return u;
  };

  const trim = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const emailOk = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e) && e.length <= 254;

  // ---------- public ----------
  const publicRoutes = {
    'GET /api/public/site-config': () => {
      const s = published();
      return { mode: s.mode, flags: s.flags, closed_message: s.closed_message || '', registration_open: registrationOpen(s), invitation_request_open: Boolean(s.flags.invitation_request) && !['teaser', 'closed'].includes(s.mode) && !s.flags.maintenance };
    },

    'POST /api/public/events': ({ req, body }) => {
      if (!limitEvents(ip(req))) throw new HttpError(429, 'Too many events');
      const sid = typeof body.sessionId === 'string' && /^[0-9a-f-]{36}$/.test(body.sessionId) ? body.sessionId : null;
      if (!sid) throw bad('sessionId required');
      const events = Array.isArray(body.events) ? body.events.slice(0, 20) : [];
      if (!db.prepare('SELECT 1 FROM website_sessions WHERE id=?').get(sid)) {
        const l = body.landing || {};
        let host = '';
        try { host = new URL(String(l.referrer || '')).hostname.replace(/^www\./, ''); } catch { /* none */ }
        const ua = String(req.headers['user-agent'] || '');
        const device = /ipad|tablet/i.test(ua) ? 'tablet' : /mobi|android|iphone/i.test(ua) ? 'mobile' : 'desktop';
        const src = trim(l.utm_source, 60).toLowerCase() || host || 'direct';
        db.prepare('INSERT INTO website_sessions VALUES (?,?,?,?,?,?,?,?,?)').run(sid, nowIso(), trim(l.path, 200), host, src, trim(l.utm_medium, 60), trim(l.utm_campaign, 80), trim(l.qr, 40), device);
      }
      const ins = db.prepare('INSERT INTO analytics_events VALUES (?,?,?,?,?,?)');
      for (const e of events) {
        const name = trim(e?.name, 40);
        if (!/^[a-z0-9_]{1,40}$/.test(name)) continue;
        const props = JSON.stringify(e.props && typeof e.props === 'object' ? e.props : {}).slice(0, 1000);
        ins.run(uuid(), sid, nowIso(), name, trim(e.path, 200), props);
      }
      return { ok: true };
    },

    'POST /api/public/registrations': ({ req, body }) => {
      if (!limitReg(ip(req))) throw new HttpError(429, 'Too many attempts. Please try again later.');
      if (!registrationOpen(published())) throw new HttpError(403, 'Registration is not open right now.');
      const email = trim(body.email, 254).toLowerCase();
      const name = trim(body.name, 120);
      if (name.length < 2) throw bad('Please enter your name.');
      if (!emailOk(email)) throw bad('Please enter a valid email address.');
      const now = nowIso();
      const a = body.attribution || {};
      const result = tx(db, () => {
        let g = db.prepare('SELECT id FROM guests WHERE email=?').get(email);
        if (!g) {
          const id = uuid();
          db.prepare('INSERT INTO guests (id,email,full_name,phone,city,state,country,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
            .run(id, email, name, trim(body.phone, 30) || null, trim(body.city, 80) || null, trim(body.state, 80) || null, trim(body.country, 80) || null, 'public', now, now);
          g = { id };
        } else {
          db.prepare('UPDATE guests SET full_name=?, updated_at=? WHERE id=?').run(name, now, g.id);
        }
        let reg = db.prepare('SELECT id,reference FROM registrations WHERE guest_id=?').get(g.id);
        const duplicate = Boolean(reg);
        if (!reg) {
          const reference = `TS252-R-${newToken().replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase()}`;
          const sid = typeof a.sessionId === 'string' && /^[0-9a-f-]{36}$/.test(a.sessionId) ? a.sessionId : null;
          reg = { id: uuid(), reference };
          db.prepare('INSERT INTO registrations (id,reference,guest_id,status,source,medium,campaign,qr_ref,session_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
            .run(reg.id, reference, g.id, 'new', trim(a.source, 60).toLowerCase() || 'direct', trim(a.medium, 60), trim(a.campaign, 80), trim(a.qr, 40), sid, now, now);
        }
        // Consent is its own record, never inferred from registering.
        db.prepare('INSERT INTO guest_consents VALUES (?,?,?,?,?,?)').run(uuid(), g.id, 'marketing_email', body.marketingConsent === true ? 1 : 0, 'registration_form', now);
        return { reference: reg.reference, duplicate };
      });
      if (!result.duplicate) db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), 'registration', 'New registration', `${name} joined the list.`, nowIso());
      // Duplicates get the same response so the form cannot be used to probe which emails exist.
      return { ok: true, reference: result.reference };
    },

    'POST /api/public/enquiries': ({ req, body }) => {
      if (!limitReg(ip(req))) throw new HttpError(429, 'Too many attempts. Please try again later.');
      const email = trim(body.email, 254).toLowerCase();
      const name = trim(body.name, 120), message = trim(body.message, 2000);
      if (name.length < 2 || !emailOk(email) || message.length < 3) throw bad('Please complete name, email and message.');
      const id = uuid();
      db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), 'enquiry', 'New enquiry', `${name}: ${message.slice(0, 80)}`, nowIso());
      db.prepare('INSERT INTO enquiries (id,category,name,email,message,source,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, trim(body.category, 40) || 'general', name, email, message, trim(body.source, 60), 'new', nowIso());
      return { ok: true, id };
    },
  };

  function registrationOpen(s) { return Boolean(s.flags.registration) && s.mode !== 'teaser' && !s.flags.maintenance; }

  // ---------- admin ----------
  const adminRoutes = {
    'POST /api/admin/login': ({ req, res, body }) => {
      if (!limitLogin(ip(req))) throw new HttpError(429, 'Too many sign-in attempts. Try again in a few minutes.');
      const email = trim(body.email, 254).toLowerCase();
      const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
      const fail = () => { audit({ email }, 'login', 'user', u?.id, 'failed'); return new HttpError(401, 'Email or password is incorrect.'); };
      if (!u || !u.active || (u.is_demo && !isDemo())) { verifyPassword('x', 'scrypt$AAAA$AAAA'); throw fail(); }
      if (u.locked_until && u.locked_until > nowIso()) throw new HttpError(423, 'Account temporarily locked. Try again later.');
      if (!verifyPassword(String(body.password || ''), u.password_hash)) {
        const n = u.failed_logins + 1;
        db.prepare('UPDATE users SET failed_logins=?, locked_until=? WHERE id=?').run(n >= 5 ? 0 : n, n >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null, u.id);
        throw fail();
      }
      if (u.totp_enabled) throw new HttpError(401, 'This account uses two-step sign-in. Use the /login page.');
      db.prepare('UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?').run(u.id);
      const token = newToken();
      const remember = body.remember === true;
      const ttl = remember ? 30 * 86400_000 : 12 * 3600_000;
      db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)').run(sha256(token), u.id, nowIso(), new Date(Date.now() + ttl).toISOString(), remember ? 1 : 0);
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(ttl / 1000)}${secureCookies ? '; Secure' : ''}`);
      const user = { id: u.id, email: u.email, name: u.name, role: u.role_id, must_change: Boolean(u.must_change) };
      audit(user, 'login', 'user', u.id, 'ok');
      return { user: publicUser(user) };
    },
    'POST /api/admin/logout': ({ req, res }) => {
      const tok = parseCookies(req)[SESSION_COOKIE];
      const u = currentUser(req);
      if (tok) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(tok));
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
      if (u) audit(u, 'logout', 'user', u.id, 'ok');
      return { ok: true };
    },
    'GET /api/admin/me': ({ req }) => ({ user: publicUser(requireUser(req)) }),

    'GET /api/admin/dashboard': ({ req, url }) => {
      requireUser(req, 'dashboard.view');
      const days = [1, 7, 30, 90].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
      const since = new Date(Date.now() - days * 86400_000).toISOString();
      const prev = new Date(Date.now() - 2 * days * 86400_000).toISOString();
      const one = (sql, ...a) => db.prepare(sql).get(...a).n;
      const sess = one('SELECT COUNT(*) n FROM website_sessions WHERE started_at>=?', since);
      const sessPrev = one('SELECT COUNT(*) n FROM website_sessions WHERE started_at>=? AND started_at<?', prev, since);
      const regs = one('SELECT COUNT(*) n FROM registrations WHERE created_at>=?', since);
      const regsPrev = one('SELECT COUNT(*) n FROM registrations WHERE created_at>=? AND created_at<?', prev, since);
      const total = one("SELECT COUNT(*) n FROM registrations WHERE status!='archived'");
      const verified = one("SELECT COUNT(*) n FROM registrations WHERE status NOT IN ('new','archived','unsubscribed')");
      const startOfDay = new Date(); startOfDay.setUTCHours(0, 0, 0, 0);
      const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
      const bucket = (table, col) => Object.fromEntries(db.prepare(`SELECT substr(${col},1,10) d, COUNT(*) n FROM ${table} WHERE ${col}>=? GROUP BY d`).all(since).map((r) => [r.d, r.n]));
      const sBy = bucket('website_sessions', 'started_at'), rBy = bucket('registrations', 'created_at');
      const series = [];
      for (let i = Math.max(days, 2) - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
        series.push({ date: d, visitors: sBy[d] || 0, registrations: rBy[d] || 0 });
      }
      const voiceSteps = ['voice_started', 'voice_success', 'alt_entry'];
      return {
        days, target: TARGET, mode: published().mode,
        kpis: {
          visitors: { value: sess, previous: sessPrev },
          registrations: { value: regs, previous: regsPrev },
          waitlist: { value: one("SELECT COUNT(*) n FROM waitlist_entries WHERE status IN ('pending','approved','deferred')"), previous: null },
          reservations: { value: one("SELECT COUNT(*) n FROM reservations WHERE status IN ('confirmed','reconfirmed') AND service_date>=?", nyToday()), previous: null, note: 'Confirmed, today onward' },
        },
        registrationTarget: {
          total, verified, remaining: Math.max(TARGET - total, 0), percent: Math.round((total / TARGET) * 10000) / 100,
          today: one('SELECT COUNT(*) n FROM registrations WHERE created_at>=?', startOfDay.toISOString()),
          week: one('SELECT COUNT(*) n FROM registrations WHERE created_at>=?', weekAgo),
        },
        series,
        funnel: [
          { label: 'Website visitors', value: sess },
          { label: 'Entered website (/home)', value: one("SELECT COUNT(DISTINCT session_id) n FROM analytics_events WHERE name='page_view' AND path='/home' AND at>=?", since) },
          { label: 'Registered', value: regs },
          { label: 'Invitation requests', value: one('SELECT COUNT(*) n FROM waitlist_entries WHERE created_at>=?', since) },
          { label: 'Invitations issued', value: one('SELECT COUNT(*) n FROM invitations WHERE issued_at>=?', since) },
          { label: 'Invitations accepted', value: one('SELECT COUNT(*) n FROM invitations WHERE accepted_at>=?', since) },
        ],
        voice: Object.fromEntries(voiceSteps.map((n) => [n, one('SELECT COUNT(*) n FROM analytics_events WHERE name=? AND at>=?', n, since)])),
        sources: db.prepare('SELECT source, COUNT(*) sessions FROM website_sessions WHERE started_at>=? GROUP BY source ORDER BY sessions DESC LIMIT 10').all(since),
        recentRegistrations: db.prepare('SELECT r.reference, g.full_name name, r.source, r.status, r.created_at FROM registrations r JOIN guests g ON g.id=r.guest_id ORDER BY r.created_at DESC LIMIT 6').all(),
        recentActivity: can(requireUser(req).role, 'audit.view') ? db.prepare('SELECT at, user_email, action, outcome FROM audit_logs ORDER BY at DESC LIMIT 6').all() : [],
        todayReservations: db.prepare("SELECT guest_name, party_size, start_min, status, pool FROM reservations WHERE service_date=? AND status IN (" + ACTIVE.map((x) => `'${x}'`).join(',') + ") ORDER BY start_min LIMIT 8").all(nyToday()),
        vault: (() => { const c = (w) => db.prepare(`SELECT COUNT(*) n FROM coins ${w}`).get().n; return { total: c(''), available: c("WHERE status='in_stock'"), issued: c("WHERE status IN ('issued','delivered','activated','partially_redeemed','fully_redeemed')"), active: c("WHERE status IN ('activated','partially_redeemed')"), redeemed: c("WHERE status='fully_redeemed'"), outstanding_cents: db.prepare("SELECT COALESCE(SUM(balance_cents),0) n FROM coins WHERE status IN ('reserved','issued','delivered','activated','partially_redeemed','blocked')").get().n, corporate_accounts: db.prepare("SELECT COUNT(*) n FROM corporate_accounts WHERE status='active'").get().n, active_vip: db.prepare("SELECT COUNT(*) n FROM memberships WHERE status='active'").get().n }; })(),
        notBuilt: ['Payments', 'CMS', 'Kerala Journey control'],
      };
    },

    'GET /api/admin/registrations': ({ req, url }) => {
      requireUser(req, 'registrations.view');
      const { where, args } = regFilter(url);
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
      const size = Math.min(100, Math.max(5, Number(url.searchParams.get('size')) || 25));
      const sortCol = { created: 'r.created_at', name: 'g.full_name', status: 'r.status', source: 'r.source' }[url.searchParams.get('sort')] || 'r.created_at';
      const dir = url.searchParams.get('dir') === 'asc' ? 'ASC' : 'DESC';
      const total = db.prepare(`SELECT COUNT(*) n FROM registrations r JOIN guests g ON g.id=r.guest_id ${where}`).get(...args).n;
      const rows = db.prepare(`SELECT r.id, r.reference, g.full_name name, g.email, g.city, g.country, r.status, r.source, r.campaign, r.qr_ref, r.tags, r.created_at,
        (SELECT granted FROM guest_consents c WHERE c.guest_id=g.id AND c.kind='marketing_email' ORDER BY at DESC LIMIT 1) marketing_consent
        FROM registrations r JOIN guests g ON g.id=r.guest_id ${where} ORDER BY ${sortCol} ${dir} LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
      return { rows, total, page, size };
    },
    'GET /api/admin/registrations/export.csv': ({ req, url, res }) => {
      const u = requireUser(req, 'registrations.export');
      const { where, args } = regFilter(url);
      const rows = db.prepare(`SELECT r.reference, g.full_name, g.email, g.city, g.country, r.status, r.source, r.campaign, r.qr_ref, r.created_at FROM registrations r JOIN guests g ON g.id=r.guest_id ${where} ORDER BY r.created_at DESC LIMIT 50000`).all(...args);
      audit(u, 'export_registrations', 'registrations', null, 'ok', null, { count: rows.length });
      const cols = ['reference', 'full_name', 'email', 'city', 'country', 'status', 'source', 'campaign', 'qr_ref', 'created_at'];
      // Cells starting with = + - @ are prefixed so spreadsheets never execute guest-supplied text.
      const cell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
      res.setHeader('Content-Disposition', 'attachment; filename="ts252-registrations.csv"');
      return { __raw: [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n'), type: 'text/csv; charset=utf-8' };
    },
    'PATCH /api/admin/registrations/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'registrations.edit');
      const row = db.prepare('SELECT r.*, g.id gid FROM registrations r JOIN guests g ON g.id=r.guest_id WHERE r.id=?').get(params.id);
      if (!row) throw new HttpError(404, 'Registration not found');
      const status = body.status ?? row.status;
      if (!REG_STATUSES.includes(status)) throw bad('Unknown status');
      const tags = body.tags !== undefined ? trim(String(body.tags), 200) : row.tags;
      tx(db, () => {
        db.prepare('UPDATE registrations SET status=?, tags=?, updated_at=? WHERE id=?').run(status, tags, nowIso(), row.id);
        if (status === 'unsubscribed' && row.status !== 'unsubscribed') db.prepare('INSERT INTO guest_consents VALUES (?,?,?,?,?,?)').run(uuid(), row.gid, 'marketing_email', 0, 'admin_unsubscribe', nowIso());
        audit(u, 'update_registration', 'registration', row.id, 'ok', { status: row.status, tags: row.tags }, { status, tags });
      });
      return { ok: true };
    },
    'POST /api/admin/registrations/:id/notes': ({ req, params, body }) => {
      const u = requireUser(req, 'registrations.edit');
      const row = db.prepare('SELECT guest_id FROM registrations WHERE id=?').get(params.id);
      const text = trim(body.body, 2000);
      if (!row) throw new HttpError(404, 'Registration not found');
      if (!text) throw bad('Note is empty');
      db.prepare('INSERT INTO guest_notes VALUES (?,?,?,?,?)').run(uuid(), row.guest_id, u.id, text, nowIso());
      audit(u, 'add_note', 'guest', row.guest_id, 'ok');
      return { ok: true };
    },
    'GET /api/admin/registrations/:id/notes': ({ req, params }) => {
      requireUser(req, 'registrations.view');
      const row = db.prepare('SELECT guest_id FROM registrations WHERE id=?').get(params.id);
      if (!row) throw new HttpError(404, 'Registration not found');
      return { notes: db.prepare('SELECT n.body, n.at, u.name author FROM guest_notes n LEFT JOIN users u ON u.id=n.user_id WHERE n.guest_id=? ORDER BY n.at DESC').all(row.guest_id) };
    },

    'GET /api/admin/site-control': ({ req }) => {
      requireUser(req, 'site.view');
      return { published: published(), draft: getSetting('site_control_draft', published()), modes: MODES, flagKeys: FLAG_KEYS,
        history: db.prepare('SELECT h.id, h.at, h.note, h.config_json, u.name by_name FROM business_mode_history h LEFT JOIN users u ON u.id=h.user_id ORDER BY h.at DESC LIMIT 20').all().map((h) => ({ ...h, config: JSON.parse(h.config_json), config_json: undefined })) };
    },
    'PUT /api/admin/site-control/draft': ({ req, body }) => {
      const u = requireUser(req, 'site.configure');
      const cfg = validateSite(body);
      putSetting('site_control_draft', cfg);
      audit(u, 'save_site_draft', 'site_control', null, 'ok', null, cfg);
      return { ok: true };
    },
    'POST /api/admin/site-control/publish': ({ req, body }) => {
      const u = requireUser(req, 'site.publish');
      const cfg = body && body.rollbackTo
        ? JSON.parse(db.prepare('SELECT config_json FROM business_mode_history WHERE id=?').get(body.rollbackTo)?.config_json ?? 'null')
        : getSetting('site_control_draft', null);
      if (!cfg) throw bad('Nothing to publish');
      const before = published();
      tx(db, () => {
        putSetting('site_control_published', validateSite(cfg));
        putSetting('site_control_draft', cfg);
        db.prepare('INSERT INTO business_mode_history VALUES (?,?,?,?,?)').run(uuid(), nowIso(), u.id, JSON.stringify(cfg), body?.rollbackTo ? 'rollback' : trim(body?.note, 200) || null);
        audit(u, body?.rollbackTo ? 'rollback_site' : 'publish_site', 'site_control', null, 'ok', before, cfg);
      });
      return { ok: true };
    },

    'GET /api/admin/audit': ({ req }) => {
      requireUser(req, 'audit.view');
      return { rows: db.prepare('SELECT at, user_email, action, entity, outcome FROM audit_logs ORDER BY at DESC LIMIT 200').all() };
    },
    'GET /api/admin/enquiries': ({ req }) => {
      requireUser(req, 'enquiries.view');
      return { rows: db.prepare('SELECT id, category, name, email, message, source, status, created_at FROM enquiries ORDER BY created_at DESC LIMIT 200').all() };
    },
  };

  function regFilter(url) {
    const w = ['1=1'], a = [];
    const q = trim(url.searchParams.get('q') || '', 80);
    if (q) { w.push('(g.full_name LIKE ? OR g.email LIKE ? OR r.reference LIKE ?)'); const like = `%${q.replace(/[%_]/g, '')}%`; a.push(like, like, like); }
    const st = url.searchParams.get('status');
    if (st && REG_STATUSES.includes(st)) { w.push('r.status=?'); a.push(st); }
    const src = trim(url.searchParams.get('source') || '', 60);
    if (src) { w.push('r.source=?'); a.push(src); }
    return { where: 'WHERE ' + w.join(' AND '), args: a };
  }
  function validateSite(c) {
    if (!c || !MODES.includes(c.mode)) throw bad('Unknown mode');
    const flags = {};
    for (const k of FLAG_KEYS) flags[k] = Boolean(c.flags?.[k]);
    return { mode: c.mode, flags, closed_message: trim(c.closed_message, 300) };
  }
  const publicUser = (u) => ({ ...u, roleLabel: ROLES[u.role]?.label, permissions: ROLES[u.role]?.perms });

  const ctx = { db, requireUser, audit, HttpError, trim, secureCookies, currentUser, staffCookie: SESSION_COOKIE, getPublished: published };
  const auth = authRoutes(ctx);
  const who = auth._who; delete auth._who;
  const listeners = new Set();   // live dashboard refresh (server-sent events)
  const changed = () => { for (const r of listeners) r.write('data: changed\n\n'); };
  const demoRoutes = { 'GET /api/demo/roles': () => { if (!isDemo()) throw new HttpError(404, 'Not found'); return { roles: db.prepare('SELECT value_json v FROM settings WHERE key=?').get('demo_roles') ? JSON.parse(db.prepare('SELECT value_json v FROM settings WHERE key=?').get('demo_roles').v) : [] }; } };
  const routes = { ...auth, ...portalRoutes({ ...ctx, who }), ...serviceRoutes(ctx), ...businessRoutes(ctx), ...mediaRoutes(ctx), ...demoRoutes, ...publicRoutes, ...adminRoutes, ...reservationRoutes({ db, requireUser, audit, HttpError, trim }), ...commercialRoutes({ db, requireUser, audit, HttpError, trim }), ...commsRoutes({ db, requireUser, audit, HttpError, trim, sendAsSystem }), ...waitlistRoutes({ db, requireUser, audit, HttpError, trim, getPublished: published }), ...marketingRoutes({ db, requireUser, audit, HttpError, trim }), ...memberRoutes({ db, requireUser, audit, HttpError, trim, secureCookies }), ...opsRoutes({ db, requireUser, audit, HttpError, trim }), ...bookingRoutes({ db, requireUser, audit, HttpError, trim, getPublished: published }), ...cardRoutes({ db, requireUser, audit, HttpError, trim, secureCookies }) };
  // Scheduled campaigns are picked up by an in-process timer (dev/preview server). Not a substitute for a real job runner in production.
  if (scheduler) setInterval(() => { try { expireDue(db); for (const c of db.prepare("SELECT id FROM communication_campaigns WHERE status='scheduled' AND scheduled_at<=?").all(nowIso())) sendAsSystem.fn(c.id); } catch (e) { console.error('[scheduler]', e.message); } }, 30_000).unref();
  const compiled = Object.keys(routes).map((k) => {
    const [method, pattern] = k.split(' ');
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => { keys.push(n); return '([^/]+)'; }).replace(/\./g, '\\.') + '$');
    return { method, re, keys, fn: routes[k] };
  });

  // Returns true when the request was an /api request (handled here).
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const short = /^\/q\/([^/]+)\/?$/.exec(url.pathname);   // printed short links: /q/TSQ-XXXXXX
    if (short && req.method === 'GET') url.pathname = `/api/public/go/${short[1]}`;
    else if (url.pathname.startsWith('/media-files/')) { serveMedia(req, res, url.pathname); return true; }
    else if (!url.pathname.startsWith('/api/')) return false;
    if (url.pathname === '/api/live' && req.method === 'GET') {
      if (!who(req)) { res.statusCode = 401; res.end(); return true; }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': ok\n\n'); listeners.add(res); req.on('close', () => listeners.delete(res));
      return true;
    }
    const send = (status, payload) => {
      res.statusCode = status;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (payload && payload.__redirect) { res.statusCode = 302; res.setHeader('Location', payload.__redirect); res.end(); return; }
      if (payload && payload.__raw !== undefined) { res.setHeader('Content-Type', payload.type); res.end(payload.__raw); return; }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(payload));
    };
    try {
      const method = url.pathname === '/api/admin/intro/upload' && req.method === 'POST' ? 'UPLOAD' : req.method;
      const route = compiled.find((r) => r.method === method && r.re.test(url.pathname));
      if (!route) return send(404, { error: 'Not found' }), true;
      if (req.method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request refused');
      }
      const m = route.re.exec(url.pathname);
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      let body = {};
      if (req.method !== 'GET' && method !== 'UPLOAD') {
        let size = 0; const chunks = [];
        const cap = /^\/api\/(admin\/(import|organizations)|menu)/.test(url.pathname) ? 3 * 1024 * 1024 : 65536;   // spreadsheets and logos are larger
        for await (const c of req) { size += c.length; if (size > cap) throw new HttpError(413, 'Request too large'); chunks.push(c); }
        if (chunks.length) { try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw bad('Invalid JSON'); } }
      }
      const out = await route.fn({ req, res, url, params, body });
      send(200, out);
      if (req.method !== 'GET' && !url.pathname.startsWith('/api/public/events')) changed();
    } catch (e) {
      if (e?.status && e.status < 500) send(e.status, { error: e.message, ...(e.info ? { info: e.info } : {}) });
      else { console.error('[api]', e.message); send(500, { error: 'Something went wrong.' }); }
    }
    return true;
  };
}
