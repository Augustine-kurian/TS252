// Development-only demo environment. Fictional data, separate database, random passwords.
//   node scripts/demo.mjs seed      create or regenerate (new passwords)
//   node scripts/demo.mjs disable   switch off every demo account and sign them out
//   node scripts/demo.mjs remove    delete the demo database, uploads and credentials file
import fs from 'node:fs';
import crypto from 'node:crypto';
import { openDb, tx } from '../server/db.js';
import { hashPassword, uuid, nowIso, sha256 } from '../server/security.js';
import { nyToday, putSetting } from '../server/core.js';
import { applyLedger } from '../server/shared.js';

const DB = process.env.TS252_DEMO_DB || 'data/ts252-demo.db', CREDS = process.env.TS252_DEMO_CREDS || 'TS252-DEMO-LOGINS.txt', BASE = 'http://127.0.0.1:5173';
if (process.env.NODE_ENV === 'production') { console.error('Demo accounts are never created in production.'); process.exit(1); }
const cmd = process.argv[2] || 'seed';
const wipe = () => ['', '-wal', '-shm'].forEach((x) => fs.rmSync(DB + x, { force: true }));

if (cmd === 'remove') { wipe(); fs.rmSync('data/demo-media', { recursive: true, force: true }); fs.rmSync(CREDS, { force: true }); console.log('Demo database, demo uploads and credentials file removed.'); process.exit(0); }
if (cmd === 'disable') {
  const db = openDb(DB);
  db.exec('UPDATE users SET active=0 WHERE is_demo=1; UPDATE member_accounts SET active=0 WHERE is_demo=1; DELETE FROM sessions; DELETE FROM member_sessions;');
  console.log('All demo accounts disabled. Run "seed" to recreate them.'); process.exit(0);
}
if (cmd !== 'seed') { console.error('Use: seed | disable | remove'); process.exit(1); }

wipe();
const db = openDb(DB);
const now = nowIso(), today = nyToday();
const ins = (table, row) => { const k = Object.keys(row); db.prepare(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map((x) => row[x])); return row.id; };
const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();
const dateIn = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400_000).toISOString().slice(0, 10);
const thisMonth = (d) => { const t = daysAgo(d); return t.slice(0, 7) === now.slice(0, 7) ? t : now; };
const pick = (a, i) => a[i % a.length];
const FIRST = ['Anil', 'Maya', 'Joseph', 'Nisha', 'Rahul', 'Teresa', 'Vivek', 'Leela', 'Kiran', 'Anita', 'George', 'Meera', 'Sanjay', 'Priya', 'Thomas', 'Divya', 'Manoj', 'Sneha', 'Ajay', 'Reena'];
const LAST = ['Nair', 'Menon', 'Kurian', 'Pillai', 'Mathew', 'Varma', 'Chacko', 'Iyer', 'George', 'Das', 'Rao', 'Paul', 'Kumar'];
const fake = (i) => `${pick(FIRST, i)} ${pick(LAST, Math.floor(i / 20) + i)}`;
const PLACES = ['Times Square', 'Penn Station', 'Broadway', 'Corporate Offices', 'Hotels', 'Residential', 'Street Team', 'Influencers'];
const password = () => `Demo-${crypto.randomBytes(9).toString('base64url')}`;
const creds = [];

const guest = (email, name, extra = {}) => ins('guests', { id: uuid(), email, full_name: name, category: 'public', created_at: daysAgo(30), updated_at: now, ...extra });
function staff(email, name, role) {
  const pw = password(), id = uuid();
  ins('users', { id, email, name, password_hash: hashPassword(pw), role_id: role, active: 1, is_demo: 1, created_at: now, updated_at: now });
  creds.push({ email, pw, name });
  return id;
}
function member(email, name, extra = {}, account = {}) {
  const gid = guest(email, name, extra), id = uuid(), pw = password();
  ins('member_accounts', { id, guest_id: gid, email, password_hash: hashPassword(pw), verified: 1, is_demo: 1, created_at: daysAgo(30), ...account });
  creds.push({ email, pw, name });
  return { id, gid, name, email };
}

tx(db, () => {
  // ----- staff -----
  const S = {
    admin: staff('admin@ts252.test', 'Demo Super Admin', 'super_admin'), owner: staff('owner@ts252.test', 'Demo Owner', 'owner'),
    sales: staff('sales@ts252.test', 'Michael Varghese', 'salesperson'), waiter: staff('waiter@ts252.test', 'Arun Joseph', 'waiter'),
    concierge: staff('concierge@ts252.test', 'Demo Concierge', 'concierge'), host: staff('host@ts252.test', 'Demo Experience Host', 'experience_host'),
    marketing: staff('marketing@ts252.test', 'Demo Marketing Manager', 'marketing_manager'), finance: staff('finance@ts252.test', 'Demo Finance Manager', 'finance_manager'),
    kitchen: staff('kitchen@ts252.test', 'Demo Kitchen', 'kitchen'),
  };

  // ----- named customers -----
  const vip = member('vip@ts252.test', 'Alexander Joseph', { category: 'vip', customer_code: 'MEM-VIP-001' });
  const corpAdmin = member('corporate@ts252.test', 'Anjali Fernandes', { category: 'corporate', customer_code: 'MEM-CORP-ADM' });
  const daniel = member('employee@ts252.test', 'Daniel Mathew', { category: 'corporate', customer_code: 'TOD-M-000003' });
  const sarah = member('member@ts252.test', 'Sarah Thomas', { customer_code: 'PUB-0001' });
  const expired = member('expired@ts252.test', 'Elena Expired-Invite', { customer_code: 'PUB-0002' });
  const waitl = member('waitlist@ts252.test', 'Wes Waitlisted', { customer_code: 'PUB-0003' });
  const redeemed = member('redeemed@ts252.test', 'Rita Redeemed', { category: 'corporate', customer_code: 'TOD-M-000001' });
  const suspended = member('suspended@ts252.test', 'Sam Suspended', { category: 'vip' });
  const cancelled = member('cancelled@ts252.test', 'Cara Cancelled', { customer_code: 'PUB-0004' });
  const failed = member('failed@ts252.test', 'Farid Failed-Payment', { customer_code: 'PUB-0005' });
  const pending = member('pending@ts252.test', 'Pia Pending-Approval', { customer_code: 'PUB-0006' }, { verified: 0 });

  // ----- 3,284 registrations in total -----
  const named = [sarah, expired, waitl, cancelled, failed, pending];
  const sources = ['direct', 'instagram', 'qr', 'times-square', 'hotel', 'influencer', 'office'];
  for (let i = 0; i < 3284; i++) {
    const gid = named[i]?.gid || guest(`demo.guest${i}@example.invalid`, fake(i), { created_at: daysAgo(i % 45) });
    const status = named[i] === sarah ? 'invited' : named[i] === waitl ? 'waitlisted' : named[i] === pending ? 'pending_approval' : pick(['new', 'new', 'verified', 'interested', 'new'], i);
    ins('registrations', { id: uuid(), reference: `TS252-R-D${String(i).padStart(5, '0')}`, guest_id: gid, status, source: pick(sources, i), campaign: i % 3 ? null : PLACES[(i / 3) % 8].toLowerCase().replace(/ /g, '-').replace(/^/, 'demo-'), qr_ref: i % 3 ? null : `TSQ-DEMO${(i / 3) % 8}`, created_at: daysAgo(i % 45), updated_at: now });
  }

  // ----- invitations and waiting list -----
  const invite = (m, status, extra = {}) => ins('invitations', { id: uuid(), guest_id: m.gid, status, token_hash: sha256(uuid()), party_size_allowed: 2, expires_at: daysAgo(-14), issued_by: S.admin, issued_at: daysAgo(10), ...extra });
  invite(sarah, 'accepted', { accepted_at: daysAgo(8) });
  invite(expired, 'expired', { expires_at: daysAgo(3) });
  const wl = (m, status) => ins('waitlist_entries', { id: uuid(), reference: `WL-D-${m.gid.slice(0, 6)}`, guest_id: m.gid, status, party_size: 2, created_at: daysAgo(5), updated_at: now });
  wl(waitl, 'pending'); wl(pending, 'pending');

  // ----- 150 coins, 12 companies, 42 VIPs -----
  ins('coin_batches', { id: 'batch-demo', batch_no: 'B-DEMO', quantity: 150, coin_type: 'corporate', created_at: daysAgo(60) });
  const coin = (serial, extra, face = 0, redeem = 0) => {
    const id = uuid();
    ins('coins', { id, serial, batch_id: 'batch-demo', status: 'in_stock', created_at: daysAgo(60), updated_at: now, ...extra });
    let balance = 0;
    if (face) balance = applyLedger(db, { id, balance_cents: 0 }, S.admin, 'credit_added', face, { note: 'Demo package value' });
    if (redeem) applyLedger(db, { id, balance_cents: balance }, S.waiter, 'redeemed', -redeem, { note: 'Demo past visit' });
    db.prepare('UPDATE coins SET face_value_cents=? WHERE id=?').run(face, id);
    return id;
  };
  const membership = (m, n, status, coinId, extra = {}) => ins('memberships', { id: uuid(), membership_no: `VIP-${String(n).padStart(4, '0')}`, guest_id: m.gid, status, coin_id: coinId, guest_allowance: 3, privileges: JSON.stringify(['priority_booking']), activation_date: daysAgo(40), created_at: daysAgo(50), updated_at: now, ...extra });
  for (let n = 1; n <= 42; n++) {
    const who = n === 1 ? vip : n === 42 ? suspended : { gid: guest(`demo.vip${n}@example.invalid`, fake(n * 7), { category: 'vip' }) };
    const status = who === suspended ? 'suspended' : 'active';
    const c = coin(`TS252-VIP-${String(n).padStart(3, '0')}`, { coin_type: 'vip', status: status === 'active' ? 'activated' : 'blocked', guest_id: who.gid, activated_at: daysAgo(40), issued_at: daysAgo(45) });
    membership(who, n, status, c);
  }

  ins('corporate_packages', { id: 'pkg-10', name: 'DEMO Ten-coin package', coins_qty: 10, face_value_cents: 20000, price_cents: 200000, validity_days: 365, active: 1, created_at: daysAgo(60) });
  ins('corporate_packages', { id: 'pkg-25', name: 'DEMO Twenty-five-coin package', coins_qty: 25, face_value_cents: 20000, price_cents: 500000, validity_days: 365, active: 1, created_at: daysAgo(60) });
  const companies = ['Hudson Crest Group', 'Demo Harbor Partners', 'Demo Malabar Labs', 'Demo Atlas Legal', 'Demo Quay Studios', 'Demo Banyan Capital', 'Demo Monsoon Media', 'Demo Cardamom Health', 'Demo Pepper Freight', 'Demo Teak Design', 'Demo Lagoon Hotels', 'Demo Spice Route Bank'];
  const corpIds = companies.map((name, i) => ins('corporate_accounts', { id: uuid(), corp_no: `CORP-${String(i + 1).padStart(3, '0')}`, org_code: i ? `D${String(i).padStart(2, '0')}` : 'HCG', name, industry: 'Demonstration', contact_name: i ? fake(i * 11) : corpAdmin.name, contact_email: i ? `demo.contact${i}@example.invalid` : corpAdmin.email, billing_address: 'Fictional address, New York', sales_user_id: i < 8 ? S.sales : null, created_at: daysAgo(90 - i), updated_at: now }));
  ins('corporate_admins', { member_id: corpAdmin.id, corporate_id: corpIds[0], created_at: now });

  let orderNo = 0;
  const order = (corp, price, coins, status, paidDaysAgo, sales = true) => {
    const id = uuid(); orderNo++;
    ins('corporate_orders', { id, order_no: `ORD-${String(orderNo).padStart(4, '0')}`, corporate_id: corp, package_name: coins === 10 ? 'DEMO Ten-coin package' : 'DEMO package', coins_qty: coins, face_value_cents: 20000, price_cents: price, status, invoice_no: status === 'draft' ? null : `INV-DEMO-${String(orderNo).padStart(4, '0')}`, allocated: status === 'paid' ? 1 : 0, sales_user_id: sales ? S.sales : null, created_at: daysAgo(20), updated_at: now });
    if (status === 'paid') ins('corporate_payments', { id: uuid(), order_id: id, amount_cents: price, method: 'sandbox', user_id: S.finance, at: thisMonth(paidDaysAgo) });
    return id;
  };
  // Hudson: $2,000 of coins, 6 assigned, $400 redeemed, $1,600 remaining.
  const hudsonOrder = order(corpIds[0], 200000, 10, 'paid', 6);
  const hudsonCoins = {};
  const hold = { 1: [redeemed, 'fully_redeemed', 20000], 2: [null, 'fully_redeemed', 20000], 3: [daniel, 'activated', 0], 4: [null, 'issued', 0], 5: [null, 'activated', 0], 6: [null, 'issued', 0] };
  for (let n = 1; n <= 10; n++) {
    const h = hold[n]; const who = h ? h[0] || { gid: guest(`demo.hcg${n}@example.invalid`, fake(n * 13), { category: 'corporate' }) } : null;
    hudsonCoins[n] = coin(`TS252-CORP-${String(n).padStart(3, '0')}`, { coin_type: 'corporate', corporate_id: corpIds[0], order_id: hudsonOrder, status: h ? h[1] : 'reserved', guest_id: who?.gid ?? null, expires_at: dateIn(300), activated_at: h && h[1] !== 'issued' ? daysAgo(5) : null, issued_at: h ? daysAgo(7) : null }, 20000, h ? h[2] : 0);
  }
  // Seven more assigned accounts bring this month's achieved sales to exactly $12,000.
  [200000, 200000, 200000, 100000, 100000, 100000, 100000].forEach((price, i) => order(corpIds[i + 1], price, price / 20000, 'paid', 3 + i));
  order(corpIds[1], 200000, 10, 'invoiced', 0);
  let serial = 11;
  for (let i = 1; i <= 7; i++) for (let k = 0; k < (i <= 3 ? 10 : 5); k++) coin(`TS252-CORP-${String(serial++).padStart(3, '0')}`, { coin_type: 'corporate', corporate_id: corpIds[i], status: 'reserved', expires_at: dateIn(300) }, 20000);
  for (let n = 1; 42 + (serial - 1) + n <= 150; n++) coin(`TS252-STK-${String(n).padStart(3, '0')}`, {});

  // ----- tables, venue, booking times, site switches -----
  const tables = Array.from({ length: 10 }, (_, i) => ins('seating_tables', { id: uuid(), label: `T${String(i + 1).padStart(2, '0')}`, seats: 4, zone: i < 5 ? 'Window' : 'Bar', active: 1, created_at: now, waiter_id: i < 3 ? S.waiter : null }));
  ins('booking_segments', { id: 'seg-demo', name: 'DEMO evening seating', categories: JSON.stringify(['general_public', 'individual', 'corporate', 'institutional']), days: JSON.stringify([0, 1, 2, 3, 4, 5, 6]), start_min: 17 * 60, last_start_min: 22 * 60, step_min: 60, duration_min: 90, seats: 40, max_guests: 8, waitlist_enabled: 1, active: 1, created_at: now, updated_at: now });
  const site = { mode: 'pre_launch', flags: { registration: true, voice_challenge: true, alternative_entry: true, public_booking: true, vip_booking: true, corporate_booking: true, invitation_request: true, walk_in_requests: true, menu_visibility: false, location_visibility: false, launch_countdown: false, maintenance: false }, closed_message: '' };
  putSetting(db, 'site_control_published', site); putSetting(db, 'site_control_draft', site);
  putSetting(db, 'reservation_fee', { enabled: true, cents: 2000 });   // sandbox only; off in the real database

  // ----- today's 24 expected guests: 4 VIP, 8 corporate, 12 public -----
  let res = 0;
  const book = (o) => {
    res++;
    return ins('reservations', { id: uuid(), reference: `TOD-RES-D${String(res).padStart(4, '0')}`, pool: 'public', category: 'public', customer_category: 'general_public', source: 'online', service_date: today, duration_min: 90, status: 'confirmed', confirm_code: crypto.randomBytes(4).toString('hex').toUpperCase(), segment_id: 'seg-demo', created_at: daysAgo(3), updated_at: now, payment_status: 'none', ...o });
  };
  const forM = (m) => ({ guest_id: m.gid, guest_name: m.name, email: m.email, account_id: m.id });
  const anon = (i) => { const name = fake(100 + i); return { guest_id: guest(`demo.today${i}@example.invalid`, name), guest_name: name }; };
  const seatedAt = (i, h) => ({ status: 'seated', table_id: tables[i], table_label: `T0${i + 1}`, start_min: h * 60, arrived_at: daysAgo(0.03) });
  const vipRes = { pool: 'vip_corporate', customer_category: 'individual', category: 'vip' };
  const corpRes = (i) => ({ pool: 'vip_corporate', customer_category: 'corporate', category: 'corporate', org_id: corpIds[i] });
  book({ ...forM(vip), ...vipRes, party_size: 2, start_min: 20 * 60 });
  const vip2 = { gid: db.prepare("SELECT guest_id g FROM memberships WHERE membership_no='VIP-0002'").get().g };
  const r1 = book({ guest_id: vip2.gid, guest_name: db.prepare('SELECT full_name n FROM guests WHERE id=?').get(vip2.gid).n, ...vipRes, party_size: 2, ...seatedAt(0, 17) });
  const r2 = book({ ...anon(1), ...corpRes(1), party_size: 4, ...seatedAt(1, 17) });
  const r3 = book({ ...anon(2), party_size: 2, ...seatedAt(2, 18) });
  book({ ...anon(3), ...corpRes(2), party_size: 2, start_min: 19 * 60 }); book({ ...anon(4), ...corpRes(3), party_size: 2, start_min: 21 * 60 });
  book({ ...anon(5), party_size: 2, start_min: 19 * 60, status: 'arrived', arrived_at: daysAgo(0.007) });
  book({ ...anon(6), party_size: 3, start_min: 19 * 60 }); book({ ...anon(7), party_size: 3, start_min: 20 * 60 }); book({ ...anon(8), party_size: 2, start_min: 21 * 60 });

  // ----- history and fixtures -----
  book({ ...forM(sarah), party_size: 2, start_min: 19 * 60, service_date: dateIn(-20), status: 'completed' });
  book({ ...forM(cancelled), party_size: 2, start_min: 19 * 60, service_date: dateIn(4), status: 'cancelled' });
  const unpaid = book({ ...forM(failed), party_size: 2, start_min: 18 * 60, service_date: dateIn(5), status: 'awaiting_payment' });
  ins('payments', { id: uuid(), receipt_no: 'RCPT-00001', kind: 'reservation_fee', amount_cents: 2000, status: 'failed', mode: 'sandbox', method: 'sandbox_card', guest_id: failed.gid, reservation_id: unpaid, user_id: failed.id, at: now });

  // ----- menu -----
  const cats = ['Toddy', 'Signature Beverages', 'Kerala Starters', 'Seafood', 'Vegetarian', 'Non-Vegetarian', 'Main Course', 'Accompaniments', 'Desserts', 'Non-Alcoholic Beverages', 'Special Menu'];
  const items = { Toddy: [['Demo Fresh Toddy', 1400]], 'Signature Beverages': [['Demo House Cooler', 1600]], 'Kerala Starters': [['Demo Kappa and Chammanthi', 1200], ['Demo Parippu Vada', 900]], Seafood: [['Demo Karimeen Pollichathu', 3200], ['Demo Prawn Roast', 2600]], Vegetarian: [['Demo Avial', 1500]], 'Non-Vegetarian': [['Demo Beef Fry', 2200], ['Demo Duck Roast', 2800]], 'Main Course': [['Demo Appam and Stew', 2000]], Accompaniments: [['Demo Porotta', 500]], Desserts: [['Demo Ada Pradhaman', 1100]], 'Non-Alcoholic Beverages': [['Demo Sulaimani Tea', 500], ['Demo Tender Coconut', 800]], 'Special Menu': [] };
  const itemIds = {};
  cats.forEach((name, i) => {
    const c = ins('menu_categories', { id: uuid(), name, position: i, station: /Toddy|Beverage/.test(name) ? 'Bar' : 'Kitchen' });
    for (const [n, price] of items[name]) itemIds[n] = ins('menu_items', { id: uuid(), category_id: c, name: n, description: 'Demonstration item and price only.', price_cents: price, modifiers: JSON.stringify(/Toddy|Beverage|Cooler|Tea|Coconut/.test(n) ? ['Less sweet', 'No ice'] : ['Less spicy', 'Extra spicy']), published: 1, created_at: now, updated_at: now });
  });

  // ----- three active orders and two service requests on Arun's tables -----
  [[tables[0], r1, 'sent', ['Demo Fresh Toddy', 'Demo Kappa and Chammanthi']], [tables[1], r2, 'preparing', ['Demo Prawn Roast', 'Demo Porotta']], [tables[2], r3, 'ready', ['Demo Appam and Stew']]].forEach(([t, r, status, names], i) => {
    const o = ins('orders', { id: uuid(), order_no: `K-D${i + 1}`, table_id: t, reservation_id: r, waiter_id: S.waiter, created_at: now, updated_at: now });
    for (const n of names) { const it = db.prepare('SELECT price_cents FROM menu_items WHERE id=?').get(itemIds[n]); ins('order_items', { id: uuid(), order_id: o, item_id: itemIds[n], name: n, price_cents: it.price_cents, qty: 2, station: /Toddy/.test(n) ? 'Bar' : 'Kitchen', status, sent_at: daysAgo(0.008) }); }
  });
  ins('service_requests', { id: uuid(), table_id: tables[0], body: 'Water, please', created_at: now });
  ins('service_requests', { id: uuid(), table_id: tables[2], body: 'Extra plate', created_at: now });

  // ----- sales: 18 active leads for Michael -----
  const stages = ['new', 'contacted', 'meeting', 'interested', 'proposal', 'negotiation', 'awaiting_payment', 'later'];
  for (let i = 0; i < 18; i++) ins('sales_leads', { id: uuid(), lead_no: `LEAD-${String(i + 1).padStart(4, '0')}`, company: `Demo Prospect ${i + 1}`, contact: fake(i * 17), email: `demo.lead${i}@example.invalid`, source: pick(['referral', 'event', 'website'], i), value_cents: 100000 * (1 + (i % 5)), owner_id: S.sales, stage: pick(stages, i), next_follow_up: dateIn(i % 12), created_at: daysAgo(i), updated_at: daysAgo(i) });
  ins('sales_targets', { user_id: S.sales, month: now.slice(0, 7), target_cents: 2000000, commission_bps: 500, incentive_cents: 0 });   // demo rate only

  // ----- marketing: 8 campaigns with tracked codes, visits and voice events -----
  PLACES.forEach((place, i) => {
    const slug = `demo-${place.toLowerCase().replace(/ /g, '-')}`;
    const c = ins('marketing_campaigns', { id: uuid(), name: `DEMO ${place}`, slug, channel: 'other', status: 'active', budget_cents: 50000 * (i + 1), created_by: S.marketing, created_at: daysAgo(30), updated_at: now });
    const l = ins('tracking_links', { id: uuid(), campaign_id: c, code: `TSQ-DEMO${i}`, label: place, location: place, utm_source: slug, utm_medium: 'qr', created_at: daysAgo(30), updated_at: now });
    for (let k = 0; k < 10 + i * 7; k++) ins('link_scans', { id: uuid(), link_id: l, at: daysAgo(k % 20), outcome: 'redirected', device: 'mobile' });
  });
  for (let i = 0; i < 400; i++) {
    const sid = uuid();
    ins('website_sessions', { id: sid, started_at: daysAgo(i % 28), landing_path: '/', source: pick(sources, i), device: i % 3 ? 'mobile' : 'desktop' });
    if (i % 3 === 0) ins('analytics_events', { id: uuid(), session_id: sid, at: daysAgo(i % 28), name: pick(['voice_started', 'voice_success', 'alt_entry'], i / 3), path: '/' });
  }

  ins('events', { id: uuid(), title: 'DEMO Members evening', event_date: dateIn(21), details: 'Fictional event for testing.', created_at: now });

  const role = (label, email, about) => ({ label, email, about });
  putSetting(db, 'demo_roles', [
    role('Super Admin', 'admin@ts252.test', 'Everything: users, content, operations and settings.'), role('Owner', 'owner@ts252.test', 'Business summary and approvals.'),
    role('VIP Member', 'vip@ts252.test', 'Private membership portal.'), role('Corporate Administrator', 'corporate@ts252.test', 'Company packages and coins.'),
    role('Corporate Member', 'employee@ts252.test', 'A gifted $200 experience.'), role('Public Member', 'member@ts252.test', 'Invitation and booking journey.'),
    role('Salesperson', 'sales@ts252.test', 'Leads, pipeline and targets.'), role('Waiter', 'waiter@ts252.test', 'Tables, orders and bills.'),
    role('Concierge', 'concierge@ts252.test', 'Arrivals and check-in.'), role('Experience Host', 'host@ts252.test', 'Five-chapter journey control.'),
    role('Marketing Manager', 'marketing@ts252.test', 'Campaigns, QR codes and audience.'), role('Finance Manager', 'finance@ts252.test', 'Invoices, ledger and approvals.'),
    role('Kitchen', 'kitchen@ts252.test', 'Food and drink tickets.'),
  ]);
});

const ROWS = {
  'admin@ts252.test': ['Super Admin', '/admin/dashboard', 'Manage users, approve invitations, publish the loading video', 'All permissions'],
  'owner@ts252.test': ['Owner / Management', '/management/dashboard', 'Review figures; approve discounts and refunds', 'Analytics, approvals, menu, website'],
  'vip@ts252.test': ['VIP Member', '/vip/dashboard', 'Priority booking and arrival QR (upcoming booking for 2 today)', 'Own membership only'],
  'corporate@ts252.test': ['Corporate Administrator', '/corporate/dashboard', 'Assign one of 4 unused Hudson Crest coins', 'Hudson Crest Group only'],
  'employee@ts252.test': ['Corporate Member', '/corporate-member/dashboard', 'Book, arrive, dine, apply the $200 credit', 'Own coin only'],
  'member@ts252.test': ['Public Member', '/member/dashboard', 'Invitation approved: book and pay the $20 sandbox fee', 'Own records only'],
  'sales@ts252.test': ['Salesperson', '/sales/dashboard', 'Move a lead, quote, close, request invoice', 'Assigned accounts and own leads'],
  'waiter@ts252.test': ['Waiter', '/waiter/dashboard', 'Serve T01–T03, take an order, settle a bill', 'Floor service only'],
  'concierge@ts252.test': ['Concierge / Hostess', '/concierge/dashboard', "Check in today's arrivals and seat them", 'Reception only'],
  'host@ts252.test': ['Experience Host', '/host/dashboard', 'Create a batch and run the journey', 'Journey only'],
  'marketing@ts252.test': ['Marketing Manager', '/marketing/dashboard', 'Create a QR campaign; manage the loading video', 'Marketing and media'],
  'finance@ts252.test': ['Finance Manager', '/finance/dashboard', 'Record the pending invoice payment; request a refund', 'Finance only'],
  'kitchen@ts252.test': ['Kitchen', '/kitchen/dashboard', 'Accept, prepare and mark tickets ready', 'Tickets only'],
  'expired@ts252.test': ['Fixture: expired invitation', '/member/dashboard', 'Invitation has lapsed', 'Own records only'],
  'waitlist@ts252.test': ['Fixture: waitlisted', '/member/dashboard', 'On the waiting list', 'Own records only'],
  'redeemed@ts252.test': ['Fixture: fully redeemed coin', '/corporate-member/dashboard', 'Balance is zero', 'Own coin only'],
  'suspended@ts252.test': ['Fixture: suspended VIP', '/vip/dashboard', 'Membership suspended', 'Own records only'],
  'cancelled@ts252.test': ['Fixture: cancelled reservation', '/member/dashboard', 'Cancelled booking', 'Own records only'],
  'failed@ts252.test': ['Fixture: failed payment', '/member/dashboard', 'Retry the sandbox payment', 'Own records only'],
  'pending@ts252.test': ['Fixture: awaiting approval', '/member/dashboard', 'Unverified account awaiting approval', 'Own records only'],
};
const text = ['TS252 — DEMO CREDENTIALS (development only)', `Generated ${now}. These work only when the site runs in demo mode (./start-demo.sh) on ${DB}.`, 'Do not share or commit this file. Regenerate: node scripts/demo.mjs seed   Remove: node scripts/demo.mjs remove', '',
  ...creds.sort((a, b) => Object.keys(ROWS).indexOf(a.email) - Object.keys(ROWS).indexOf(b.email)).map((c) => { const [role, path, scenario, perms] = ROWS[c.email]; return [`ROLE:               ${role}`, `Username:           ${c.email}`, `Temporary password: ${c.pw}`, `Login URL:          ${BASE}/login?email=${encodeURIComponent(c.email)}`, `Dashboard URL:      ${BASE}${path}`, `Test scenario:      ${scenario}`, `Permissions:        ${perms}`, ''].join('\n'); })].join('\n');
fs.rmSync(CREDS, { force: true });
fs.writeFileSync(CREDS, text, { mode: 0o600 });
const count = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
console.log(`Demo ready: ${count('registrations')} registrations, ${count('memberships')} VIPs, ${count('corporate_accounts')} companies, ${count('coins')} coins, ${creds.length} accounts.`);
console.log(`Credentials written to ${CREDS} (owner-readable only). Passwords are not printed.`);
