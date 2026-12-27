// One sign-in for staff and customers, role → dashboard routing, password reset, optional TOTP, personal notifications.
import crypto from 'node:crypto';
import { tx } from './db.js';
import { hashPassword, verifyPassword, newToken, sha256, uuid, nowIso, makeLimiter, ROLES } from './security.js';
import { currentMember, startMemberSession, MEMBER_COOKIE, MIN_PW, MAX_PW } from './members.js';
import { qrSvg } from './qr.js';
import { isDemo, list, one, staffNote, notify } from './shared.js';

export const HOMES = {
  super_admin: '/admin/dashboard', owner: '/management/dashboard', vip: '/vip/dashboard', corporate_admin: '/corporate/dashboard',
  corporate_member: '/corporate-member/dashboard', member: '/member/dashboard', salesperson: '/sales/dashboard', waiter: '/waiter/dashboard',
  concierge: '/concierge/dashboard', experience_host: '/host/dashboard', marketing_manager: '/marketing/dashboard', finance_manager: '/finance/dashboard', kitchen: '/kitchen/dashboard',
};
export const CUSTOMER_LABELS = { vip: 'VIP Member', corporate_admin: 'Corporate Administrator', corporate_member: 'Corporate Member', member: 'Member' };
export const homeFor = (role) => HOMES[role] || '/admin/dashboard';

// Customer role is derived from records staff created. A customer can never choose or raise it.
export function customerRole(db, m) {
  if (one(db, 'SELECT 1 x FROM corporate_admins WHERE member_id=?', m.id)) return 'corporate_admin';
  if (m.verified && one(db, "SELECT 1 x FROM memberships WHERE guest_id=? AND status IN ('active','suspended')", m.guest_id)) return 'vip';
  if (m.verified && one(db, 'SELECT 1 x FROM coins WHERE guest_id=? AND corporate_id IS NOT NULL', m.guest_id)) return 'corporate_member';
  if (one(db, "SELECT 1 x FROM membership_cards WHERE guest_id=? AND org_id IS NOT NULL AND status='activated'", m.guest_id)) return 'corporate_member';
  return 'member';
}

// Creates a one-time set-password link token. Only its hash is stored.
export function issueReset(db, kind, subjectId, hours = 72) {
  const token = newToken();
  db.prepare('UPDATE password_resets SET used_at=? WHERE kind=? AND subject_id=? AND used_at IS NULL').run(nowIso(), kind, subjectId);
  db.prepare('INSERT INTO password_resets VALUES (?,?,?,?,NULL,?)').run(sha256(token), kind, subjectId, new Date(Date.now() + hours * 3600_000).toISOString(), nowIso());
  return `/reset?token=${token}`;
}

// RFC 6238 TOTP (SHA-1, 30 s, 6 digits), compatible with common authenticator apps.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const base32 = (buf) => { let bits = 0, v = 0, out = ''; for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } return bits ? out + B32[(v << (5 - bits)) & 31] : out; };
const unbase32 = (s) => { let bits = 0, v = 0; const out = []; for (const c of s) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
export function totp(secret, t = Date.now()) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(counter).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
export const totpOk = (secret, code) => [-30000, 0, 30000].some((d) => totp(secret, Date.now() + d) === String(code || '').trim());

export function authRoutes({ db, audit, HttpError, trim, secureCookies, currentUser, staffCookie }) {
  const bad = (m) => new HttpError(400, m);
  const limit = makeLimiter(20, 10 * 60_000), limitForgot = makeLimiter(5, 10 * 60_000);
  const ip = (req) => sha256(req.socket?.remoteAddress || 'x');
  const flags = `; HttpOnly; SameSite=Strict; Path=/${secureCookies ? '; Secure' : ''}`;
  const clear = [`${staffCookie}=${flags}; Max-Age=0`, `${MEMBER_COOKIE}=${flags}; Max-Age=0`];

  // The signed-in person, whichever table they live in.
  function who(req) {
    const u = currentUser(req);
    if (u) { const r = one(db, 'SELECT phone, totp_enabled FROM users WHERE id=?', u.id); return { kind: 'staff', id: u.id, email: u.email, name: u.name, phone: r.phone, role: u.role, roleLabel: ROLES[u.role]?.label, permissions: ROLES[u.role]?.perms || [], home: homeFor(u.role), must_change: u.must_change, mfa: Boolean(r.totp_enabled) }; }
    const m = currentMember(db, req);
    if (!m) return null;
    const g = one(db, 'SELECT full_name, phone, customer_code, preferences FROM guests WHERE id=?', m.guest_id);
    const role = customerRole(db, m);
    return { kind: 'member', id: m.id, guest_id: m.guest_id, email: m.email, name: g.full_name, phone: g.phone, code: g.customer_code, preferences: g.preferences, verified: Boolean(m.verified), role, roleLabel: CUSTOMER_LABELS[role], permissions: [], home: homeFor(role), mfa: Boolean(one(db, 'SELECT totp_enabled n FROM member_accounts WHERE id=?', m.id).n) };
  }
  const need = (req) => { const w = who(req); if (!w) throw new HttpError(401, 'Sign in required'); return w; };
  const tableFor = (w) => (w.kind === 'staff' ? 'users' : 'member_accounts');
  const recipients = (w) => [w.id, `role:${w.role}`];
  const checkPw = (pw, email) => {
    if (typeof pw !== 'string' || pw.length < MIN_PW || pw.length > MAX_PW) throw bad(`Password must be ${MIN_PW}–${MAX_PW} characters.`);
    if (pw.toLowerCase() === email) throw bad('Password cannot be your email address.');
  };

  return {
    'POST /api/auth/login': ({ req, res, body }) => {
      if (!limit(ip(req))) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
      const email = trim(body.email, 254).toLowerCase(), pw = typeof body.password === 'string' ? body.password.slice(0, MAX_PW) : '';
      let kind = 'staff', row = one(db, 'SELECT * FROM users WHERE email=?', email);
      // The same address may exist in both tables; the password decides which account is meant.
      const member = one(db, 'SELECT * FROM member_accounts WHERE email=?', email);
      if (member && (!row || !verifyPassword(pw, row.password_hash))) { kind = 'member'; row = member; }
      const table = kind === 'staff' ? 'users' : 'member_accounts';
      const fail = () => { audit({ email }, 'login', kind, row?.id, 'failed'); return new HttpError(401, 'Email or password is incorrect.'); };
      if (row?.locked_until && row.locked_until > nowIso()) throw new HttpError(423, 'Account temporarily locked. Try again in 15 minutes.');
      if (!row || !row.active || (row.is_demo && !isDemo())) { verifyPassword(pw, 'scrypt$AAAA$AAAA'); throw fail(); }
      if (!verifyPassword(pw, row.password_hash)) {
        const n = row.failed_logins + 1;
        db.prepare(`UPDATE ${table} SET failed_logins=?, locked_until=? WHERE id=?`).run(n >= 5 ? 0 : n, n >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null, row.id);
        throw fail();
      }
      if (row.totp_enabled) {
        if (!body.code) return { mfa_required: true };
        if (!totpOk(row.totp_secret, body.code)) throw new HttpError(401, 'That verification code is not valid.');
      }
      db.prepare(`UPDATE ${table} SET failed_logins=0, locked_until=NULL WHERE id=?`).run(row.id);
      let role;
      if (kind === 'staff') {
        const token = newToken(), ttl = body.remember === true ? 30 * 86400_000 : 12 * 3600_000;
        db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)').run(sha256(token), row.id, nowIso(), new Date(Date.now() + ttl).toISOString(), body.remember === true ? 1 : 0);
        res.setHeader('Set-Cookie', [clear[1], `${staffCookie}=${token}${flags}; Max-Age=${ttl / 1000}`]);
        role = row.role_id;
      } else {
        db.prepare('UPDATE member_accounts SET last_login_at=? WHERE id=?').run(nowIso(), row.id);
        startMemberSession(db, res, row.id, secureCookies);
        res.setHeader('Set-Cookie', [clear[0], res.getHeader('Set-Cookie')]);
        role = customerRole(db, row);
      }
      audit({ id: row.id, email }, 'login', kind, row.id, 'ok');
      return { kind, role, home: homeFor(role) };
    },
    'POST /api/auth/logout': ({ req, res }) => {
      const w = who(req);
      const jar = Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));
      if (jar[staffCookie]) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(jar[staffCookie]));
      if (jar[MEMBER_COOKIE]) db.prepare('DELETE FROM member_sessions WHERE token_hash=?').run(sha256(jar[MEMBER_COOKIE]));
      res.setHeader('Set-Cookie', clear);
      if (w) audit(w, 'logout', w.kind, w.id, 'ok');
      return { ok: true };
    },
    'GET /api/auth/me': ({ req }) => ({ user: who(req), demo: isDemo() }),

    'PATCH /api/auth/profile': ({ req, body }) => {
      const w = need(req), name = trim(body.name, 120), phone = trim(body.phone, 30) || null;
      if (name.length < 2) throw bad('Please enter your name.');
      if (w.kind === 'staff') db.prepare('UPDATE users SET name=?, phone=?, updated_at=? WHERE id=?').run(name, phone, nowIso(), w.id);
      else {
        db.prepare('UPDATE guests SET full_name=?, phone=?, preferences=?, updated_at=? WHERE id=?').run(name, phone, trim(body.preferences, 1000) || null, nowIso(), w.guest_id);
        if (typeof body.marketing_consent === 'boolean') db.prepare('INSERT INTO guest_consents VALUES (?,?,?,?,?,?)').run(uuid(), w.guest_id, 'marketing_email', body.marketing_consent ? 1 : 0, 'profile', nowIso());
      }
      audit(w, 'update_profile', w.kind, w.id, 'ok');
      return { ok: true };
    },
    'GET /api/auth/consent': ({ req }) => { const w = need(req); return { marketing_consent: w.kind === 'member' && Boolean(one(db, "SELECT granted FROM guest_consents WHERE guest_id=? AND kind='marketing_email' ORDER BY at DESC, rowid DESC LIMIT 1", w.guest_id)?.granted) }; },
    'POST /api/auth/password': ({ req, res, body }) => {
      const w = need(req), t = tableFor(w);
      if (!verifyPassword(String(body.current || ''), one(db, `SELECT password_hash h FROM ${t} WHERE id=?`, w.id).h)) throw bad('Current password is incorrect.');
      checkPw(body.next, w.email);
      tx(db, () => {
        db.prepare(`UPDATE ${t} SET password_hash=? ${t === 'users' ? ', must_change=0' : ''} WHERE id=?`).run(hashPassword(body.next), w.id);
        db.prepare(w.kind === 'staff' ? 'DELETE FROM sessions WHERE user_id=?' : 'DELETE FROM member_sessions WHERE member_id=?').run(w.id);
        audit(w, 'password_change', w.kind, w.id, 'ok');
      });
      res.setHeader('Set-Cookie', clear);
      return { ok: true, signedOut: true };
    },
    // No email provider is connected, so staff receive the request and issue the one-time link.
    'POST /api/auth/forgot': ({ req, body }) => {
      if (!limitForgot(ip(req))) throw new HttpError(429, 'Too many attempts. Please try later.');
      const email = trim(body.email, 254).toLowerCase();
      if (one(db, 'SELECT 1 x FROM users WHERE email=? UNION SELECT 1 x FROM member_accounts WHERE email=?', email, email)) { notify(db, 'role:super_admin', 'Password reset requested', `${email} — issue a link in User management.`); staffNote(db, 'password', 'Password reset requested', email); }
      return { ok: true, message: 'If that account exists, the team has been asked to send you a reset link.' };
    },
    'POST /api/auth/reset': ({ req, body }) => {
      if (!limit(ip(req))) throw new HttpError(429, 'Too many attempts.');
      return tx(db, () => {
        const r = one(db, 'SELECT * FROM password_resets WHERE token_hash=?', sha256(String(body.token || '')));
        if (!r || r.used_at || r.expires_at < nowIso()) throw bad('This link is invalid or has expired. Ask for a new one.');
        const t = r.kind === 'staff' ? 'users' : 'member_accounts';
        const acct = one(db, `SELECT email FROM ${t} WHERE id=?`, r.subject_id);
        checkPw(body.password, acct.email);
        db.prepare(`UPDATE ${t} SET password_hash=?, failed_logins=0, locked_until=NULL ${t === 'users' ? ', must_change=0' : ', verified=1'} WHERE id=?`).run(hashPassword(body.password), r.subject_id);
        db.prepare(r.kind === 'staff' ? 'DELETE FROM sessions WHERE user_id=?' : 'DELETE FROM member_sessions WHERE member_id=?').run(r.subject_id);
        db.prepare('UPDATE password_resets SET used_at=? WHERE token_hash=?').run(nowIso(), r.token_hash);
        audit({ id: r.subject_id, email: acct.email }, 'password_reset', r.kind, r.subject_id, 'ok');
        return { ok: true, email: acct.email };
      });
    },
    'POST /api/auth/mfa/setup': ({ req }) => {
      const w = need(req);
      if (w.mfa) throw bad('Two-step sign-in is already on.');
      const secret = base32(crypto.randomBytes(20));
      db.prepare(`UPDATE ${tableFor(w)} SET totp_secret=? WHERE id=?`).run(secret, w.id);
      return { secret, svg: qrSvg(`otpauth://totp/TS252:${encodeURIComponent(w.email)}?secret=${secret}&issuer=TS252`) };
    },
    'POST /api/auth/mfa/enable': ({ req, body }) => {
      const w = need(req), s = one(db, `SELECT totp_secret s FROM ${tableFor(w)} WHERE id=?`, w.id).s;
      if (!s || !totpOk(s, body.code)) throw bad('That code does not match.');
      db.prepare(`UPDATE ${tableFor(w)} SET totp_enabled=1 WHERE id=?`).run(w.id); audit(w, 'mfa_enable', w.kind, w.id, 'ok');
      return { ok: true };
    },
    'POST /api/auth/mfa/disable': ({ req, body }) => {
      const w = need(req);
      if (!verifyPassword(String(body.password || ''), one(db, `SELECT password_hash h FROM ${tableFor(w)} WHERE id=?`, w.id).h)) throw bad('Password is incorrect.');
      db.prepare(`UPDATE ${tableFor(w)} SET totp_enabled=0, totp_secret=NULL WHERE id=?`).run(w.id); audit(w, 'mfa_disable', w.kind, w.id, 'ok');
      return { ok: true };
    },
    'GET /api/auth/notifications': ({ req }) => {
      const w = need(req), rows = list(db, 'SELECT id, title, body, at, read_at FROM inbox WHERE recipient IN (?,?) ORDER BY at DESC LIMIT 50', ...recipients(w));
      return { rows, unread: rows.filter((r) => !r.read_at).length };
    },
    'POST /api/auth/notifications/read': ({ req }) => { const w = need(req); db.prepare('UPDATE inbox SET read_at=? WHERE recipient IN (?,?) AND read_at IS NULL').run(nowIso(), ...recipients(w)); return { ok: true }; },
    'GET /api/auth/activity': ({ req }) => { const w = need(req); return { rows: list(db, 'SELECT at, action, entity, outcome FROM audit_logs WHERE user_id=? ORDER BY at DESC LIMIT 100', w.id) }; },
    _who: who,
  };
}
