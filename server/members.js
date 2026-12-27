import { tx } from './db.js';
import { hashPassword, verifyPassword, newToken, sha256, uuid, nowIso, makeLimiter } from './security.js';
import { ensureCustomerCode, hhmm } from './core.js';

const readCookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, v.join('=')]));
export function currentMember(db, req) {
  const tok = readCookies(req)[MEMBER_COOKIE];
  if (!tok) return null;
  const row = db.prepare('SELECT m.id,m.guest_id,m.email,m.verified,m.active,s.expires_at,s.token_hash FROM member_sessions s JOIN member_accounts m ON m.id=s.member_id WHERE s.token_hash=?').get(sha256(tok));
  if (!row || !row.active) return null;
  if (row.expires_at < nowIso()) { db.prepare('DELETE FROM member_sessions WHERE token_hash=?').run(row.token_hash); return null; }
  return row;
}
export function startMemberSession(db, res, memberId, secureCookies) {
  const token = newToken();
  db.prepare('INSERT INTO member_sessions VALUES (?,?,?,?)').run(sha256(token), memberId, nowIso(), new Date(Date.now() + TTL_MS).toISOString());
  res.setHeader('Set-Cookie', `${MEMBER_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(TTL_MS / 1000)}${secureCookies ? '; Secure' : ''}`);
}
export { MIN_PW, MAX_PW };

export const MEMBER_COOKIE = 'ts252_member';
const MIN_PW = 10, MAX_PW = 128, TTL_MS = 14 * 24 * 3600_000;
const emailOk = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e) && e.length <= 254;

// Guest/member accounts. Data about a person is shown only after staff verify them: anyone can type any email at sign-up,
// and without a verified email link that must never be enough to read someone else's bookings or coin balance.
export function memberRoutes({ db, requireUser, audit, HttpError, trim, secureCookies = false }) {
  const bad = (m) => new HttpError(400, m);
  const limitLogin = makeLimiter(10, 10 * 60_000);
  const limitSignup = makeLimiter(5, 10 * 60_000);
  const ip = (req) => sha256(req.socket?.remoteAddress || 'x');
  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, v.join('=')]));
  const setCookie = (res, token, maxAge) => res.setHeader('Set-Cookie', `${MEMBER_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`);

  const requireMember = (req) => { const m = currentMember(db, req); if (!m) throw new HttpError(401, 'Please log in.'); return m; };

  function checkPassword(pw, email) {
    if (typeof pw !== 'string' || pw.length < MIN_PW) throw bad(`Password must be at least ${MIN_PW} characters.`);
    if (pw.length > MAX_PW) throw bad(`Password must be at most ${MAX_PW} characters.`);
    if (pw.toLowerCase() === email) throw bad('Password cannot be your email address.');
  }
  const startSession = (res, memberId) => startMemberSession(db, res, memberId, secureCookies);
  const memberView = (m) => {
    const g = db.prepare('SELECT full_name, email, city, category, customer_code FROM guests WHERE id=?').get(m.guest_id);
    const base = { name: g.full_name, email: g.email, verified: Boolean(m.verified), customer_code: g.customer_code };
    if (!m.verified) return base;
    const reservations = db.prepare('SELECT reference, service_date, start_min, party_size, status FROM reservations WHERE guest_id=? ORDER BY service_date DESC, start_min DESC LIMIT 50').all(m.guest_id);
    const membership = db.prepare('SELECT membership_no, status, guest_allowance FROM memberships WHERE guest_id=? ORDER BY created_at DESC LIMIT 1').get(m.guest_id) || null;
    const coins = db.prepare("SELECT substr(serial, -4) AS last4, status, balance_cents, expires_at FROM coins WHERE guest_id=? AND status IN ('issued','delivered','activated','partially_redeemed') ORDER BY created_at").all(m.guest_id);
    const registration = db.prepare('SELECT reference, status FROM registrations WHERE guest_id=?').get(m.guest_id) || null;
    return { ...base, category: g.category, reservations, membership, coins, registration };
  };

  return {
    'POST /api/public/members/signup': ({ req, res, body }) => {
      if (!limitSignup(ip(req))) throw new HttpError(429, 'Too many attempts. Please try again later.');
      const email = trim(body.email, 254).toLowerCase(), name = trim(body.name, 120), phone = trim(body.phone, 30);
      if (name.length < 2) throw bad('Please enter your name.');
      if (!emailOk(email)) throw bad('Please enter a valid email address.');
      if (!/^\+?[0-9 ()-]{7,20}$/.test(phone)) throw bad('Please enter a valid mobile number.');
      checkPassword(body.password, email);
      const hash = hashPassword(body.password);
      const now = nowIso();
      const out = tx(db, () => {
        if (db.prepare('SELECT 1 FROM member_accounts WHERE email=?').get(email)) throw new HttpError(409, 'An account with this email already exists. Please log in.');
        let g = db.prepare('SELECT id FROM guests WHERE email=?').get(email);
        // An earlier guest record keeps its details; its history stays hidden until staff verify this account.
        if (!g) {
          g = { id: uuid() };
          db.prepare('INSERT INTO guests (id,email,full_name,phone,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(g.id, email, name, phone, 'public', now, now);
        }
        const id = uuid();
        db.prepare('INSERT INTO member_accounts (id,guest_id,email,password_hash,created_at) VALUES (?,?,?,?,?)').run(id, g.id, email, hash, now);
        return { id, code: ensureCustomerCode(db, g.id) };
      });
      audit({ id: out.id, email }, 'member_signup', 'member', out.id, 'ok');
      db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), 'member', 'New customer account', `${name} created an account (${out.code}).`, nowIso());
      startSession(res, out.id);
      return { ok: true, customer_code: out.code };
    },

    'POST /api/public/members/login': ({ req, res, body }) => {
      if (!limitLogin(ip(req))) throw new HttpError(429, 'Too many attempts. Please try again later.');
      const email = trim(body.email, 254).toLowerCase();
      const m = db.prepare('SELECT * FROM member_accounts WHERE email=?').get(email);
      const fail = () => { audit({ email }, 'member_login', 'member', m?.id, 'failed'); return new HttpError(401, 'Email or password is incorrect.'); };
      if (m?.locked_until && m.locked_until > nowIso()) throw new HttpError(423, 'Too many failed attempts. Try again in 15 minutes.');
      const pw = typeof body.password === 'string' ? body.password.slice(0, MAX_PW + 1) : '';
      if (!m || !m.active || m.totp_enabled || (m.is_demo && process.env.TS252_DEMO !== '1') || !verifyPassword(pw, m.password_hash)) {
        if (m) { const n = m.failed_logins + 1; db.prepare('UPDATE member_accounts SET failed_logins=?, locked_until=? WHERE id=?').run(n >= 5 ? 0 : n, n >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null, m.id); }
        else verifyPassword(pw, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '=='); // keep timing similar
        throw fail();
      }
      db.prepare('UPDATE member_accounts SET failed_logins=0, locked_until=NULL, last_login_at=? WHERE id=?').run(nowIso(), m.id);
      startSession(res, m.id);
      audit({ id: m.id, email }, 'member_login', 'member', m.id, 'ok');
      return { ok: true, member: memberView(m) };
    },

    'POST /api/public/members/logout': ({ req, res }) => {
      const tok = cookies(req)[MEMBER_COOKIE];
      if (tok) db.prepare('DELETE FROM member_sessions WHERE token_hash=?').run(sha256(tok));
      setCookie(res, '', 0);
      return { ok: true };
    },

    'GET /api/public/members/me': ({ req }) => {
      const m = currentMember(db, req);
      return { member: m ? memberView(m) : null };
    },

    'POST /api/public/members/password': ({ req, body }) => {
      const m = requireMember(req);
      const row = db.prepare('SELECT password_hash FROM member_accounts WHERE id=?').get(m.id);
      if (!verifyPassword(String(body.current || ''), row.password_hash)) throw bad('Current password is incorrect.');
      checkPassword(body.next, m.email);
      tx(db, () => {
        db.prepare('UPDATE member_accounts SET password_hash=? WHERE id=?').run(hashPassword(body.next), m.id);
        db.prepare('DELETE FROM member_sessions WHERE member_id=?').run(m.id); // other devices are signed out
      });
      audit({ id: m.id, email: m.email }, 'member_password_change', 'member', m.id, 'ok');
      return { ok: true, signedOut: true };
    },

    // ----- staff side -----
    'GET /api/admin/members': ({ req }) => {
      requireUser(req, 'registrations.view');
      return { rows: db.prepare('SELECT m.id, m.email, g.full_name AS name, m.verified, m.active, m.created_at, m.last_login_at FROM member_accounts m JOIN guests g ON g.id=m.guest_id ORDER BY m.created_at DESC LIMIT 300').all() };
    },
    'POST /api/admin/members/:id/verify': ({ req, params }) => {
      const u = requireUser(req, 'registrations.edit');
      const r = db.prepare('UPDATE member_accounts SET verified=1, verified_by=?, verified_at=? WHERE id=?').run(u.id, nowIso(), params.id);
      if (!r.changes) throw new HttpError(404, 'Member not found');
      audit(u, 'member_verify', 'member', params.id, 'ok');
      return { ok: true };
    },
    'POST /api/admin/members/:id/active': ({ req, params, body }) => {
      const u = requireUser(req, 'registrations.edit');
      const on = body.active === true ? 1 : 0;
      const r = db.prepare('UPDATE member_accounts SET active=? WHERE id=?').run(on, params.id);
      if (!r.changes) throw new HttpError(404, 'Member not found');
      if (!on) db.prepare('DELETE FROM member_sessions WHERE member_id=?').run(params.id);
      audit(u, on ? 'member_enable' : 'member_disable', 'member', params.id, 'ok');
      return { ok: true };
    },
  };
}
