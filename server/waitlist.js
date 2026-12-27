import { tx } from './db.js';
import { uuid, nowIso, newToken, sha256, makeLimiter } from './security.js';
import { ConflictError, nyToday } from './reservations.js';
import { PROVIDERS, renderText } from './comms.js';

export const DEFAULT_ACCESS = { daily_limit: null, weekly_limit: null, validity_hours: 48, max_party: 4 };
export const WL_STATUSES = ['pending', 'approved', 'declined', 'deferred', 'invited', 'accepted', 'reserved', 'cancelled'];
const OPEN = ['pending', 'approved', 'deferred', 'invited', 'accepted'];
const DECISIONS = { approve: { to: 'approved', from: ['pending', 'deferred'] }, decline: { to: 'declined', from: ['pending', 'deferred', 'approved'] }, defer: { to: 'deferred', from: ['pending', 'approved'] } };
const nyDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

// Lapse invitations that ran out of time and put their guest back on the eligible list. Safe to call often.
export function expireDue(db) {
  const now = nowIso();
  const due = db.prepare("SELECT id, waitlist_id FROM invitations WHERE status IN ('issued','accepted') AND expires_at<=?").all(now);
  for (const i of due) {
    db.prepare("UPDATE invitations SET status='expired' WHERE id=?").run(i.id);
    if (i.waitlist_id) {
      const w = db.prepare('SELECT status FROM waitlist_entries WHERE id=?').get(i.waitlist_id);
      if (w && ['invited', 'accepted'].includes(w.status)) {
        db.prepare("UPDATE waitlist_entries SET status='approved', updated_at=? WHERE id=?").run(now, i.waitlist_id);
        db.prepare('INSERT INTO waitlist_decisions VALUES (?,?,?,?,?,?,?)').run(uuid(), i.waitlist_id, now, null, w.status, 'approved', 'Invitation expired — eligible to be re-invited');
      }
    }
  }
  return due.length;
}

// Transactional message via an APPROVED template. The invitation link is never written to the log.
export function queueTransactional(db, key, guest, ctx, redact = []) {
  const t = db.prepare('SELECT * FROM message_templates WHERE key=?').get(key);
  if (!t || !t.approved) return { recorded: false, reason: 'The template is not approved yet — share the link yourself.' };
  if (db.prepare("SELECT 1 FROM suppressions WHERE address=? AND channel='email'").get(guest.email)) return { recorded: false, reason: 'This address is suppressed.' };
  const p = PROVIDERS.email;
  const full = { ...ctx }, safe = { ...ctx };
  for (const k of redact) safe[k] = '[link withheld from log]';
  const res = p.send({ to: guest.email, subject: renderText(t.subject, full), body: renderText(t.body, full) });
  const now = nowIso();
  db.prepare('INSERT INTO communication_logs (id,campaign_id,guest_id,template_key,channel,to_address,subject,body,status,reason,provider,provider_ref,kind,at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(uuid(), null, guest.id, key, 'email', guest.email, renderText(t.subject, safe), renderText(t.body, safe), res.status, null, p.name, res.provider_ref, 'transactional', now, now);
  return { recorded: true, live: p.live };
}

export function waitlistRoutes({ db, requireUser, audit, HttpError, trim, getPublished }) {
  const bad = (m) => new HttpError(400, m);
  const nf = (w) => new HttpError(404, `${w} not found`);
  const limitReq = makeLimiter(8, 10 * 60_000), limitTok = makeLimiter(30, 60_000);
  const access = () => { const r = db.prepare("SELECT value_json FROM settings WHERE key='access_control'").get(); return { ...DEFAULT_ACCESS, ...(r ? JSON.parse(r.value_json) : {}) }; };
  const base = (req) => process.env.PUBLIC_BASE_URL || `http://${req.headers.host}`;
  const emailOk = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e) && e.length <= 254;
  const dec = (id, user, from, to, note) => db.prepare('INSERT INTO waitlist_decisions VALUES (?,?,?,?,?,?,?)').run(uuid(), id, nowIso(), user?.id ?? null, from, to, note ?? null);
  const setEntry = (id, status) => db.prepare('UPDATE waitlist_entries SET status=?, updated_at=? WHERE id=?').run(status, nowIso(), id);
  const regStatus = (guestId, status, onlyIf) => db.prepare(`UPDATE registrations SET status=?, updated_at=? WHERE guest_id=? AND status IN (${onlyIf.map(() => '?').join(',')})`).run(status, nowIso(), guestId, ...onlyIf);
  const usage = () => {
    const rows = db.prepare("SELECT issued_at FROM invitations WHERE issued_at >= ?").all(new Date(Date.now() - 8 * 86400_000).toISOString());
    const today = nyToday(), week = new Date(Date.now() - 7 * 86400_000).toISOString();
    return { today: rows.filter((r) => nyDay(r.issued_at) === today).length, week: rows.filter((r) => r.issued_at >= week).length };
  };
  function guestFor(name, email, now) {
    const g = db.prepare('SELECT id, email, full_name FROM guests WHERE email=?').get(email);
    if (g) return g;
    const id = uuid();
    db.prepare("INSERT INTO guests (id,email,full_name,category,created_at,updated_at) VALUES (?,?,?,'public',?,?)").run(id, email, name, now, now);
    return { id, email, full_name: name };
  }
  const ensureRegistration = (guestId, a, now) => {
    if (db.prepare('SELECT 1 FROM registrations WHERE guest_id=?').get(guestId)) return;
    db.prepare('INSERT INTO registrations (id,reference,guest_id,status,source,medium,campaign,qr_ref,session_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(uuid(), `TS252-R-${newToken().replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase()}`, guestId, 'new', trim(a.source, 60).toLowerCase() || 'direct', trim(a.medium, 60), trim(a.campaign, 80), trim(a.qr, 40), null, now, now);
  };
  const newRef = () => `TS252-W-${newToken().replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase()}`;

  // Issues an invitation for an entry that is eligible. Caller holds a write transaction.
  function issue(entry, user, { party, hours } = {}) {
    const a = access(), use = usage();
    if (a.daily_limit != null && use.today >= a.daily_limit) throw new ConflictError(`The daily invitation limit (${a.daily_limit}) has been reached.`, { limit: 'daily' });
    if (a.weekly_limit != null && use.week >= a.weekly_limit) throw new ConflictError(`The weekly invitation limit (${a.weekly_limit}) has been reached.`, { limit: 'weekly' });
    const size = party ?? Math.min(entry.party_size, a.max_party);
    if (!Number.isInteger(size) || size < 1 || size > a.max_party) throw bad(`Party size must be 1–${a.max_party}.`);
    const h = hours ?? a.validity_hours;
    if (!Number.isFinite(h) || h < 1 || h > 24 * 30) throw bad('Validity must be 1 hour to 30 days.');
    const token = newToken(), now = nowIso(), id = uuid();
    db.prepare("INSERT INTO invitations (id,guest_id,waitlist_id,status,token_hash,party_size_allowed,expires_at,issued_by,issued_at) VALUES (?,?,?,'issued',?,?,?,?,?)").run(id, entry.guest_id, entry.id, sha256(token), size, new Date(Date.now() + h * 3600_000).toISOString(), user?.id ?? null, now);
    const from = entry.status; setEntry(entry.id, 'invited'); dec(entry.id, user, from, 'invited', `Invitation issued (${size} guests, ${h}h)`);
    regStatus(entry.guest_id, 'invited', ['new', 'verified', 'interested', 'waitlisted', 'pending_approval']);
    return { id, token, size, expires_at: new Date(Date.now() + h * 3600_000).toISOString() };
  }
  const deliver = (guestId, link) => {
    const g = db.prepare('SELECT id,email,full_name FROM guests WHERE id=?').get(guestId);
    return queueTransactional(db, 'invitation_approved', g, { guest_name: g.full_name, invitation_link: link }, ['invitation_link']);
  };
  const entryRow = (id) => { const e = db.prepare('SELECT w.*, g.full_name, g.email FROM waitlist_entries w JOIN guests g ON g.id=w.guest_id WHERE w.id=?').get(id); if (!e) throw nf('Waitlist entry'); return e; };

  return {
    // ---------------- public ----------------
    'POST /api/public/invitation-requests': ({ req, body }) => {
      if (!limitReq(String(req.socket?.remoteAddress))) throw new HttpError(429, 'Too many attempts. Please try again later.');
      const s = getPublished();
      if (!(s.flags.invitation_request && !['teaser', 'closed'].includes(s.mode) && !s.flags.maintenance)) throw new HttpError(403, 'Invitation requests are not open right now.');
      const a = access();
      const email = trim(body.email, 254).toLowerCase(), name = trim(body.name, 120), size = Number(body.party_size || 2);
      if (name.length < 2) throw bad('Please enter your name.');
      if (!emailOk(email)) throw bad('Please enter a valid email address.');
      if (!Number.isInteger(size) || size < 1 || size > a.max_party) throw bad(`Party size must be 1–${a.max_party}.`);
      const at = body.attribution || {};
      const out = tx(db, () => {
        const now = nowIso(), g = guestFor(name, email, now);
        ensureRegistration(g.id, at, now);
        const open = db.prepare(`SELECT reference FROM waitlist_entries WHERE guest_id=? AND status IN (${OPEN.map((x) => `'${x}'`).join(',')})`).get(g.id);
        if (open) return { reference: open.reference, fresh: false, g };
        const id = uuid(), reference = newRef();
        db.prepare('INSERT INTO waitlist_entries (id,reference,guest_id,status,party_size,message,source,qr_ref,origin,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id, reference, g.id, 'pending', size, trim(body.message, 500) || null, trim(at.source, 60).toLowerCase() || 'direct', trim(at.qr, 40) || null, 'public', now, now);
        dec(id, null, null, 'pending', 'Requested via website');
        regStatus(g.id, 'waitlisted', ['new', 'verified', 'interested']);
        if (body.marketingConsent === true) db.prepare('INSERT INTO guest_consents VALUES (?,?,?,?,?,?)').run(uuid(), g.id, 'marketing_email', 1, 'invitation_request', now);
        db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), 'invitation_request', 'New invitation request', `${name} asked for ${size}.`, now);
        return { reference, fresh: true, g };
      });
      if (out.fresh) queueTransactional(db, 'invitation_request_received', out.g, { guest_name: out.g.full_name });
      return { ok: true, reference: out.reference };   // same answer for a repeat request: the form cannot probe who is listed
    },
    'GET /api/public/invitations/:token': ({ params }) => {
      expireDue(db);
      const i = db.prepare('SELECT i.status, i.expires_at, i.party_size_allowed, g.full_name FROM invitations i JOIN guests g ON g.id=i.guest_id WHERE i.token_hash=?').get(sha256(params.token));
      if (!i) return { valid: false, reason: 'This invitation link is not valid.' };
      if (i.status === 'expired') return { valid: false, reason: 'This invitation has expired.' };
      if (i.status === 'revoked') return { valid: false, reason: 'This invitation is no longer valid.' };
      if (i.status === 'used') return { valid: false, reason: 'This invitation has already been used for a booking.' };
      return { valid: true, accepted: i.status === 'accepted', guest_name: i.full_name, party_size: i.party_size_allowed, expires_at: i.expires_at };
    },
    'POST /api/public/invitations/accept': ({ req, body }) => {
      if (!limitTok(String(req.socket?.remoteAddress))) throw new HttpError(429, 'Too many attempts. Please wait a minute.');
      return tx(db, () => {
        expireDue(db);
        const i = db.prepare('SELECT * FROM invitations WHERE token_hash=?').get(sha256(String(body.token || '')));
        if (!i) throw bad('This invitation link is not valid.');
        if (i.status === 'expired') throw bad('This invitation has expired. Please contact TS252.');
        if (i.status === 'revoked') throw bad('This invitation is no longer valid.');
        if (i.status === 'used') throw bad('This invitation has already been used for a booking.');
        if (i.status === 'issued') {
          const now = nowIso();
          db.prepare("UPDATE invitations SET status='accepted', accepted_at=? WHERE id=?").run(now, i.id);
          if (i.waitlist_id) { setEntry(i.waitlist_id, 'accepted'); dec(i.waitlist_id, null, 'invited', 'accepted', 'Guest accepted the invitation'); }
          regStatus(i.guest_id, 'accepted', ['new', 'verified', 'interested', 'waitlisted', 'pending_approval', 'invited']);
          db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), 'invitation_accepted', 'Invitation accepted', 'A guest accepted their invitation and is ready to be booked.', now);
        }
        return { ok: true, party_size: i.party_size_allowed, expires_at: i.expires_at };
      });
    },

    // ---------------- admin: waitlist ----------------
    'GET /api/admin/waitlist': ({ req, url }) => {
      requireUser(req, 'waitlist.view'); expireDue(db);
      const w = ['1=1'], a = [];
      const st = url.searchParams.get('status'); if (WL_STATUSES.includes(st)) { w.push('w.status=?'); a.push(st); }
      const q = trim(url.searchParams.get('q') || '', 80).replace(/[%_]/g, ''); if (q) { w.push('(g.full_name LIKE ? OR g.email LIKE ? OR w.reference LIKE ?)'); a.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      const rows = db.prepare(`SELECT w.id,w.reference,w.status,w.party_size,w.source,w.origin,w.message,w.created_at,w.defer_until,g.full_name,g.email FROM waitlist_entries w JOIN guests g ON g.id=w.guest_id WHERE ${w.join(' AND ')} ORDER BY w.created_at LIMIT 500`).all(...a);
      let pos = 0; const queue = Object.fromEntries(db.prepare("SELECT id FROM waitlist_entries WHERE status='pending' ORDER BY created_at").all().map((r) => [r.id, ++pos]));
      const by = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM waitlist_entries GROUP BY status').all().map((r) => [r.status, r.n]));
      return { rows: rows.map((r) => ({ ...r, position: queue[r.id] || null })), counts: by, usage: usage(), access: access() };
    },
    'GET /api/admin/waitlist/:id': ({ req, params }) => {
      requireUser(req, 'waitlist.view'); expireDue(db);
      const e = entryRow(params.id);
      return { entry: e, decisions: db.prepare('SELECT d.at,d.from_status,d.to_status,d.note,u.name by_name FROM waitlist_decisions d LEFT JOIN users u ON u.id=d.user_id WHERE d.entry_id=? ORDER BY d.at, d.rowid').all(e.id),
        invitations: db.prepare('SELECT id,status,party_size_allowed,expires_at,issued_at,accepted_at,used_at,revoked_reason FROM invitations WHERE waitlist_id=? ORDER BY issued_at DESC').all(e.id) };
    },
    'POST /api/admin/waitlist/:id/decide': ({ req, params, body }) => {
      const u = requireUser(req, 'waitlist.decide');
      const rule = DECISIONS[body.decision]; if (!rule) throw bad('Decision must be approve, decline or defer.');
      tx(db, () => {
        const e = entryRow(params.id);
        if (!rule.from.includes(e.status)) throw bad(`A ${e.status} request cannot be ${body.decision}d.`);
        let note = trim(body.note, 300) || null;
        if (body.decision === 'defer' && body.defer_until) { const d = new Date(body.defer_until); if (Number.isNaN(d.getTime())) throw bad('Choose a valid date.'); db.prepare('UPDATE waitlist_entries SET defer_until=? WHERE id=?').run(d.toISOString(), e.id); note = `${note || ''} (until ${d.toISOString().slice(0, 10)})`.trim(); }
        setEntry(e.id, rule.to); dec(e.id, u, e.status, rule.to, note);
        if (rule.to === 'declined') regStatus(e.guest_id, 'interested', ['waitlisted']);
        audit(u, `waitlist_${body.decision}`, 'waitlist', e.id, 'ok', { status: e.status }, { status: rule.to });
      });
      return { ok: true };
    },
    'POST /api/admin/waitlist/process': ({ req, body }) => {
      const u = requireUser(req, 'waitlist.decide');
      const n = Number(body.count); if (!Number.isInteger(n) || n < 1 || n > 200) throw bad('Choose 1–200 requests.');
      return tx(db, () => {
        const rows = db.prepare("SELECT id, status, guest_id FROM waitlist_entries WHERE status='pending' ORDER BY created_at, rowid LIMIT ?").all(n);
        for (const e of rows) { setEntry(e.id, 'approved'); dec(e.id, u, 'pending', 'approved', 'Processed oldest-first'); }
        audit(u, 'waitlist_process', 'waitlist', null, 'ok', null, { approved: rows.length });
        return { ok: true, approved: rows.length };
      });
    },
    'POST /api/admin/waitlist/:id/invite': ({ req, params, body }) => {
      const u = requireUser(req, 'invitations.issue');
      const out = tx(db, () => {
        expireDue(db);
        const e = entryRow(params.id);
        if (e.status !== 'approved') throw bad(e.status === 'invited' || e.status === 'accepted' ? 'This guest already holds a valid invitation. Revoke it to issue another.' : 'Approve the request before inviting.');
        const inv = issue(e, u, { party: body.party_size != null ? Number(body.party_size) : undefined, hours: body.validity_hours != null ? Number(body.validity_hours) : undefined });
        audit(u, 'issue_invitation', 'invitation', inv.id, 'ok', null, { size: inv.size, expires_at: inv.expires_at });
        return { inv, e };
      });
      const link = `${base(req)}/invite?token=${out.inv.token}`;
      const mail = deliver(out.e.guest_id, link);
      return { link, expires_at: out.inv.expires_at, party_size: out.inv.size, email: mail, notice: 'Shown once. The link is stored only as a hash and is withheld from the message log.' };
    },
    'POST /api/admin/invitations': ({ req, body }) => {
      const u = requireUser(req, 'invitations.issue');
      const email = trim(body.email, 254).toLowerCase(), name = trim(body.guest_name, 120);
      if (name.length < 2 || !emailOk(email)) throw bad('Enter the guest name and a valid email.');
      const out = tx(db, () => {
        const now = nowIso(), g = guestFor(name, email, now);
        ensureRegistration(g.id, { source: 'admin' }, now);
        if (db.prepare(`SELECT 1 FROM waitlist_entries WHERE guest_id=? AND status IN (${OPEN.map((x) => `'${x}'`).join(',')})`).get(g.id)) throw new ConflictError('This guest already has an open request or invitation. Manage it from the list.');
        const id = uuid(), size = Number(body.party_size || 2);
        db.prepare("INSERT INTO waitlist_entries (id,reference,guest_id,status,party_size,source,origin,created_at,updated_at) VALUES (?,?,?,'approved',?,'admin','admin',?,?)").run(id, newRef(), g.id, size, now, now);
        dec(id, u, null, 'approved', 'Invited directly by staff');
        const e = entryRow(id), inv = issue(e, u, { party: Number.isInteger(size) ? size : undefined });
        audit(u, 'issue_invitation', 'invitation', inv.id, 'ok', null, { direct: true });
        return { inv, g };
      });
      const link = `${base(req)}/invite?token=${out.inv.token}`;
      return { link, expires_at: out.inv.expires_at, party_size: out.inv.size, email: deliver(out.g.id, link), notice: 'Shown once. The link is stored only as a hash and is withheld from the message log.' };
    },
    'GET /api/admin/invitations': ({ req, url }) => {
      requireUser(req, 'waitlist.view'); expireDue(db);
      const w = ['1=1'], a = []; const st = url.searchParams.get('status'); if (st) { w.push('i.status=?'); a.push(st); }
      return { rows: db.prepare(`SELECT i.id,i.status,i.party_size_allowed,i.expires_at,i.issued_at,i.accepted_at,i.used_at,i.reservation_id,i.revoked_reason,g.full_name,g.email,w.reference FROM invitations i JOIN guests g ON g.id=i.guest_id LEFT JOIN waitlist_entries w ON w.id=i.waitlist_id WHERE ${w.join(' AND ')} ORDER BY i.issued_at DESC LIMIT 300`).all(...a) };
    },
    'POST /api/admin/invitations/:id/revoke': ({ req, params, body }) => {
      const u = requireUser(req, 'invitations.issue');
      tx(db, () => {
        const i = db.prepare('SELECT * FROM invitations WHERE id=?').get(params.id); if (!i) throw nf('Invitation');
        if (!['issued', 'accepted'].includes(i.status)) throw bad(`A ${i.status} invitation cannot be revoked.`);
        db.prepare("UPDATE invitations SET status='revoked', revoked_reason=? WHERE id=?").run(trim(body.reason, 200) || null, i.id);
        if (i.waitlist_id) { const w = db.prepare('SELECT status FROM waitlist_entries WHERE id=?').get(i.waitlist_id); setEntry(i.waitlist_id, 'approved'); dec(i.waitlist_id, u, w.status, 'approved', `Invitation revoked${body.reason ? `: ${trim(body.reason, 200)}` : ''}`); }
        audit(u, 'revoke_invitation', 'invitation', i.id, 'ok');
      });
      return { ok: true };
    },

    // ---------------- access control ----------------
    'GET /api/admin/access-control': ({ req }) => { requireUser(req, 'waitlist.view'); return { access: access(), usage: usage() }; },
    'PUT /api/admin/access-control': ({ req, body }) => {
      const u = requireUser(req, 'access.configure');
      const lim = (v, label) => { if (v === null || v === '' || v === undefined) return null; const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 100000) throw bad(`${label} must be a whole number of 1 or more, or blank for no limit.`); return n; };
      const a = { daily_limit: lim(body.daily_limit, 'Daily limit'), weekly_limit: lim(body.weekly_limit, 'Weekly limit'), validity_hours: Number(body.validity_hours), max_party: Number(body.max_party) };
      if (!Number.isInteger(a.validity_hours) || a.validity_hours < 1 || a.validity_hours > 720) throw bad('Validity must be 1–720 hours.');
      if (!Number.isInteger(a.max_party) || a.max_party < 1 || a.max_party > 50) throw bad('Max party must be 1–50.');
      if (a.daily_limit && a.weekly_limit && a.daily_limit > a.weekly_limit) throw bad('The daily limit cannot exceed the weekly limit.');
      const before = access();
      db.prepare("INSERT INTO settings VALUES ('access_control',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at").run(JSON.stringify(a), nowIso());
      audit(u, 'update_access_control', 'access_control', null, 'ok', before, a);
      return { access: a };
    },
  };
}
