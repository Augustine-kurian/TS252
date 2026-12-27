// Organizations, membership card inventory, activation and verification, and Excel import/export.
import { tx } from './db.js';
import { uuid, nowIso, hashPassword, verifyPassword, makeLimiter, sha256 } from './security.js';
import { ConflictError, nyToday, numbering, nextNumber, ensureCustomerCode } from './core.js';
import { currentMember, startMemberSession, MIN_PW, MAX_PW } from './members.js';
import { writeXlsx, readXlsx } from './xlsx.js';

export const VERIFICATION = ['admin_approval', 'approved_list'];
export const IMPORT_COLUMNS = ['Customer name', 'Email address', 'Mobile number', 'Customer category', 'Company name', 'Company code', 'Employee ID', 'Membership card serial number', 'Membership code', 'Priority booking', 'Membership status', 'Valid from', 'Valid until'];
const CAT_WORDS = { 'general public': 'general_public', public: 'general_public', 'individual member': 'individual', individual: 'individual', 'corporate member': 'corporate', corporate: 'corporate', 'institutional member': 'institutional', institutional: 'institutional' };
const CAT_LABEL = { general_public: 'General Public', individual: 'Individual Member', corporate: 'Corporate Member', institutional: 'Institutional Member' };
const emailOk = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e) && e.length <= 254;
const phoneOk = (p) => /^\+?[0-9 ()-]{7,20}$/.test(p);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
const normName = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const normCode = (s) => String(s || '').trim().toUpperCase();
const CODE_RE = /^[A-Z0-9][A-Z0-9/-]{1,29}$/;
const xlsxDate = (v) => (/^\d{4,6}(\.\d+)?$/.test(v) ? new Date((Math.floor(Number(v)) - 25569) * 86400_000).toISOString().slice(0, 10) : v);

export function cardRoutes({ db, requireUser, audit, HttpError, trim, secureCookies = false }) {
  const bad = (m) => new HttpError(400, m);
  const nf = (w) => new HttpError(404, `${w} not found`);
  const limitCheck = makeLimiter(10, 10 * 60_000), limitActivate = makeLimiter(8, 10 * 60_000);
  const ip = (req) => sha256(req.socket?.remoteAddress || 'x');
  const getOrg = (id) => db.prepare('SELECT * FROM corporate_accounts WHERE id=?').get(id);
  const expired = (c, today = nyToday()) => Boolean(c.valid_until && c.valid_until < today);
  const orgOpen = (o) => o.status === 'active' && (!o.valid_until || o.valid_until >= nyToday()) && (!o.valid_from || o.valid_from <= nyToday());
  const optDate = (v, label) => { const d = trim(v, 10); if (d && !isDate(d)) throw bad(`${label} must be a date.`); return d || null; };
  const optInt = (v, lo, hi, label) => { if (v === '' || v == null) return null; const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${label} must be ${lo}–${hi}.`); return n; };

  const orgView = (o) => {
    const c = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(status='activated'),0) activated, COALESCE(SUM(status='blocked'),0) blocked, COALESCE(SUM(status IN ('available','pending')),0) unactivated, COALESCE(SUM(status='pending'),0) pending FROM membership_cards WHERE org_id=?`).get(o.id);
    return { id: o.id, name: o.name, org_code: o.org_code, org_type: o.org_type, logo: o.logo, contact_name: o.contact_name, contact_email: o.contact_email, contact_phone: o.contact_phone, booking_priority: o.booking_priority, segment_ids: JSON.parse(o.segment_ids || '[]'), max_seats_per_slot: o.max_seats_per_slot, valid_from: o.valid_from, valid_until: o.valid_until, verification: o.verification, status: o.status, cards: c };
  };

  function orgInput(body, prev) {
    const v = { ...prev };
    const set = (k, val) => { v[k] = val; };
    if (body.name !== undefined) set('name', trim(body.name, 160));
    if (body.org_code !== undefined) set('org_code', normCode(body.org_code) || null);
    if (body.org_type !== undefined) set('org_type', body.org_type);
    for (const [k, m] of [['contact_name', 120], ['contact_email', 254], ['contact_phone', 30]]) if (body[k] !== undefined) set(k, trim(body[k], m) || null);
    if (body.booking_priority !== undefined) set('booking_priority', optInt(body.booking_priority, 0, 100, 'Booking priority') ?? 0);
    if (body.segment_ids !== undefined) { const ids = (Array.isArray(body.segment_ids) ? body.segment_ids : []).filter((id) => db.prepare('SELECT 1 FROM booking_segments WHERE id=?').get(id)); set('segment_ids', JSON.stringify(ids)); }
    if (body.max_seats_per_slot !== undefined) set('max_seats_per_slot', optInt(body.max_seats_per_slot, 1, 1000, 'Seats per slot'));
    if (body.valid_from !== undefined) set('valid_from', optDate(body.valid_from, 'Valid from'));
    if (body.valid_until !== undefined) set('valid_until', optDate(body.valid_until, 'Valid until'));
    if (body.verification !== undefined) set('verification', body.verification);
    if (body.status !== undefined) set('status', body.status);
    if (body.logo !== undefined) {
      if (!body.logo) set('logo', null);
      else {
        const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(String(body.logo));
        const bytes = m && Buffer.from(m[2], 'base64');
        const magic = bytes && (m[1] === 'png' ? bytes.subarray(1, 4).toString() === 'PNG' : m[1] === 'jpeg' ? bytes[0] === 0xff && bytes[1] === 0xd8 : bytes.subarray(8, 12).toString() === 'WEBP');
        if (!magic) throw bad('Logo must be a PNG, JPEG or WebP image.');
        if (bytes.length > 300 * 1024) throw bad('Logo must be under 300 KB.');
        set('logo', String(body.logo));
      }
    }
    if (!v.name || v.name.length < 2) throw bad('Enter the organization name.');
    if (!v.org_code || !/^[A-Z0-9]{2,10}$/.test(v.org_code)) throw bad('Organization code must be 2–10 letters or digits.');
    if (!['corporate', 'institutional'].includes(v.org_type)) throw bad('Choose corporate or institutional.');
    if (!VERIFICATION.includes(v.verification)) throw bad('Choose a verification method.');
    if (!['active', 'suspended', 'closed'].includes(v.status)) throw bad('Unknown status.');
    if (v.contact_email && !emailOk(v.contact_email)) throw bad('Enter a valid contact email.');
    if (db.prepare('SELECT 1 FROM corporate_accounts WHERE org_code=? AND id!=?').get(v.org_code, prev.id || '')) throw new ConflictError('That organization code is already in use.');
    return v;
  }
  const ORG_COLS = ['name', 'org_code', 'org_type', 'contact_name', 'contact_email', 'contact_phone', 'booking_priority', 'segment_ids', 'max_seats_per_slot', 'valid_from', 'valid_until', 'verification', 'status', 'logo'];

  // Codes for a new run of cards: ORG-001 for an organization, or the configured individual / institutional format.
  function generate(kind, org, quantity) {
    const n = numbering(db);
    const out = [];
    for (let i = 0; i < quantity; i++) {
      const f = org ? { prefix: `${org.org_code}${n.org_card.separator}`, width: n.org_card.width, seq: `card:${org.org_code}` } : kind === 'generic' ? { prefix: n.institution.prefix, width: n.institution.width, seq: 'card:generic' } : { ...n.individual_card, seq: 'card:individual' };
      out.push(nextNumber(db, f.seq, (x) => `${f.prefix}${String(x).padStart(f.width, '0')}`, (c) => db.prepare('SELECT 1 FROM membership_cards WHERE code=? OR serial=?').get(c, c)));
    }
    return out;
  }
  const insertCard = (code, type, orgId, serial = code) => { const now = nowIso(); const id = uuid(); db.prepare("INSERT INTO membership_cards (id,code,serial,card_type,org_id,status,created_at,updated_at) VALUES (?,?,?,?,?,'available',?,?)").run(id, code, serial, type, orgId, now, now); return id; };
  const logAllocation = (org, codes, kind, u) => db.prepare('INSERT INTO membership_allocations VALUES (?,?,?,?,?,?,?,?)').run(uuid(), org.id, codes[0], codes[codes.length - 1], codes.length, kind, u.id, nowIso());

  // ---------- activation ----------
  const lookupCard = (code) => db.prepare('SELECT * FROM membership_cards WHERE code=?').get(normCode(code));
  function cardState(card) {
    if (!card) throw new HttpError(404, 'That card code was not recognised. Check the code printed on your card.');
    if (card.status === 'blocked') throw new HttpError(403, 'This card cannot be used. Please contact TOD.');
    if (expired(card)) throw new HttpError(403, 'This card has expired. Please contact TOD.');
    const org = card.org_id ? getOrg(card.org_id) : null;
    if (card.card_type === 'generic' || (!org && card.card_type !== 'individual')) throw new HttpError(403, 'This card has not been assigned to an organization yet. Please contact TOD.');
    if (org && !orgOpen(org)) throw new HttpError(403, 'Membership for this organization is not active. Please contact TOD.');
    return { card, org };
  }

  // ---------- import ----------
  function parseImport(body) {
    const b64 = String(body.file || '').replace(/^data:[^,]*,/, '');
    let rows;
    try { rows = readXlsx(Buffer.from(b64, 'base64')); } catch (e) { throw bad(e.message === 'too many rows' ? 'A file can hold at most 5,000 rows.' : 'That is not a readable .xlsx file.'); }
    if (!rows.length) throw bad('The file is empty.');
    const head = rows[0].map((h) => String(h).trim().toLowerCase());
    const at = IMPORT_COLUMNS.map((c) => head.indexOf(c.toLowerCase()));
    const missing = IMPORT_COLUMNS.filter((_, i) => at[i] < 0);
    if (missing.length) throw bad(`Missing column(s): ${missing.join(', ')}. Use the downloaded template.`);
    return rows.slice(1).map((r, i) => ({ row: i + 2, v: at.map((j) => String(r[j] ?? '').trim()) })).filter((r) => r.v.some(Boolean));
  }
  function validateRows(rows) {
    const seenEmail = new Map(), seenCode = new Map(), seenSerial = new Map();
    return rows.map(({ row, v }) => {
      const [name, emailRaw, mobile, catRaw, company, companyCode, employeeId, serialRaw, codeRaw, priorityRaw, statusRaw, fromRaw, untilRaw] = v;
      const errors = [];
      const email = emailRaw.toLowerCase(), category = CAT_WORDS[catRaw.toLowerCase()], code = normCode(codeRaw), serial = normCode(serialRaw) || code;
      const from = xlsxDate(fromRaw), until = xlsxDate(untilRaw), status = statusRaw.toLowerCase() || 'available';
      if (name.length < 2) errors.push('Customer name is required.');
      if (!emailOk(email)) errors.push('Email address is not valid.');
      if (mobile && !phoneOk(mobile)) errors.push('Mobile number is not valid.');
      if (!category) errors.push('Customer category must be General Public, Individual, Corporate or Institutional Member.');
      if (from && !isDate(from)) errors.push('Valid from must be a date (YYYY-MM-DD).');
      if (until && !isDate(until)) errors.push('Valid until must be a date (YYYY-MM-DD).');
      if (from && until && isDate(from) && isDate(until) && until < from) errors.push('Valid until is before valid from.');
      if (!['available', 'blocked', 'activated'].includes(status)) errors.push('Membership status must be Available or Blocked.');
      let priority = 0;
      if (priorityRaw) { if (/^yes$/i.test(priorityRaw)) priority = 1; else if (/^no$/i.test(priorityRaw)) priority = 0; else if (/^\d{1,3}$/.test(priorityRaw)) priority = Number(priorityRaw); else errors.push('Priority booking must be Yes, No or a number.'); }
      let org = null, card = null, unchanged = false;
      if (category === 'general_public') { if (code || serialRaw || companyCode || company) errors.push('General Public rows cannot carry company or card details.'); }
      else if (category) {
        if (!CODE_RE.test(code)) errors.push('Membership code is required (letters, digits, dashes).');
        if (!CODE_RE.test(serial)) errors.push('Card serial number is not valid.');
        if (category === 'individual') { if (company || companyCode) errors.push('Individual members cannot have a company.'); }
        else {
          org = db.prepare('SELECT * FROM corporate_accounts WHERE org_code=?').get(normCode(companyCode));
          if (!org) errors.push(`No organization with company code "${companyCode}". Create it first.`);
          else {
            if (normName(company) !== normName(org.name)) errors.push(`Company name does not match "${org.name}".`);
            if (org.org_type !== category) errors.push(`${org.name} is ${org.org_type}, not ${category}.`);
          }
        }
        card = code ? db.prepare('SELECT * FROM membership_cards WHERE code=?').get(code) : null;
        const other = serial ? db.prepare('SELECT code FROM membership_cards WHERE serial=?').get(serial) : null;
        if (other && other.code !== code) errors.push(`Card serial ${serial} already belongs to code ${other.code}.`);
        if (card) {
          if (card.org_id && card.org_id !== org?.id) errors.push('That card belongs to another organization.');
          if (card.status === 'activated' || card.status === 'pending') {
            const g = db.prepare('SELECT email FROM guests WHERE id=?').get(card.guest_id);
            if (g?.email === email) unchanged = true; else errors.push('That card is already activated by someone else.');
          } else if (status === 'activated') errors.push('Cards are activated by the member signing in, not by import.');
          else if (card.holder_email && card.holder_email !== email) errors.push('That card is already assigned to another person.');
        } else if (status === 'activated') errors.push('Cards are activated by the member signing in, not by import.');
        const held = emailOk(email) ? db.prepare('SELECT m.code FROM membership_cards m LEFT JOIN guests g ON g.id=m.guest_id WHERE (g.email=? OR m.holder_email=?) AND m.code!=?').get(email, email, code) : null;
        if (held) errors.push(`This email already has card ${held.code}.`);
      }
      for (const [map, key, label] of [[seenEmail, email, 'Email address'], [seenCode, code, 'Membership code'], [seenSerial, serial, 'Card serial number']]) {
        if (!key) continue;
        if (map.has(key)) errors.push(`${label} duplicates row ${map.get(key)}.`); else map.set(key, row);
      }
      return { row, errors, unchanged, name, email, mobile, category, org, card, code, serial, employeeId, priority, status, from: from || null, until: until || null, raw: v };
    });
  }
  const summarise = (checked) => ({
    total: checked.length, valid: checked.filter((r) => !r.errors.length).length, invalid: checked.filter((r) => r.errors.length).length,
    errors: checked.filter((r) => r.errors.length).map((r) => ({ row: r.row, name: r.name, email: r.email, errors: r.errors })),
    preview: checked.slice(0, 100).map((r) => ({ row: r.row, name: r.name, email: r.email, category: CAT_LABEL[r.category] || '', company: r.org?.name || '', code: r.code, ok: !r.errors.length, action: r.errors.length ? 'Skip' : r.unchanged ? 'No change' : r.card ? 'Update card' : r.category === 'general_public' ? 'Customer' : 'New card' })),
    error_report: checked.some((r) => r.errors.length) ? writeXlsx([['Row', 'Problems', ...IMPORT_COLUMNS], ...checked.filter((r) => r.errors.length).map((r) => [String(r.row), r.errors.join(' '), ...r.raw])], 'Errors').toString('base64') : null,
  });
  const xlsxFile = (res, name, rows) => { res.setHeader('Content-Disposition', `attachment; filename="${name}"`); return { __raw: writeXlsx(rows), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }; };

  return {
    // ================= public: membership card =================
    'POST /api/public/members/card/check': ({ req, body }) => {
      if (!limitCheck(ip(req))) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.');
      const { card, org } = cardState(lookupCard(body.code));
      if (card.status === 'activated') return { state: 'activated' };
      if (card.status === 'pending') return { state: 'pending' };
      return { state: 'available', type: org ? org.org_type : 'individual', organization: org ? { name: org.name, logo: org.logo } : null, verification: org?.verification || 'admin_approval' };
    },
    'POST /api/public/members/card/activate': ({ req, res, body }) => {
      if (!limitActivate(ip(req))) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.');
      const name = trim(body.full_name, 120), email = trim(body.email, 254).toLowerCase(), mobile = trim(body.mobile, 30), company = trim(body.company_name, 160), employeeId = trim(body.employee_id, 40);
      const password = typeof body.password === 'string' ? body.password : '';
      if (name.length < 2) throw bad('Please enter your full name.');
      if (!emailOk(email)) throw bad('Please enter a valid email address.');
      if (!phoneOk(mobile)) throw bad('Please enter a valid mobile number.');
      const signedIn = currentMember(db, req);
      const existing = db.prepare('SELECT * FROM member_accounts WHERE email=?').get(email);
      const own = signedIn && signedIn.email === email;
      if (!own) {
        if (existing) { if (!existing.active || (existing.locked_until && existing.locked_until > nowIso()) || !verifyPassword(password.slice(0, MAX_PW + 1), existing.password_hash)) throw new HttpError(401, 'An account with this email exists. Enter that account\'s password to link your card.'); }
        else if (password.length < MIN_PW || password.length > MAX_PW) throw bad(`Choose a password of at least ${MIN_PW} characters.`);
      }
      const newHash = !own && !existing ? hashPassword(password) : null;
      const out = tx(db, () => {
        const { card, org } = cardState(lookupCard(body.code));
        if (card.status !== 'available') throw new ConflictError(card.status === 'pending' ? 'This card already has an activation waiting for approval.' : 'This card has already been activated.');
        if (org && normName(company) !== normName(org.name)) throw bad('The company name does not match the organization this card belongs to.');
        if (card.holder_email && card.holder_email !== email) throw new HttpError(403, 'This card is assigned to someone else. Please contact TOD.');
        if (card.employee_id && normName(card.employee_id) !== normName(employeeId)) throw new HttpError(403, 'The employee ID does not match this card.');
        let status = 'pending';
        const method = org?.verification || 'admin_approval';
        if (method === 'approved_list') {
          const listed = db.prepare('SELECT * FROM org_employees WHERE org_id=? AND email=?').get(org.id, email);
          if (!listed || (listed.employee_id && normName(listed.employee_id) !== normName(employeeId))) throw new HttpError(403, 'We could not confirm these details against the approved list for your organization. Please contact your company administrator.');
          status = 'approved';
        }
        let g = db.prepare('SELECT id FROM guests WHERE email=?').get(email);
        const isNew = !g;
        const now = nowIso();
        if (!g) { g = { id: uuid() }; db.prepare('INSERT INTO guests (id,email,full_name,phone,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(g.id, email, name, mobile, 'public', now, now); }
        else db.prepare('UPDATE guests SET phone=COALESCE(phone,?) WHERE id=?').run(mobile, g.id);
        if (db.prepare("SELECT 1 FROM membership_activations WHERE guest_id=? AND status IN ('pending','approved')").get(g.id) || db.prepare('SELECT 1 FROM membership_cards WHERE guest_id=?').get(g.id)) throw new ConflictError('This person already holds a membership card.');
        let accountId = existing?.id;
        if (!accountId) { accountId = uuid(); db.prepare('INSERT INTO member_accounts (id,guest_id,email,password_hash,created_at) VALUES (?,?,?,?,?)').run(accountId, g.id, email, newHash, now); }
        const code = ensureCustomerCode(db, g.id, isNew ? 'member_customer' : 'customer');
        db.prepare('INSERT INTO membership_activations (id,card_id,guest_id,full_name,email,mobile,company_name,employee_id,status,method,decided_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(uuid(), card.id, g.id, name, email, mobile, company || null, employeeId || null, status, method, status === 'approved' ? now : null, now);
        db.prepare('UPDATE membership_cards SET status=?, guest_id=?, holder_name=?, holder_email=?, employee_id=COALESCE(employee_id,?), activated_at=?, updated_at=? WHERE id=?').run(status === 'approved' ? 'activated' : 'pending', g.id, name, email, employeeId || null, status === 'approved' ? now : null, now, card.id);
        db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), 'activation', status === 'approved' ? 'Membership card activated' : 'Card activation needs approval', `${name} · ${card.code}`, now);
        audit({ id: accountId, email }, status === 'approved' ? 'card_activated' : 'card_activation_requested', 'membership_card', card.id, 'ok', null, { code: card.code, method });
        return { accountId, status, code };
      });
      startMemberSession(db, res, out.accountId, secureCookies);
      return { ok: true, status: out.status, customer_code: out.code };
    },

    // ================= admin: organizations =================
    'GET /api/admin/organizations': ({ req }) => { requireUser(req, 'corporate.view'); return { rows: db.prepare('SELECT * FROM corporate_accounts ORDER BY name').all().map(orgView), segments: db.prepare('SELECT id, name FROM booking_segments ORDER BY start_min').all(), verification: VERIFICATION }; },
    'POST /api/admin/organizations': ({ req, body }) => {
      const u = requireUser(req, 'corporate.edit');
      return tx(db, () => {
        const v = orgInput(body, { org_type: 'corporate', verification: 'admin_approval', status: 'active', booking_priority: 0, segment_ids: '[]' });
        const id = uuid(), now = nowIso(), n = numbering(db);
        const kind = v.org_type === 'institutional' ? 'institution' : 'organization';
        const no = `${n[kind].prefix}${v.org_code}`;
        db.prepare('INSERT INTO corporate_accounts (id,corp_no,name,status,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(id, no, v.name, v.status, now, now);
        db.prepare(`UPDATE corporate_accounts SET ${ORG_COLS.map((k) => `${k}=?`).join(',')} WHERE id=?`).run(...ORG_COLS.map((k) => v[k] ?? null), id);
        audit(u, 'create_organization', 'corporate', id, 'ok', null, { name: v.name, code: v.org_code });
        return { id };
      });
    },
    // Also completes accounts made earlier under "Corporate accounts" that have no organization code yet.
    'PATCH /api/admin/organizations/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'corporate.edit');
      return tx(db, () => {
        const prev = getOrg(params.id); if (!prev) throw nf('Organization');
        if (body.org_code !== undefined && prev.org_code && normCode(body.org_code) !== prev.org_code && db.prepare('SELECT 1 FROM membership_cards WHERE org_id=?').get(prev.id)) throw new ConflictError('The code cannot change once cards have been issued.');
        const v = orgInput(body, prev);
        db.prepare(`UPDATE corporate_accounts SET ${ORG_COLS.map((k) => `${k}=?`).join(',')}, updated_at=? WHERE id=?`).run(...ORG_COLS.map((k) => v[k] ?? null), nowIso(), prev.id);
        audit(u, 'update_organization', 'corporate', prev.id, 'ok', { status: prev.status, priority: prev.booking_priority, verification: prev.verification }, { status: v.status, priority: v.booking_priority, verification: v.verification });
        return { ok: true };
      });
    },
    'GET /api/admin/organizations/:id/employees': ({ req, params }) => { requireUser(req, 'cards.view'); return { rows: db.prepare('SELECT id, email, full_name, employee_id FROM org_employees WHERE org_id=? ORDER BY full_name, email').all(params.id) }; },
    'POST /api/admin/organizations/:id/employees': ({ req, params, body }) => {
      const u = requireUser(req, 'cards.manage');
      if (!getOrg(params.id)) throw nf('Organization');
      const lines = String(body.lines || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!lines.length || lines.length > 2000) throw bad('Paste 1–2,000 lines: email, name, employee ID.');
      return tx(db, () => {
        const failed = []; let added = 0;
        for (const l of lines) {
          const [email = '', name = '', emp = ''] = l.split(/[,;\t]/).map((x) => x.trim());
          if (!emailOk(email.toLowerCase())) { failed.push(l); continue; }
          db.prepare('INSERT INTO org_employees VALUES (?,?,?,?,?,?) ON CONFLICT(org_id,email) DO UPDATE SET full_name=excluded.full_name, employee_id=excluded.employee_id').run(uuid(), params.id, email.toLowerCase(), name.slice(0, 120) || null, emp.slice(0, 40) || null, nowIso()); added++;
        }
        audit(u, 'update_approved_list', 'corporate', params.id, 'ok', null, { added });
        return { added, failed };
      });
    },
    'DELETE /api/admin/employees/:id': ({ req, params }) => { const u = requireUser(req, 'cards.manage'); db.prepare('DELETE FROM org_employees WHERE id=?').run(params.id); audit(u, 'remove_approved_employee', 'corporate', params.id, 'ok'); return { ok: true }; },

    // ================= admin: card inventory =================
    'GET /api/admin/cards': ({ req, url }) => {
      requireUser(req, 'cards.view');
      const w = ['1=1'], a = [], q = Object.fromEntries(url.searchParams);
      if (q.org === 'none') w.push('m.org_id IS NULL'); else if (q.org) { w.push('m.org_id=?'); a.push(q.org); }
      if (q.status) { w.push('m.status=?'); a.push(q.status); }
      const t = trim(q.q, 60).replace(/[%_]/g, '');
      if (t) { w.push('(m.code LIKE ? OR m.holder_name LIKE ? OR m.holder_email LIKE ?)'); a.push(`%${t}%`, `%${t}%`, `%${t}%`); }
      const today = nyToday();
      const total = db.prepare(`SELECT COUNT(*) n FROM membership_cards m WHERE ${w.join(' AND ')}`).get(...a).n;
      const rows = db.prepare(`SELECT m.*, o.name org_name, o.logo org_logo FROM membership_cards m LEFT JOIN corporate_accounts o ON o.id=m.org_id WHERE ${w.join(' AND ')} ORDER BY m.code LIMIT 500`).all(...a);
      return { total, rows: rows.map((r) => ({ ...r, expired: expired(r, today) })) };
    },
    'POST /api/admin/cards/generate': ({ req, body }) => {
      const u = requireUser(req, 'cards.manage');
      const qty = Number(body.quantity); if (!Number.isInteger(qty) || qty < 1 || qty > 5000) throw bad('Quantity must be 1–5,000.');
      return tx(db, () => {
        const org = body.org_id ? getOrg(body.org_id) : null;
        if (body.org_id && !org) throw nf('Organization');
        if (org && !org.org_code) throw bad('Give this organization a code first.');
        const kind = org ? org.org_type : body.kind === 'generic' ? 'generic' : 'individual';
        const codes = generate(kind, org, qty);
        for (const c of codes) insertCard(c, kind, org?.id ?? null);
        if (org) logAllocation(org, codes, 'generated', u);
        audit(u, 'generate_cards', 'membership_card', org?.id ?? null, 'ok', null, { quantity: qty, first: codes[0], last: codes[codes.length - 1] });
        return { count: codes.length, first: codes[0], last: codes[codes.length - 1] };
      });
    },
    // Register preprinted serial numbers that are not tied to any organization yet.
    'POST /api/admin/cards/register': ({ req, body }) => {
      const u = requireUser(req, 'cards.manage');
      const serials = [...new Set(String(body.serials || '').split(/[\s,;]+/).map(normCode).filter(Boolean))];
      if (!serials.length || serials.length > 5000) throw bad('Paste 1–5,000 serial numbers.');
      if (serials.some((s) => !CODE_RE.test(s))) throw bad('Serial numbers use letters, digits and dashes.');
      return tx(db, () => {
        const clash = serials.filter((s) => db.prepare('SELECT 1 FROM membership_cards WHERE code=? OR serial=?').get(s, s));
        if (clash.length) throw new ConflictError(`Already registered: ${clash.slice(0, 5).join(', ')}`, { clash });
        for (const s of serials) insertCard(s, 'generic', null);
        audit(u, 'register_cards', 'membership_card', null, 'ok', null, { quantity: serials.length });
        return { count: serials.length };
      });
    },
    // Map unallocated cards (picked codes, or a range by sorted serial) to an organization.
    'POST /api/admin/cards/allocate': ({ req, body }) => {
      const u = requireUser(req, 'cards.manage');
      return tx(db, () => {
        const org = getOrg(body.org_id); if (!org) throw nf('Organization');
        let cards;
        if (Array.isArray(body.codes) && body.codes.length) cards = body.codes.map((c) => lookupCard(c) || (() => { throw bad(`Unknown card ${c}.`); })());
        else {
          const from = normCode(body.from), to = normCode(body.to);
          if (!from || !to || from > to || from.length !== to.length) throw bad('Enter a serial range with matching format, e.g. first and last card.');
          cards = db.prepare('SELECT * FROM membership_cards WHERE code>=? AND code<=? AND length(code)=? ORDER BY code').all(from, to, from.length);
        }
        if (!cards.length) throw bad('No cards in that range.');
        const taken = cards.filter((c) => c.org_id || c.status !== 'available' || c.holder_email);
        if (taken.length) throw new ConflictError(`Already allocated or in use: ${taken.slice(0, 5).map((c) => c.code).join(', ')}`);
        for (const c of cards) db.prepare('UPDATE membership_cards SET org_id=?, card_type=?, updated_at=? WHERE id=?').run(org.id, org.org_type, nowIso(), c.id);
        logAllocation(org, cards.map((c) => c.code), 'mapped', u);
        audit(u, 'allocate_cards', 'membership_card', org.id, 'ok', null, { quantity: cards.length, first: cards[0].code, last: cards[cards.length - 1].code });
        return { count: cards.length };
      });
    },
    'PATCH /api/admin/cards/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'cards.manage');
      return tx(db, () => {
        const c = db.prepare('SELECT * FROM membership_cards WHERE id=?').get(params.id); if (!c) throw nf('Card');
        const n = { ...c };
        if (body.blocked === true && c.status !== 'blocked') { n.status_before_block = c.status; n.status = 'blocked'; }
        if (body.blocked === false && c.status === 'blocked') { n.status = c.status_before_block || 'available'; n.status_before_block = null; }
        if (body.holder_name !== undefined || body.holder_email !== undefined || body.employee_id !== undefined) {
          if (c.guest_id) throw new ConflictError('This card is linked to a member; its holder cannot be edited.');
          if (body.holder_name !== undefined) n.holder_name = trim(body.holder_name, 120) || null;
          if (body.holder_email !== undefined) { const e = trim(body.holder_email, 254).toLowerCase(); if (e && !emailOk(e)) throw bad('Enter a valid email.'); if (e && db.prepare('SELECT 1 FROM membership_cards WHERE holder_email=? AND id!=?').get(e, c.id)) throw new ConflictError('That email already has a card.'); n.holder_email = e || null; }
          if (body.employee_id !== undefined) n.employee_id = trim(body.employee_id, 40) || null;
        }
        if (body.priority !== undefined) n.priority = optInt(body.priority, 0, 100, 'Priority') ?? 0;
        if (body.valid_from !== undefined) n.valid_from = optDate(body.valid_from, 'Valid from');
        if (body.valid_until !== undefined) n.valid_until = optDate(body.valid_until, 'Valid until');
        db.prepare('UPDATE membership_cards SET status=?, status_before_block=?, holder_name=?, holder_email=?, employee_id=?, priority=?, valid_from=?, valid_until=?, updated_at=? WHERE id=?').run(n.status, n.status_before_block, n.holder_name, n.holder_email, n.employee_id, n.priority, n.valid_from, n.valid_until, nowIso(), c.id);
        audit(u, 'update_card', 'membership_card', c.id, 'ok', { status: c.status, priority: c.priority }, { status: n.status, priority: n.priority });
        return { ok: true };
      });
    },

    // ================= admin: activations =================
    'GET /api/admin/activations': ({ req }) => {
      requireUser(req, 'cards.view');
      return { rows: db.prepare(`SELECT a.*, m.code, o.name org_name, o.logo org_logo, (SELECT 1 FROM org_employees e WHERE e.org_id=m.org_id AND e.email=a.email) on_list FROM membership_activations a JOIN membership_cards m ON m.id=a.card_id LEFT JOIN corporate_accounts o ON o.id=m.org_id ORDER BY a.status='pending' DESC, a.created_at DESC LIMIT 300`).all() };
    },
    'POST /api/admin/activations/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'cards.manage');
      if (!['approve', 'reject'].includes(body.decision)) throw bad('Approve or reject.');
      return tx(db, () => {
        const a = db.prepare('SELECT * FROM membership_activations WHERE id=?').get(params.id); if (!a) throw nf('Activation');
        if (a.status !== 'pending') throw new ConflictError('This request has already been decided.');
        const card = db.prepare('SELECT * FROM membership_cards WHERE id=?').get(a.card_id), now = nowIso();
        if (body.decision === 'approve') {
          if (card.status !== 'pending') throw new ConflictError('The card is blocked or no longer pending.');
          db.prepare("UPDATE membership_cards SET status='activated', activated_at=?, updated_at=? WHERE id=?").run(now, now, card.id);
        } else db.prepare("UPDATE membership_cards SET status=CASE WHEN status='blocked' THEN 'blocked' ELSE 'available' END, status_before_block=CASE WHEN status='blocked' THEN 'available' ELSE NULL END, guest_id=NULL, holder_name=NULL, holder_email=NULL, activated_at=NULL, updated_at=? WHERE id=?").run(now, card.id);
        db.prepare('UPDATE membership_activations SET status=?, decided_by=?, decided_at=? WHERE id=?').run(body.decision === 'approve' ? 'approved' : 'rejected', u.id, now, a.id);
        audit(u, body.decision === 'approve' ? 'card_activated' : 'card_activation_rejected', 'membership_card', card.id, 'ok', null, { code: card.code });
        return { ok: true };
      });
    },

    // ================= admin: Excel =================
    'GET /api/admin/import/template.xlsx': ({ req, res }) => { requireUser(req, 'cards.import'); return xlsxFile(res, 'tod-import-template.xlsx', [IMPORT_COLUMNS]); },
    'GET /api/admin/import/export.xlsx': ({ req, res }) => {
      const u = requireUser(req, 'cards.import');
      const cards = db.prepare(`SELECT m.*, g.full_name, g.email, g.phone, g.customer_code, o.name org_name, o.org_code FROM membership_cards m LEFT JOIN guests g ON g.id=m.guest_id LEFT JOIN corporate_accounts o ON o.id=m.org_id ORDER BY m.code`).all();
      const publics = db.prepare('SELECT g.full_name, g.email, g.phone, g.customer_code FROM guests g WHERE g.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM membership_cards m WHERE m.guest_id=g.id OR m.holder_email=g.email) ORDER BY g.full_name').all();
      const rows = [[...IMPORT_COLUMNS, 'Customer code'],
        ...cards.map((c) => [c.full_name || c.holder_name, c.email || c.holder_email, c.phone, CAT_LABEL[c.card_type] || 'Unassigned', c.org_name, c.org_code, c.employee_id, c.serial, c.code, c.priority ? String(c.priority) : 'No', c.status[0].toUpperCase() + c.status.slice(1), c.valid_from, c.valid_until, c.customer_code]),
        ...publics.map((g) => [g.full_name, g.email, g.phone, 'General Public', '', '', '', '', '', 'No', '', '', '', g.customer_code])];
      audit(u, 'export_members', 'membership_card', null, 'ok', null, { rows: rows.length - 1 });
      return xlsxFile(res, `tod-members-${nyToday()}.xlsx`, rows);
    },
    'POST /api/admin/import/preview': ({ req, body }) => { requireUser(req, 'cards.import'); return summarise(validateRows(parseImport(body))); },
    'POST /api/admin/import/commit': ({ req, body }) => {
      const u = requireUser(req, 'cards.import');
      const rows = parseImport(body);
      return tx(db, () => {
        const checked = validateRows(rows), now = nowIso(); let imported = 0, unchanged = 0;
        for (const r of checked.filter((x) => !x.errors.length)) {
          if (r.unchanged) { unchanged++; continue; }
          let g = db.prepare('SELECT id FROM guests WHERE email=?').get(r.email);
          const isNew = !g;
          if (!g) { g = { id: uuid() }; db.prepare('INSERT INTO guests (id,email,full_name,phone,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(g.id, r.email, r.name, r.mobile || null, 'public', now, now); }
          else db.prepare('UPDATE guests SET phone=COALESCE(phone,?), updated_at=? WHERE id=?').run(r.mobile || null, now, g.id);
          ensureCustomerCode(db, g.id, isNew && r.category !== 'general_public' ? 'member_customer' : 'customer');
          if (r.category !== 'general_public') {
            const id = r.card?.id || insertCard(r.code, r.org ? r.org.org_type : 'individual', r.org?.id ?? null, r.serial);
            db.prepare("UPDATE membership_cards SET serial=?, card_type=?, org_id=?, holder_name=?, holder_email=?, employee_id=?, priority=?, valid_from=?, valid_until=?, status=?, status_before_block=?, updated_at=? WHERE id=?")
              .run(r.serial, r.org ? r.org.org_type : 'individual', r.org?.id ?? null, r.name, r.email, r.employeeId || null, r.priority, r.from, r.until, r.status === 'blocked' ? 'blocked' : 'available', r.status === 'blocked' ? 'available' : null, now, id);
            if (r.org) db.prepare('INSERT INTO org_employees VALUES (?,?,?,?,?,?) ON CONFLICT(org_id,email) DO UPDATE SET full_name=excluded.full_name, employee_id=excluded.employee_id').run(uuid(), r.org.id, r.email, r.name, r.employeeId || null, now);
          }
          imported++;
        }
        const s = summarise(checked);
        db.prepare('INSERT INTO import_history VALUES (?,?,?,?,?,?,?)').run(uuid(), now, u.id, trim(body.filename, 120) || null, s.total, imported, s.invalid);
        audit(u, 'import_members', 'import', null, 'ok', null, { total: s.total, imported, failed: s.invalid });
        return { total: s.total, imported, unchanged, failed: s.invalid, errors: s.errors, error_report: s.error_report };
      });
    },
    'GET /api/admin/import/history': ({ req }) => { requireUser(req, 'cards.import'); return { rows: db.prepare('SELECT h.at, h.filename, h.total, h.imported, h.failed, u.name by_name FROM import_history h LEFT JOIN users u ON u.id=h.user_id ORDER BY h.at DESC LIMIT 50').all() }; },
  };
}
