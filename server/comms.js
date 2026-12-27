import crypto from 'node:crypto';
import { tx } from './db.js';
import { uuid, nowIso, newToken, makeLimiter } from './security.js';
import { ConflictError, ACTIVE, nyToday } from './reservations.js';

export const VARS = ['guest_name', 'reservation_date', 'reservation_time', 'party_size', 'invitation_link', 'booking_reference', 'available_credit', 'host_name'];
const SYSTEM_VARS = ['unsubscribe_link'];
const VAR_RE = /\{\{\s*(\w+)\s*\}\}/g;
export const CAMPAIGN_STATUSES = ['draft', 'pending_approval', 'approved', 'scheduled', 'paused', 'sent', 'cancelled'];
const hh = (m) => { const h = Math.floor(m / 60) % 24; return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Draft copy only — every seeded template starts UNAPPROVED and cannot be sent until a person approves it.
const T = (key, name, category, subject, body) => ({ key, name, category, subject, body });
export const SEED_TEMPLATES = [
  T('registration_confirmation', 'Registration confirmation', 'transactional', 'You are on the TS252 list', 'Hello {{guest_name}},\n\nThank you for registering with TS252. We will write when there is news.\n\nSome doors open with a whisper.'),
  T('welcome', 'Welcome to TS252', 'marketing', 'Welcome to TS252', 'Hello {{guest_name}},\n\nWelcome. You will hear from us as the doors get closer to opening.\n\nSome doors open with a whisper.'),
  T('invitation_request_received', 'Invitation request received', 'transactional', 'We received your invitation request', 'Hello {{guest_name}},\n\nWe have received your request. Invitations are limited and we will be in touch.'),
  T('invitation_approved', 'Invitation approved', 'transactional', 'Your TS252 invitation', 'Hello {{guest_name}},\n\nYour invitation is ready: {{invitation_link}}'),
  T('waitlist_confirmation', 'Waitlist confirmation', 'transactional', 'You are on the TS252 waitlist', 'Hello {{guest_name}},\n\nYou are on the waitlist. We will write if a place opens.'),
  T('vip_activation', 'VIP membership activation', 'transactional', 'Activate your TS252 membership', 'Hello {{guest_name}},\n\nYour membership is ready to activate: {{invitation_link}}'),
  T('corporate_coin_activation', 'Corporate coin activation', 'transactional', 'Your TS252 coin', 'Hello {{guest_name}},\n\nYou have been assigned a TS252 coin with {{available_credit}} available. Follow the activation steps provided with your coin.'),
  T('reservation_confirmation', 'Reservation confirmation', 'transactional', 'Your TS252 reservation {{booking_reference}}', 'Hello {{guest_name}},\n\nYour reservation {{booking_reference}} is confirmed for {{party_size}} on {{reservation_date}} at {{reservation_time}}.'),
  T('payment_receipt', 'Payment receipt', 'transactional', 'Your TS252 receipt', 'Hello {{guest_name}},\n\nThank you. This is your receipt for reservation {{booking_reference}}.'),
  T('arrival_instructions', 'Arrival instructions', 'transactional', 'Arriving at TS252', 'Hello {{guest_name}},\n\nYour reservation {{booking_reference}} is on {{reservation_date}} at {{reservation_time}}. [Arrival details to be written and approved by TS252.]'),
  T('booking_reminder', 'Booking reminder', 'transactional', 'Reminder: TS252 on {{reservation_date}}', 'Hello {{guest_name}},\n\nA reminder of your reservation {{booking_reference}} at {{reservation_time}} on {{reservation_date}} for {{party_size}}.'),
  T('cancellation', 'Cancellation', 'transactional', 'Your TS252 reservation was cancelled', 'Hello {{guest_name}},\n\nYour reservation {{booking_reference}} has been cancelled.'),
  T('thank_you', 'Thank-you message', 'marketing', 'Thank you from TS252', 'Hello {{guest_name}},\n\nThank you for joining us.'),
  T('feedback_request', 'Feedback request', 'marketing', 'How was TS252?', 'Hello {{guest_name}},\n\nWe would value your thoughts on your visit.'),
  T('exclusive_event_invitation', 'Exclusive event invitation', 'marketing', 'An invitation from TS252', 'Hello {{guest_name}},\n\nYou are invited to an upcoming TS252 event. [Event details to be added.]'),
];

export function seedTemplates(db) {
  const now = nowIso();
  for (const t of SEED_TEMPLATES) db.prepare('INSERT OR IGNORE INTO message_templates (id,key,name,channel,category,subject,body,approved,created_at,updated_at) VALUES (?,?,?,?,?,?,?,0,?,?)').run(uuid(), t.key, t.name, 'email', t.category, t.subject, t.body, now, now);
}

export const varsIn = (text) => [...new Set([...String(text).matchAll(VAR_RE)].map((m) => m[1]))];
export const renderText = (text, ctx) => String(text).replace(VAR_RE, (_, k) => (ctx[k] ?? ''));
// Black-and-red email shell. All dynamic text is HTML-escaped.
export function emailHtml(subject, body) {
  const paras = esc(body).split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;line-height:1.6">${p.replace(/\n/g, '<br>')}</p>`).join('')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#E50914">$1</a>');
  return `<!doctype html><html><body style="margin:0;background:#050505;font-family:Georgia,serif;color:#fff"><div style="max-width:560px;margin:0 auto;padding:40px 24px"><div style="letter-spacing:.3em;font-size:12px;color:#E50914;border-bottom:1px solid #541017;padding-bottom:16px;margin-bottom:24px">TS252</div><h1 style="font-size:22px;font-weight:600;margin:0 0 20px">${esc(subject)}</h1><div style="font-size:15px;color:#e8e8e8">${paras}</div></div></body></html>`;
}

// Delivery adapters. Only the test provider exists: it records the message and delivers NOTHING.
// A real provider (e.g. Resend) would implement the same send() and be selected here once credentials are verified.
export const PROVIDERS = {
  email: { name: 'test_log', live: false, label: 'Test mode — messages are recorded, not delivered', send: () => ({ status: 'test_logged', provider_ref: `test-${newToken().slice(0, 8)}` }) },
  sms: null, whatsapp: null,
};

export function commsRoutes({ db, requireUser, audit, HttpError, trim, sendAsSystem }) {
  const bad = (m) => new HttpError(400, m);
  const nf = (w) => new HttpError(404, `${w} not found`);
  const limitUnsub = makeLimiter(20, 60_000);
  seedTemplates(db);

  const secret = (() => {
    const r = db.prepare("SELECT value_json FROM settings WHERE key='comms_secret'").get();
    if (r) return JSON.parse(r.value_json);
    const s = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT INTO settings VALUES ('comms_secret',?,?)").run(JSON.stringify(s), nowIso());
    return s;
  })();
  const sign = (gid) => `${gid}.${crypto.createHmac('sha256', secret).update(gid).digest('base64url')}`;
  const unsubGuest = (token) => { const [gid, mac] = String(token || '').split('.'); if (!gid || !mac) return null; const want = crypto.createHmac('sha256', secret).update(gid).digest('base64url'); return mac.length === want.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want)) ? gid : null; };

  const checkVars = (...texts) => { const bad_ = texts.flatMap(varsIn).filter((v) => !VARS.includes(v) && !SYSTEM_VARS.includes(v)); if (bad_.length) throw bad(`Unknown variable(s): ${[...new Set(bad_)].map((v) => `{{${v}}}`).join(', ')}. Allowed: ${VARS.map((v) => `{{${v}}}`).join(', ')}.`); };
  const SAMPLE = { guest_name: 'Sample Guest', reservation_date: '2030-06-14', reservation_time: '8:00 PM', party_size: '2', invitation_link: 'https://ts252.example/invite/SAMPLE', booking_reference: 'TS252-B-SAMPLE', available_credit: '$200.00', host_name: 'Sample Host' };

  const consentedWhere = "(SELECT granted FROM guest_consents c WHERE c.guest_id=g.id AND c.kind='marketing_email' ORDER BY c.at DESC, c.rowid DESC LIMIT 1)";
  const ctxFor = (g) => {
    const r = db.prepare(`SELECT * FROM reservations WHERE guest_id=? AND service_date>=? AND status IN (${ACTIVE.map((s) => `'${s}'`).join(',')}) ORDER BY service_date, start_min LIMIT 1`).get(g.id, nyToday());
    const credit = db.prepare("SELECT COALESCE(SUM(balance_cents),0) n FROM coins WHERE guest_id=? AND status IN ('issued','delivered','activated','partially_redeemed')").get(g.id).n;
    const ctx = { guest_name: g.full_name };
    if (r) Object.assign(ctx, { reservation_date: r.service_date, reservation_time: hh(r.start_min), party_size: String(r.party_size), booking_reference: r.reference, host_name: r.host || '' });
    if (credit > 0) ctx.available_credit = (credit / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
    return ctx;
  };
  const decide = (g, usedVars, channel) => {
    if (channel !== 'email') return `${channel} is not set up`;
    if (!g.email) return 'No email address';
    if (g.consent !== 1) return g.consent === 0 ? 'Unsubscribed or no marketing consent' : 'No marketing consent recorded';
    if (db.prepare("SELECT 1 FROM suppressions WHERE address=? AND channel='email'").get(g.email)) return 'Address is suppressed (bounce/complaint)';
    if (g.reg_status === 'unsubscribed' || g.reg_status === 'archived') return `Registration is ${g.reg_status}`;
    const ctx = ctxFor(g);
    const missing = usedVars.filter((v) => !SYSTEM_VARS.includes(v) && !ctx[v]);
    return missing.length ? `Missing ${missing.map((v) => `{{${v}}}`).join(', ')} for this guest` : null;
  };
  const audience = (f = {}) => {
    const w = ["r.status != 'archived'"], a = [];
    if (Array.isArray(f.statuses) && f.statuses.length) { w.push(`r.status IN (${f.statuses.map(() => '?').join(',')})`); a.push(...f.statuses.slice(0, 20)); }
    if (Array.isArray(f.sources) && f.sources.length) { w.push(`r.source IN (${f.sources.map(() => '?').join(',')})`); a.push(...f.sources.slice(0, 20).map(String)); }
    if (Array.isArray(f.categories) && f.categories.length) { w.push(`g.category IN (${f.categories.map(() => '?').join(',')})`); a.push(...f.categories.slice(0, 20)); }
    return db.prepare(`SELECT g.id, g.email, g.full_name, g.category, r.status reg_status, ${consentedWhere} consent FROM guests g JOIN registrations r ON r.guest_id=g.id WHERE ${w.join(' AND ')} ORDER BY g.created_at LIMIT 5001`).all(...a);
  };
  const cleanAudience = (f = {}) => ({ statuses: (f.statuses || []).map(String).slice(0, 20), sources: (f.sources || []).map(String).slice(0, 20), categories: (f.categories || []).map(String).slice(0, 20) });

  const logIns = (o) => { const id = uuid(), now = nowIso(); db.prepare('INSERT INTO communication_logs (id,campaign_id,guest_id,template_key,channel,to_address,subject,body,status,reason,provider,provider_ref,kind,at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, o.campaign_id ?? null, o.guest_id ?? null, o.template_key ?? null, o.channel, o.to_address ?? null, o.subject ?? null, o.body ?? null, o.status, o.reason ?? null, o.provider ?? null, o.provider_ref ?? null, o.kind || 'campaign', now, now); return id; };
  const footer = (gid) => `\n\n—\nYou are receiving this because you registered with TS252. Unsubscribe: {{__U__}}${gid ? '' : ''}`;

  // Core send. Caller must hold a write transaction.
  function sendCampaign(camp, user, baseUrl) {
    if (!['approved', 'scheduled'].includes(camp.status)) throw new ConflictError(`A ${camp.status.replace(/_/g, ' ')} campaign cannot be sent.`);
    const provider = PROVIDERS[camp.channel];
    if (!provider) throw new ConflictError(`${camp.channel} is not set up.`);
    const used = varsIn(camp.subject + ' ' + camp.body);
    const recipients = audience(JSON.parse(camp.audience_json));
    if (recipients.length > 5000) throw bad('Audience is larger than 5,000; narrow the filters.');
    let sent = 0, skipped = 0;
    for (const g of recipients) {
      const why = decide(g, used, camp.channel);
      if (why) { logIns({ campaign_id: camp.id, guest_id: g.id, channel: camp.channel, to_address: g.email, subject: camp.subject, status: 'skipped', reason: why, template_key: null }); skipped++; continue; }
      const ctx = ctxFor(g);
      const link = `${baseUrl}/unsubscribe?token=${encodeURIComponent(sign(g.id))}`;
      const subject = renderText(camp.subject, ctx), body = renderText(camp.body, ctx) + footer().replace('{{__U__}}', link);
      const res = provider.send({ to: g.email, subject, body });
      logIns({ campaign_id: camp.id, guest_id: g.id, channel: camp.channel, to_address: g.email, subject, body, status: res.status, provider: provider.name, provider_ref: res.provider_ref });
      sent++;
    }
    db.prepare("UPDATE communication_campaigns SET status='sent', sent_at=?, updated_at=? WHERE id=?").run(nowIso(), nowIso(), camp.id);
    audit(user, 'send_campaign', 'campaign', camp.id, 'ok', null, { recipients: recipients.length, recorded: sent, skipped, provider: provider.name, live: provider.live });
    return { recipients: recipients.length, recorded: sent, skipped, live: provider.live };
  }
  sendAsSystem.fn = (id) => tx(db, () => { const c = db.prepare("SELECT * FROM communication_campaigns WHERE id=? AND status='scheduled'").get(id); if (c) sendCampaign(c, null, process.env.PUBLIC_BASE_URL || 'http://127.0.0.1:5173'); });
  const base = (req) => process.env.PUBLIC_BASE_URL || `http://${req.headers.host}`;
  const campRow = (id) => { const c = db.prepare('SELECT * FROM communication_campaigns WHERE id=?').get(id); if (!c) throw nf('Campaign'); return c; };
  const counts = (id) => Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM communication_logs WHERE campaign_id=? GROUP BY status').all(id).map((r) => [r.status, r.n]));

  return {
    'GET /api/admin/comms/overview': ({ req }) => {
      requireUser(req, 'comms.view');
      const by = Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM communication_logs GROUP BY status").all().map((r) => [r.status, r.n]));
      return {
        channels: [
          { channel: 'email', provider: PROVIDERS.email.name, live: false, state: 'Test mode', note: PROVIDERS.email.label + '. Connect a provider (e.g. Resend) and verify a sending domain to go live.' },
          { channel: 'sms', provider: null, live: false, state: 'Setup required', note: 'No SMS provider connected, and no SMS consent is collected yet.' },
          { channel: 'whatsapp', provider: null, live: false, state: 'Setup required', note: 'WhatsApp Business is not connected.' },
          { channel: 'internal', provider: 'built-in', live: true, state: 'Active', note: 'Internal notifications appear in the bell.' }],
        logs: by,
        templates: { total: db.prepare('SELECT COUNT(*) n FROM message_templates').get().n, approved: db.prepare('SELECT COUNT(*) n FROM message_templates WHERE approved=1').get().n },
        consent: { granted: db.prepare(`SELECT COUNT(*) n FROM guests g WHERE ${consentedWhere}=1`).get().n, withdrawn: db.prepare(`SELECT COUNT(*) n FROM guests g WHERE ${consentedWhere}=0`).get().n, suppressed: db.prepare('SELECT COUNT(*) n FROM suppressions').get().n },
        variables: VARS,
      };
    },

    // ---- templates ----
    'GET /api/admin/comms/templates': ({ req }) => { requireUser(req, 'comms.view'); return { rows: db.prepare('SELECT * FROM message_templates ORDER BY category, name').all(), variables: VARS }; },
    'POST /api/admin/comms/templates': ({ req, body }) => {
      const u = requireUser(req, 'comms.edit');
      const key = trim(body.key, 40).toLowerCase().replace(/[^a-z0-9_]/g, '_'), name = trim(body.name, 80), text = trim(body.body, 5000);
      if (!key || !name || !text) throw bad('Key, name and body are required.');
      if (db.prepare('SELECT 1 FROM message_templates WHERE key=?').get(key)) throw new ConflictError('A template with that key exists.');
      checkVars(body.subject || '', text);
      const id = uuid(), now = nowIso();
      db.prepare('INSERT INTO message_templates (id,key,name,channel,category,subject,body,approved,created_at,updated_at) VALUES (?,?,?,?,?,?,?,0,?,?)').run(id, key, name, 'email', body.category === 'marketing' ? 'marketing' : 'transactional', trim(body.subject, 200), text, now, now);
      audit(u, 'create_template', 'template', id, 'ok'); return { id };
    },
    'PATCH /api/admin/comms/templates/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'comms.edit');
      const t = db.prepare('SELECT * FROM message_templates WHERE id=?').get(params.id); if (!t) throw nf('Template');
      const subject = body.subject !== undefined ? trim(body.subject, 200) : t.subject, text = body.body !== undefined ? trim(body.body, 5000) : t.body;
      if (!text) throw bad('Body is required.');
      checkVars(subject, text);
      const changed = subject !== t.subject || text !== t.body;
      db.prepare('UPDATE message_templates SET name=?, subject=?, body=?, category=?, approved=?, approved_by=?, approved_at=?, updated_at=? WHERE id=?').run(body.name !== undefined ? trim(body.name, 80) || t.name : t.name, subject, text, body.category === 'marketing' || body.category === 'transactional' ? body.category : t.category, changed ? 0 : t.approved, changed ? null : t.approved_by, changed ? null : t.approved_at, nowIso(), t.id);
      audit(u, 'edit_template', 'template', t.id, 'ok', { approved: t.approved }, { approved: changed ? 0 : t.approved });
      return { ok: true, approval_reset: changed && Boolean(t.approved) };
    },
    'POST /api/admin/comms/templates/:id/approve': ({ req, params }) => {
      const u = requireUser(req, 'comms.approve');
      const t = db.prepare('SELECT * FROM message_templates WHERE id=?').get(params.id); if (!t) throw nf('Template');
      db.prepare('UPDATE message_templates SET approved=1, approved_by=?, approved_at=?, updated_at=? WHERE id=?').run(u.id, nowIso(), nowIso(), t.id);
      audit(u, 'approve_template', 'template', t.id, 'ok'); return { ok: true };
    },
    'POST /api/admin/comms/preview': ({ req, body }) => {
      requireUser(req, 'comms.view');
      checkVars(body.subject || '', body.body || '');
      const ctx = { ...SAMPLE, unsubscribe_link: 'https://ts252.example/unsubscribe?token=SAMPLE' };
      const subject = renderText(body.subject || '', ctx), text = renderText(body.body || '', ctx) + (body.category === 'marketing' ? footer().replace('{{__U__}}', ctx.unsubscribe_link) : '');
      return { subject, text, html: emailHtml(subject, text), sample: true };
    },
    'POST /api/admin/comms/templates/:id/test': ({ req, params }) => {
      const u = requireUser(req, 'comms.edit');
      const t = db.prepare('SELECT * FROM message_templates WHERE id=?').get(params.id); if (!t) throw nf('Template');
      const p = PROVIDERS.email, subject = renderText(t.subject, SAMPLE), text = renderText(t.body, SAMPLE);
      const res = p.send({ to: u.email, subject, body: text });
      logIns({ channel: 'email', to_address: u.email, subject: `[TEST] ${subject}`, body: text, status: res.status, provider: p.name, provider_ref: res.provider_ref, template_key: t.key, kind: 'test' });
      audit(u, 'test_template', 'template', t.id, 'ok');
      return { ok: true, live: p.live, message: 'Recorded in the delivery log with sample data. Test mode: nothing was emailed.' };
    },

    // ---- campaigns ----
    'POST /api/admin/comms/audience-preview': ({ req, body }) => {
      requireUser(req, 'comms.view');
      const used = varsIn((body.subject || '') + ' ' + (body.body || ''));
      const rows = audience(cleanAudience(body.audience));
      const reasons = {}; let eligible = 0;
      for (const g of rows) { const w = decide(g, used, body.channel || 'email'); if (w) reasons[w.replace(/ for this guest$/, '')] = (reasons[w.replace(/ for this guest$/, '')] || 0) + 1; else eligible++; }
      return { total: rows.length, eligible, skipped: rows.length - eligible, reasons };
    },
    'GET /api/admin/comms/campaigns': ({ req }) => {
      requireUser(req, 'comms.view');
      return { rows: db.prepare('SELECT * FROM communication_campaigns ORDER BY created_at DESC LIMIT 200').all().map((c) => ({ ...c, audience: JSON.parse(c.audience_json), counts: counts(c.id) })) };
    },
    'POST /api/admin/comms/campaigns': ({ req, body }) => {
      const u = requireUser(req, 'comms.edit');
      const t = db.prepare('SELECT * FROM message_templates WHERE id=?').get(body.template_id); if (!t) throw bad('Choose a template.');
      if (t.category !== 'marketing') throw bad('Campaigns use marketing templates. Transactional templates are sent by triggers (not built yet).');
      const name = trim(body.name, 100); if (!name) throw bad('Name the campaign.');
      const id = uuid(), now = nowIso();
      db.prepare("INSERT INTO communication_campaigns (id,name,template_id,channel,subject,body,audience_json,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'draft',?,?,?)").run(id, name, t.id, 'email', t.subject, t.body, JSON.stringify(cleanAudience(body.audience)), u.id, now, now);
      audit(u, 'create_campaign', 'campaign', id, 'ok', null, { name, template: t.key }); return { id };
    },
    'GET /api/admin/comms/campaigns/:id': ({ req, params }) => {
      requireUser(req, 'comms.view');
      const c = campRow(params.id);
      return { campaign: { ...c, audience: JSON.parse(c.audience_json) }, counts: counts(c.id), template: db.prepare('SELECT key, approved FROM message_templates WHERE id=?').get(c.template_id) };
    },
    'PATCH /api/admin/comms/campaigns/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'comms.edit');
      const c = campRow(params.id); if (c.status !== 'draft') throw bad('Only draft campaigns can be edited. Withdraw approval by cancelling and creating a new one.');
      const subject = body.subject !== undefined ? trim(body.subject, 200) : c.subject, text = body.body !== undefined ? trim(body.body, 5000) : c.body;
      checkVars(subject, text);
      db.prepare('UPDATE communication_campaigns SET name=?, subject=?, body=?, audience_json=?, updated_at=? WHERE id=?').run(body.name !== undefined ? trim(body.name, 100) || c.name : c.name, subject, text, body.audience ? JSON.stringify(cleanAudience(body.audience)) : c.audience_json, nowIso(), c.id);
      audit(u, 'edit_campaign', 'campaign', c.id, 'ok'); return { ok: true };
    },
    'POST /api/admin/comms/campaigns/:id/submit': ({ req, params }) => {
      const u = requireUser(req, 'comms.edit');
      const c = campRow(params.id); if (c.status !== 'draft') throw bad('Only draft campaigns can be submitted.');
      db.prepare("UPDATE communication_campaigns SET status='pending_approval', updated_at=? WHERE id=?").run(nowIso(), c.id); audit(u, 'submit_campaign', 'campaign', c.id, 'ok'); return { ok: true };
    },
    'POST /api/admin/comms/campaigns/:id/approve': ({ req, params }) => {
      const u = requireUser(req, 'comms.approve');
      const c = campRow(params.id); if (c.status !== 'pending_approval') throw bad('Only campaigns awaiting approval can be approved.');
      const t = db.prepare('SELECT approved FROM message_templates WHERE id=?').get(c.template_id);
      if (!t?.approved) throw new ConflictError('Approve the template first: this campaign’s template has not been approved.');
      db.prepare("UPDATE communication_campaigns SET status='approved', approved_by=?, approved_at=?, updated_at=? WHERE id=?").run(u.id, nowIso(), nowIso(), c.id); audit(u, 'approve_campaign', 'campaign', c.id, 'ok'); return { ok: true };
    },
    'POST /api/admin/comms/campaigns/:id/schedule': ({ req, params, body }) => {
      const u = requireUser(req, 'comms.send');
      const c = campRow(params.id); if (!['approved', 'scheduled', 'paused'].includes(c.status)) throw bad('Approve the campaign before scheduling.');
      const at = new Date(body.scheduled_at); if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 30_000) throw bad('Choose a time in the future.');
      db.prepare("UPDATE communication_campaigns SET status='scheduled', scheduled_at=?, updated_at=? WHERE id=?").run(at.toISOString(), nowIso(), c.id); audit(u, 'schedule_campaign', 'campaign', c.id, 'ok', null, { at: at.toISOString() }); return { ok: true };
    },
    'POST /api/admin/comms/campaigns/:id/send': ({ req, params }) => {
      const u = requireUser(req, 'comms.send');
      return tx(db, () => ({ ok: true, ...sendCampaign(campRow(params.id), u, base(req)) }));
    },
    'POST /api/admin/comms/campaigns/:id/pause': ({ req, params }) => {
      const u = requireUser(req, 'comms.send'); const c = campRow(params.id); if (c.status !== 'scheduled') throw bad('Only scheduled campaigns can be paused.');
      db.prepare("UPDATE communication_campaigns SET status='paused', updated_at=? WHERE id=?").run(nowIso(), c.id); audit(u, 'pause_campaign', 'campaign', c.id, 'ok'); return { ok: true };
    },
    'POST /api/admin/comms/campaigns/:id/cancel': ({ req, params }) => {
      const u = requireUser(req, 'comms.edit'); const c = campRow(params.id); if (c.status === 'sent' || c.status === 'cancelled') throw bad('This campaign is already finished.');
      db.prepare("UPDATE communication_campaigns SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), c.id); audit(u, 'cancel_campaign', 'campaign', c.id, 'ok'); return { ok: true };
    },

    // ---- delivery log, bounces, suppressions, consent ----
    'GET /api/admin/comms/logs': ({ req, url }) => {
      requireUser(req, 'comms.view');
      const w = ['1=1'], a = [];
      const st = url.searchParams.get('status'); if (st) { w.push('status=?'); a.push(st); }
      const cid = url.searchParams.get('campaign_id'); if (cid) { w.push('campaign_id=?'); a.push(cid); }
      const q = trim(url.searchParams.get('q') || '', 80).replace(/[%_]/g, ''); if (q) { w.push('(to_address LIKE ? OR subject LIKE ?)'); a.push(`%${q}%`, `%${q}%`); }
      return { rows: db.prepare(`SELECT id,campaign_id,channel,to_address,subject,status,reason,provider,kind,at FROM communication_logs WHERE ${w.join(' AND ')} ORDER BY at DESC, rowid DESC LIMIT 300`).all(...a) };
    },
    'GET /api/admin/comms/logs/:id': ({ req, params }) => {
      requireUser(req, 'comms.view');
      const l = db.prepare('SELECT * FROM communication_logs WHERE id=?').get(params.id); if (!l) throw nf('Log entry');
      return { log: l, html: l.body ? emailHtml(l.subject || '', l.body) : null };
    },
    'POST /api/admin/comms/logs/:id/bounce': ({ req, params, body }) => {
      const u = requireUser(req, 'comms.suppress');
      tx(db, () => {
        const l = db.prepare('SELECT * FROM communication_logs WHERE id=?').get(params.id); if (!l) throw nf('Log entry');
        if (!l.to_address || !['test_logged', 'sent', 'delivered'].includes(l.status)) throw bad('Only recorded messages can be marked bounced.');
        db.prepare("UPDATE communication_logs SET status='bounced', reason=?, updated_at=? WHERE id=?").run(trim(body.reason, 200) || 'Marked bounced manually', nowIso(), l.id);
        db.prepare('INSERT OR IGNORE INTO suppressions VALUES (?,?,?,?,?,?)').run(uuid(), l.to_address, l.channel, 'bounce (manual)', u.id, nowIso());
        audit(u, 'mark_bounce', 'log', l.id, 'ok');
      });
      return { ok: true, note: 'Bounces are recorded by hand until a provider webhook is connected.' };
    },
    'GET /api/admin/comms/suppressions': ({ req }) => {
      requireUser(req, 'comms.view');
      return { suppressions: db.prepare('SELECT * FROM suppressions ORDER BY at DESC LIMIT 500').all(),
        unsubscribed: db.prepare(`SELECT g.id, g.full_name, g.email, (SELECT at FROM guest_consents c WHERE c.guest_id=g.id AND c.kind='marketing_email' ORDER BY c.at DESC, c.rowid DESC LIMIT 1) at, (SELECT source FROM guest_consents c WHERE c.guest_id=g.id AND c.kind='marketing_email' ORDER BY c.at DESC, c.rowid DESC LIMIT 1) source FROM guests g WHERE ${consentedWhere}=0 ORDER BY at DESC LIMIT 500`).all() };
    },
    'POST /api/admin/comms/suppressions': ({ req, body }) => {
      const u = requireUser(req, 'comms.suppress');
      const address = trim(body.address, 254).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) throw bad('Enter a valid email address.');
      db.prepare('INSERT OR IGNORE INTO suppressions VALUES (?,?,?,?,?,?)').run(uuid(), address, 'email', trim(body.reason, 100) || 'manual', u.id, nowIso()); audit(u, 'add_suppression', 'suppression', null, 'ok'); return { ok: true };
    },
    'POST /api/admin/comms/suppressions/:id/remove': ({ req, params }) => {
      const u = requireUser(req, 'comms.suppress');
      if (!db.prepare('DELETE FROM suppressions WHERE id=?').run(params.id).changes) throw nf('Suppression'); audit(u, 'remove_suppression', 'suppression', params.id, 'ok'); return { ok: true };
    },

    // ---- internal notifications ----
    'GET /api/admin/notifications': ({ req }) => {
      requireUser(req);
      return { rows: db.prepare('SELECT * FROM notifications ORDER BY at DESC, rowid DESC LIMIT 20').all(), unread: db.prepare('SELECT COUNT(*) n FROM notifications WHERE read_at IS NULL').get().n };
    },
    'POST /api/admin/notifications/read': ({ req }) => { requireUser(req); db.prepare('UPDATE notifications SET read_at=? WHERE read_at IS NULL').run(nowIso()); return { ok: true }; },

    // ---- public unsubscribe (one click on a confirm button; GET never changes anything) ----
    'POST /api/public/unsubscribe': ({ req, body }) => {
      if (!limitUnsub(String(req.socket?.remoteAddress))) throw new HttpError(429, 'Too many attempts. Please wait a minute.');
      const gid = unsubGuest(body.token);
      if (!gid || !db.prepare('SELECT 1 FROM guests WHERE id=?').get(gid)) throw bad('This unsubscribe link is not valid.');
      tx(db, () => {
        db.prepare('INSERT INTO guest_consents VALUES (?,?,?,?,?,?)').run(uuid(), gid, 'marketing_email', 0, 'unsubscribe_link', nowIso());
        db.prepare("UPDATE registrations SET status='unsubscribed', updated_at=? WHERE guest_id=? AND status NOT IN ('archived','unsubscribed')").run(nowIso(), gid);
        db.prepare('INSERT INTO audit_logs VALUES (?,?,?,?,?,?,?,?,?,?)').run(uuid(), nowIso(), null, 'public', 'unsubscribe', 'guest', gid, 'ok', null, null);
      });
      return { ok: true };
    },
  };
}
