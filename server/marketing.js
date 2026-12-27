import { uuid, nowIso, sha256, newToken, makeLimiter } from './security.js';
import { qrSvg } from './qr.js';
import { ConflictError, nyToday } from './reservations.js';

export const CHANNELS = ['instagram', 'print', 'partner', 'press', 'email', 'event', 'influencer', 'other'];
export const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'ended'];
export const LINK_STATUSES = ['active', 'paused', 'retired'];
export const DESTINATIONS = ['/home', '/', '/register', '/request-invitation'];   // closed list: a printed code can never become an open redirect
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ARRIVED = ['arrived', 'waiting', 'in_experience', 'seated', 'completed'];
const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const BOT = /bot|crawl|spider|preview|scanner|curl|wget|python|java\/|headless|facebookexternalhit|slackbin|whatsapp\/|telegram/i;

export function marketingRoutes({ db, requireUser, audit, HttpError, trim }) {
  const bad = (m) => new HttpError(400, m);
  const nf = (w) => new HttpError(404, `${w} not found`);
  const limitScan = makeLimiter(120, 60_000);
  const newCode = () => { for (;;) { const c = 'TSQ-' + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join(''); if (!db.prepare('SELECT 1 FROM tracking_links WHERE code=?').get(c)) return c; } };
  const setting = (k) => { const r = db.prepare('SELECT value_json FROM settings WHERE key=?').get(k); return r ? JSON.parse(r.value_json) : null; };
  const putSetting = (k, v) => db.prepare('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at').run(k, JSON.stringify(v), nowIso());
  const baseUrl = (req) => setting('public_base_url') || process.env.PUBLIC_BASE_URL || `http://${req.headers.host}`;
  const baseWarning = (b) => (/^https?:\/\/(localhost|127\.|\[::1\]|0\.0\.0\.0|192\.168\.|10\.)/.test(b) || !/^https:\/\//.test(b)) ? 'This address only works on this computer or network (or is not https). Set the real public website address before printing any QR code.' : null;
  const shortUrl = (req, code) => `${baseUrl(req)}/q/${code}`;
  const dayLimit = (d) => new Date(Date.now() - d * 86400_000).toISOString();

  // Attribution is first-touch: a guest belongs to the campaign they FIRST registered/requested through.
  function metrics(codes, slug) {
    const ph = codes.length ? codes.map(() => '?').join(',') : "''";
    const wherePair = `(qr_ref IN (${ph}) OR (? <> '' AND campaign = ?))`;
    const args = [...codes, slug || '', slug || ''];
    const scans = codes.length ? db.prepare(`SELECT outcome, COUNT(*) n, COUNT(DISTINCT visitor_hash) u FROM link_scans WHERE link_id IN (SELECT id FROM tracking_links WHERE code IN (${ph})) GROUP BY outcome`).all(...codes) : [];
    const sc = Object.fromEntries(scans.map((r) => [r.outcome, r]));
    const sessions = db.prepare(`SELECT COUNT(*) n FROM website_sessions WHERE ${wherePair}`).get(...args).n;
    const guestSql = `SELECT DISTINCT guest_id FROM registrations WHERE ${wherePair}`;
    const g = (sql, ...a) => db.prepare(sql).get(...args, ...a).n;
    return {
      scans: sc.ok?.n || 0, unique_visitors: sc.ok?.u || 0, bot_scans: sc.bot?.n || 0, inactive_scans: sc.inactive?.n || 0,
      sessions, registrations: g(`SELECT COUNT(*) n FROM registrations WHERE ${wherePair}`),
      requests: g(`SELECT COUNT(*) n FROM waitlist_entries WHERE guest_id IN (${guestSql})`),
      invitations: g(`SELECT COUNT(*) n FROM invitations WHERE guest_id IN (${guestSql})`),
      accepted: g(`SELECT COUNT(*) n FROM invitations WHERE accepted_at IS NOT NULL AND guest_id IN (${guestSql})`),
      reservations: g(`SELECT COUNT(*) n FROM reservations WHERE status <> 'cancelled' AND guest_id IN (${guestSql})`),
      arrived: db.prepare(`SELECT COUNT(*) n FROM reservations WHERE status IN (${ARRIVED.map(() => '?').join(',')}) AND guest_id IN (${guestSql})`).get(...ARRIVED, ...args).n,
    };
  }
  const campaignRow = (id) => { const c = db.prepare('SELECT * FROM marketing_campaigns WHERE id=?').get(id); if (!c) throw nf('Campaign'); return c; };
  const linkRow = (id) => { const l = db.prepare('SELECT l.*, c.name campaign_name, c.slug campaign_slug, c.status campaign_status FROM tracking_links l LEFT JOIN marketing_campaigns c ON c.id=l.campaign_id WHERE l.id=?').get(id); if (!l) throw nf('Link'); return l; };
  const dateOk = (v, label) => { if (v == null || v === '') return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`${label} must be a date.`); return v; };
  const cents = (v) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 1e9) throw bad('Budget must be a whole number of cents.'); return n; };
  const liveLink = (l) => l.status === 'active' && (!l.campaign_id || (l.campaign_status === 'active'));
  const inWindow = (c) => !c || ((!c.starts_on || c.starts_on <= nyToday()) && (!c.ends_on || c.ends_on >= nyToday()));
  const linkOut = (req, l) => ({ ...l, short_url: shortUrl(req, l.code) });

  function insertLink(u, b, campaign) {
    const label = trim(b.label, 100); if (label.length < 2) throw bad('Give the link a label (e.g. “Poster — Lower East Side”).');
    const dest = trim(b.destination || '/home', 40); if (!DESTINATIONS.includes(dest)) throw bad(`Destination must be one of: ${DESTINATIONS.join(', ')}.`);
    const kind = b.kind === 'link' ? 'link' : 'qr';
    const source = slugify(b.utm_source) || slugify(label), medium = slugify(b.utm_medium) || (kind === 'qr' ? 'qr' : 'link');
    if (!source) throw bad('A source is required.');
    const id = uuid(), now = nowIso(), code = newCode();
    db.prepare('INSERT INTO tracking_links (id,campaign_id,code,kind,label,location,destination,utm_source,utm_medium,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, campaign?.id ?? null, code, kind, label, trim(b.location, 120) || null, dest, source, medium, 'active', u.id, now, now);
    return id;
  }

  return {
    // ---------------- public redirect (mounted at /q/:code too) ----------------
    'GET /api/public/go/:code': ({ req, params }) => {
      const code = String(params.code || '').toUpperCase();
      const l = /^TSQ-[A-Z0-9]{6}$/.test(code) ? db.prepare('SELECT l.*, c.slug campaign_slug, c.status campaign_status, c.starts_on, c.ends_on FROM tracking_links l LEFT JOIN marketing_campaigns c ON c.id=l.campaign_id WHERE l.code=?').get(code) : null;
      if (!l) return { __redirect: '/home' };
      const ua = String(req.headers['user-agent'] || '');
      const device = /ipad|tablet/i.test(ua) ? 'tablet' : /mobi|android|iphone/i.test(ua) ? 'mobile' : 'desktop';
      const isBot = BOT.test(ua) || !ua;
      const live = liveLink({ ...l, campaign_status: l.campaign_status }) && inWindow(l);
      const outcome = isBot ? 'bot' : live ? 'ok' : 'inactive';
      if (limitScan(String(req.socket?.remoteAddress))) {
        let salt = setting('scan_salt'); if (!salt) { salt = newToken(); putSetting('scan_salt', salt); }
        const hash = sha256(`${salt}|${new Date().toISOString().slice(0, 10)}|${req.socket?.remoteAddress || ''}|${ua}`).slice(0, 16);   // daily-rotating; raw IP never stored
        db.prepare('INSERT INTO link_scans VALUES (?,?,?,?,?,?)').run(uuid(), l.id, nowIso(), outcome, device, hash);
      }
      if (!live) return { __redirect: '/home' };   // paused / retired / outside dates: land on the normal site, untracked
      const q = new URLSearchParams({ utm_source: l.utm_source, utm_medium: l.utm_medium, ...(l.campaign_slug ? { utm_campaign: l.campaign_slug } : {}), qr: l.code });
      return { __redirect: `${l.destination}?${q}` };
    },

    // ---------------- admin: overview + settings ----------------
    'GET /api/admin/marketing/overview': ({ req }) => {
      requireUser(req, 'marketing.view');
      const base = baseUrl(req);
      const campaigns = db.prepare('SELECT * FROM marketing_campaigns ORDER BY created_at DESC LIMIT 200').all().map((c) => {
        const codes = db.prepare('SELECT code FROM tracking_links WHERE campaign_id=?').all(c.id).map((r) => r.code);
        const m = metrics(codes, c.slug);
        return { ...c, links: codes.length, ...m, cost_per_registration: c.budget_cents != null && m.registrations > 0 ? Math.floor(c.budget_cents / m.registrations) : null };
      });
      const loose = db.prepare("SELECT code FROM tracking_links WHERE campaign_id IS NULL").all().map((r) => r.code);
      return { base_url: base, base_url_set: Boolean(setting('public_base_url')), base_warning: baseWarning(base), campaigns, unassigned_links: loose.length,
        scans_30d: db.prepare("SELECT COUNT(*) n FROM link_scans WHERE outcome='ok' AND at>=?").get(dayLimit(30)).n };
    },
    'PUT /api/admin/marketing/settings': ({ req, body }) => {
      const u = requireUser(req, 'marketing.edit');
      let b = trim(body.public_base_url, 200).replace(/\/+$/, '');
      if (b) { let p; try { p = new URL(b); } catch { throw bad('Enter a full address such as https://example.com'); } if (!['http:', 'https:'].includes(p.protocol) || p.pathname !== '/' && p.pathname !== '' || p.search || p.hash) throw bad('Use just the site address, with no path (e.g. https://example.com).'); b = p.origin; }
      const before = setting('public_base_url');
      if (b) putSetting('public_base_url', b); else db.prepare("DELETE FROM settings WHERE key='public_base_url'").run();
      audit(u, 'update_public_base_url', 'settings', null, 'ok', { value: before }, { value: b || null });
      return { ok: true, base_url: b || baseUrl(req), base_warning: baseWarning(b || baseUrl(req)) };
    },

    // ---------------- admin: campaigns ----------------
    'POST /api/admin/marketing/campaigns': ({ req, body }) => {
      const u = requireUser(req, 'marketing.edit');
      const name = trim(body.name, 100); if (name.length < 2) throw bad('Give the campaign a name.');
      const slug = slugify(body.slug || name); if (!slug) throw bad('The campaign needs a name made of letters or numbers.');
      if (db.prepare('SELECT 1 FROM marketing_campaigns WHERE slug=?').get(slug)) throw new ConflictError(`A campaign with the key “${slug}” already exists.`);
      const channel = CHANNELS.includes(body.channel) ? body.channel : 'other';
      const s = dateOk(body.starts_on, 'Start date'), e = dateOk(body.ends_on, 'End date'); if (s && e && e < s) throw bad('The end date is before the start date.');
      const id = uuid(), now = nowIso();
      db.prepare('INSERT INTO marketing_campaigns (id,name,slug,objective,channel,status,starts_on,ends_on,budget_cents,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, name, slug, trim(body.objective, 300) || null, channel, 'draft', s, e, cents(body.budget_cents), trim(body.notes, 1000) || null, u.id, now, now);
      audit(u, 'create_campaign', 'marketing_campaign', id, 'ok', null, { name, slug });
      return { id, slug };
    },
    'GET /api/admin/marketing/campaigns/:id': ({ req, params }) => {
      requireUser(req, 'marketing.view');
      const c = campaignRow(params.id);
      const links = db.prepare('SELECT * FROM tracking_links WHERE campaign_id=? ORDER BY created_at').all(c.id);
      const perLink = links.map((l) => ({ ...linkOut(req, l), ...metrics([l.code], '') }));
      const codes = links.map((l) => l.code);
      const m = metrics(codes, c.slug);
      const ph = codes.length ? codes.map(() => '?').join(',') : "''";
      const daily = codes.length ? db.prepare(`SELECT substr(at,1,10) day, COUNT(*) n FROM link_scans WHERE outcome='ok' AND at>=? AND link_id IN (SELECT id FROM tracking_links WHERE code IN (${ph})) GROUP BY day ORDER BY day`).all(dayLimit(30), ...codes) : [];
      const devices = codes.length ? db.prepare(`SELECT device, COUNT(*) n FROM link_scans WHERE outcome='ok' AND link_id IN (SELECT id FROM tracking_links WHERE code IN (${ph})) GROUP BY device`).all(...codes) : [];
      return { campaign: c, metrics: { ...m, cost_per_registration: c.budget_cents != null && m.registrations > 0 ? Math.floor(c.budget_cents / m.registrations) : null }, links: perLink, daily, devices,
        attribution_note: 'First-touch: a guest counts for the campaign or code they first registered or requested through. Scans exclude bots and inactive links.' };
    },
    'PATCH /api/admin/marketing/campaigns/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'marketing.edit');
      const c = campaignRow(params.id), n = { ...c };
      if (body.name !== undefined) { n.name = trim(body.name, 100); if (n.name.length < 2) throw bad('Give the campaign a name.'); }
      if (body.objective !== undefined) n.objective = trim(body.objective, 300) || null;
      if (body.channel !== undefined) n.channel = CHANNELS.includes(body.channel) ? body.channel : c.channel;
      if (body.notes !== undefined) n.notes = trim(body.notes, 1000) || null;
      if (body.starts_on !== undefined) n.starts_on = dateOk(body.starts_on, 'Start date');
      if (body.ends_on !== undefined) n.ends_on = dateOk(body.ends_on, 'End date');
      if (n.starts_on && n.ends_on && n.ends_on < n.starts_on) throw bad('The end date is before the start date.');
      if (body.budget_cents !== undefined) n.budget_cents = cents(body.budget_cents);
      if (body.status !== undefined) {
        if (!CAMPAIGN_STATUSES.includes(body.status)) throw bad('Unknown status.');
        if (c.status === 'ended' && body.status !== 'ended') throw bad('An ended campaign cannot be restarted. Create a new one.');
        n.status = body.status;
      }
      db.prepare('UPDATE marketing_campaigns SET name=?,objective=?,channel=?,notes=?,starts_on=?,ends_on=?,budget_cents=?,status=?,updated_at=? WHERE id=?').run(n.name, n.objective, n.channel, n.notes, n.starts_on, n.ends_on, n.budget_cents, n.status, nowIso(), c.id);
      audit(u, body.status && body.status !== c.status ? `campaign_${body.status}` : 'update_campaign', 'marketing_campaign', c.id, 'ok', { status: c.status }, { status: n.status });
      return { ok: true };
    },

    // ---------------- admin: links / QR ----------------
    'GET /api/admin/marketing/links': ({ req }) => {
      requireUser(req, 'marketing.view');
      const rows = db.prepare('SELECT l.*, c.name campaign_name FROM tracking_links l LEFT JOIN marketing_campaigns c ON c.id=l.campaign_id ORDER BY l.created_at DESC LIMIT 500').all();
      return { rows: rows.map((l) => ({ ...linkOut(req, l), scans: db.prepare("SELECT COUNT(*) n FROM link_scans WHERE link_id=? AND outcome='ok'").get(l.id).n })) };
    },
    'POST /api/admin/marketing/links': ({ req, body }) => {
      const u = requireUser(req, 'marketing.edit');
      const campaign = body.campaign_id ? campaignRow(body.campaign_id) : null;
      if (campaign?.status === 'ended') throw bad('That campaign has ended.');
      const id = insertLink(u, body, campaign);
      audit(u, 'create_link', 'tracking_link', id, 'ok', null, { campaign: campaign?.slug ?? null });
      return { id, link: linkOut(req, linkRow(id)) };
    },
    'GET /api/admin/marketing/links/:id/qr.svg': ({ req, params }) => {
      requireUser(req, 'marketing.view');
      const l = linkRow(params.id);
      return { __raw: qrSvg(shortUrl(req, l.code)), type: 'image/svg+xml' };
    },
    'PATCH /api/admin/marketing/links/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'marketing.edit');
      const l = linkRow(params.id);
      if (l.status === 'retired') throw bad('A retired link cannot be changed.');
      const n = { label: l.label, location: l.location, destination: l.destination, utm_source: l.utm_source, utm_medium: l.utm_medium, status: l.status };
      if (body.label !== undefined) { n.label = trim(body.label, 100); if (n.label.length < 2) throw bad('Give the link a label.'); }
      if (body.location !== undefined) n.location = trim(body.location, 120) || null;
      if (body.destination !== undefined) { if (!DESTINATIONS.includes(body.destination)) throw bad(`Destination must be one of: ${DESTINATIONS.join(', ')}.`); n.destination = body.destination; }
      if (body.utm_source !== undefined) { n.utm_source = slugify(body.utm_source); if (!n.utm_source) throw bad('A source is required.'); }
      if (body.utm_medium !== undefined) { n.utm_medium = slugify(body.utm_medium); if (!n.utm_medium) throw bad('A medium is required.'); }
      if (body.status !== undefined) { if (!LINK_STATUSES.includes(body.status)) throw bad('Unknown status.'); n.status = body.status; }
      db.prepare('UPDATE tracking_links SET label=?,location=?,destination=?,utm_source=?,utm_medium=?,status=?,updated_at=? WHERE id=?').run(n.label, n.location, n.destination, n.utm_source, n.utm_medium, n.status, nowIso(), l.id);
      audit(u, `link_${n.status === l.status ? 'update' : n.status}`, 'tracking_link', l.id, 'ok', { status: l.status, destination: l.destination }, { status: n.status, destination: n.destination });
      return { ok: true };   // the code and the printed QR image never change; only where it leads and whether it is live
    },
  };
}
