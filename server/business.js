// Sales, finance approvals, management analytics, marketing summary, user management, and request handling.
import { tx } from './db.js';
import { uuid, nowIso, hashPassword, newToken, can, ROLES } from './security.js';
import { nyToday, hhmm, venueTools } from './core.js';
import { issueReset, customerRole, CUSTOMER_LABELS } from './auth.js';
import { printable } from './portal.js';
import { notify, list, one, sum, applyLedger, coinEvent, nextNo, monthStart, isDemo } from './shared.js';

export const STAGES = ['new', 'contacted', 'meeting', 'interested', 'proposal', 'negotiation', 'awaiting_payment', 'won', 'lost', 'later'];
const usd = (c) => `$${(c / 100).toFixed(2)}`;
const ago = (days) => new Date(Date.now() - days * 86400_000).toISOString();

// A commission exists only where management configured a rate for that person and month.
export function accrueCommissions(db) {
  for (const o of list(db, "SELECT o.id, o.price_cents, o.sales_user_id, substr((SELECT MAX(at) FROM corporate_payments p WHERE p.order_id=o.id),1,7) month FROM corporate_orders o WHERE o.status='paid' AND o.sales_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commissions c WHERE c.order_id=o.id)")) {
    const t = one(db, 'SELECT * FROM sales_targets WHERE user_id=? AND month=?', o.sales_user_id, o.month);
    const amount = t ? Math.round((o.price_cents * (t.commission_bps || 0)) / 10000) + (t.incentive_cents || 0) : 0;
    if (amount > 0) db.prepare('INSERT INTO commissions (id,user_id,order_id,amount_cents,at) VALUES (?,?,?,?,?)').run(uuid(), o.sales_user_id, o.id, amount, nowIso());
  }
}

export function businessRoutes({ db, requireUser, audit, HttpError, trim }) {
  const bad = (m) => new HttpError(400, m);
  const nf = (w) => new HttpError(404, `${w} not found`);
  const staffAny = (req, ...perms) => { const u = requireUser(req); if (!perms.some((p) => can(u.role, p))) { audit(u, `denied:${perms[0]}`, null, null, 'forbidden'); throw new HttpError(403, 'You do not have permission to do that'); } return u; };
  const ownLead = (u, id) => { const l = one(db, 'SELECT * FROM sales_leads WHERE id=?', id); if (!l || (l.owner_id !== u.id && !can(u.role, 'sales.manage'))) throw nf('Lead'); return l; };

  const collections = (since) => sum(db, "SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE status='succeeded' AND at>=?", since) + sum(db, 'SELECT COALESCE(SUM(amount_cents),0) n FROM corporate_payments WHERE at>=?', since);
  const outstanding = () => sum(db, "SELECT COALESCE(SUM(balance_cents),0) n FROM coins WHERE status IN ('reserved','issued','delivered','activated','partially_redeemed','blocked')");
  const redeemedAll = () => -sum(db, "SELECT COALESCE(SUM(amount_cents),0) n FROM coin_transactions WHERE kind='redeemed'");
  const salesRows = () => list(db, "SELECT u.id, u.name FROM users u WHERE u.role_id='salesperson' AND u.active=1").map((s) => ({
    ...s, achieved_cents: sum(db, "SELECT COALESCE(SUM(p.amount_cents),0) n FROM corporate_payments p JOIN corporate_orders o ON o.id=p.order_id WHERE o.sales_user_id=? AND p.at>=?", s.id, monthStart()),
    target_cents: one(db, 'SELECT target_cents t FROM sales_targets WHERE user_id=? AND month=?', s.id, monthStart())?.t || 0, leads: sum(db, "SELECT COUNT(*) n FROM sales_leads WHERE owner_id=? AND stage NOT IN ('won','lost')", s.id) }));
  const approvalsList = (where = '1=1') => list(db, `SELECT a.*, r.name requested_name, d.name decided_name FROM approvals a LEFT JOIN users r ON r.id=a.requested_by LEFT JOIN users d ON d.id=a.decided_by WHERE ${where} ORDER BY a.status='pending' DESC, a.created_at DESC LIMIT 100`);

  function execute(a, u) {
    if (a.kind === 'discount') { const o = one(db, "SELECT * FROM orders WHERE id=? AND status='open'", a.subject_id); if (!o) throw bad('That bill is already closed.'); db.prepare('UPDATE orders SET discount_cents=?, updated_at=? WHERE id=?').run(a.amount_cents, nowIso(), o.id); }
    else if (a.kind === 'refund') {
      const p = one(db, "SELECT * FROM payments WHERE receipt_no=? AND status='succeeded' AND amount_cents>0", a.subject_id); if (!p) throw bad('No refundable payment with that receipt number.');
      const done = -sum(db, "SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE kind='refund' AND order_id IS ? AND reservation_id IS ? AND method=?", p.order_id, p.reservation_id, p.receipt_no);
      if (a.amount_cents > p.amount_cents - done) throw bad('Refund is larger than what remains on that payment.');
      db.prepare('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(uuid(), nextNo(db, 'payments', 'receipt_no', 'RCPT-', 5), 'refund', -a.amount_cents, 'succeeded', p.mode, p.receipt_no, p.guest_id, p.corporate_id, p.reservation_id, p.order_id, `refund:${a.id}`, u.id, nowIso());
    } else if (a.kind === 'credit_adjustment' || a.kind === 'complimentary') {
      const c = one(db, 'SELECT * FROM coins WHERE UPPER(serial)=UPPER(?)', a.subject_id);
      if (!c || !['issued', 'delivered', 'activated', 'partially_redeemed', 'fully_redeemed'].includes(c.status)) throw bad('That coin cannot receive credit.');
      applyLedger(db, c, u.id, 'credit_added', a.amount_cents, { key: `approval:${a.id}`, note: a.reason });
      if (c.status === 'fully_redeemed') db.prepare("UPDATE coins SET status='partially_redeemed' WHERE id=?").run(c.id);
      coinEvent(db, c.id, u.id, 'credit_added', a.reason);
    } else if (a.kind === 'commission_payment') {
      if (!db.prepare("UPDATE commissions SET status='paid', approved_by=?, paid_at=? WHERE id=? AND status!='paid'").run(u.id, nowIso(), a.subject_id).changes) throw bad('That commission is not payable.');
    }   // 'correction' is a recorded decision only; ledgers are never edited.
  }

  return {
    // ----- sales -----
    'GET /api/sales/overview': ({ req }) => {
      const u = staffAny(req, 'sales.use', 'sales.manage');
      tx(db, () => accrueCommissions(db));
      const all = u.role === 'super_admin' || (can(u.role, 'sales.manage') && !can(u.role, 'sales.use')), mine = all ? ['1=1', []] : ['owner_id=?', [u.id]];
      const leads = list(db, `SELECT * FROM sales_leads WHERE ${mine[0]} ORDER BY updated_at DESC`, ...mine[1]);
      const accts = list(db, `SELECT id, corp_no, name, contact_name, contact_email, status FROM corporate_accounts WHERE ${all ? '1=1' : 'sales_user_id=?'} ORDER BY name`, ...(all ? [] : [u.id]))
        .map((a) => ({ ...a, coins: sum(db, 'SELECT COUNT(*) n FROM coins WHERE corporate_id=?', a.id), activated: sum(db, "SELECT COUNT(*) n FROM coins WHERE corporate_id=? AND status IN ('activated','partially_redeemed','fully_redeemed')", a.id), redeemed_cents: -sum(db, "SELECT COALESCE(SUM(t.amount_cents),0) n FROM coin_transactions t JOIN coins c ON c.id=t.coin_id WHERE c.corporate_id=? AND t.kind='redeemed'", a.id) }));
      const orders = list(db, `SELECT o.id, o.order_no, o.invoice_no, o.package_name, o.coins_qty, o.price_cents, o.status, o.allocated, o.created_at, a.name company, (SELECT COALESCE(SUM(amount_cents),0) FROM corporate_payments p WHERE p.order_id=o.id) paid_cents FROM corporate_orders o JOIN corporate_accounts a ON a.id=o.corporate_id WHERE ${all ? '1=1' : 'a.sales_user_id=?'} ORDER BY o.created_at DESC`, ...(all ? [] : [u.id]));
      const target = one(db, 'SELECT * FROM sales_targets WHERE user_id=? AND month=?', u.id, monthStart());
      const achieved = all ? sum(db, 'SELECT COALESCE(SUM(amount_cents),0) n FROM corporate_payments WHERE at>=?', monthStart()) : salesRows().find((s) => s.id === u.id)?.achieved_cents || 0;
      const commissions = list(db, `SELECT c.*, us.name, o.order_no FROM commissions c JOIN users us ON us.id=c.user_id LEFT JOIN corporate_orders o ON o.id=c.order_id ${all ? '' : 'WHERE c.user_id=?'} ORDER BY c.at DESC`, ...(all ? [] : [u.id]));
      return { manage: can(u.role, 'sales.manage'), stages: STAGES, leads, accounts: accts, orders,
        activities: list(db, `SELECT a.*, l.company FROM sales_activities a JOIN sales_leads l ON l.id=a.lead_id WHERE ${all ? '1=1' : 'l.owner_id=?'} ORDER BY a.done, COALESCE(a.due_at,a.at) LIMIT 200`, ...(all ? [] : [u.id])),
        proposals: list(db, `SELECT p.*, l.company FROM proposals p JOIN sales_leads l ON l.id=p.lead_id WHERE ${all ? '1=1' : 'l.owner_id=?'} ORDER BY p.at DESC`, ...(all ? [] : [u.id])),
        packages: list(db, 'SELECT id, name, coins_qty, face_value_cents, price_cents FROM corporate_packages WHERE active=1 ORDER BY price_cents'),
        team: can(u.role, 'sales.manage') ? salesRows() : [], commissions,
        kpi: { target_cents: target?.target_cents || 0, achieved_cents: achieved, pct: target?.target_cents ? Math.round((achieved / target.target_cents) * 100) : 0, leads: leads.filter((l) => !['won', 'lost'].includes(l.stage)).length,
          accounts: accts.length, proposals: leads.filter((l) => l.stage === 'proposal').length, won: leads.filter((l) => l.stage === 'won').length, coins_sold: orders.filter((o) => o.status === 'paid').reduce((s, o) => s + o.coins_qty, 0),
          revenue_cents: orders.reduce((s, o) => s + o.paid_cents, 0), outstanding_cents: orders.filter((o) => o.status === 'invoiced').reduce((s, o) => s + o.price_cents - o.paid_cents, 0),
          follow_ups: leads.filter((l) => l.next_follow_up && l.next_follow_up <= new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10) && !['won', 'lost'].includes(l.stage)).length,
          commission_cents: commissions.reduce((s, c) => s + c.amount_cents, 0) } };
    },
    'POST /api/sales/leads': ({ req, body }) => {
      const u = staffAny(req, 'sales.use', 'sales.manage');
      const company = trim(body.company, 160); if (!company) throw bad('Company name is required.');
      const owner = can(u.role, 'sales.manage') && body.owner_id ? body.owner_id : u.id;
      const id = uuid();
      db.prepare('INSERT INTO sales_leads (id,lead_no,company,contact,designation,email,phone,location,source,value_cents,package_id,owner_id,next_follow_up,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, nextNo(db, 'sales_leads', 'lead_no', 'LEAD-'), company, ...['contact', 'designation', 'email', 'phone', 'location', 'source'].map((k) => trim(body[k], 160) || null), Math.max(0, Math.round(Number(body.value_cents) || 0)), body.package_id || null, owner, body.next_follow_up || null, trim(body.notes, 2000) || null, nowIso(), nowIso());
      audit(u, 'create_lead', 'lead', id, 'ok');
      return { id };
    },
    'PATCH /api/sales/leads/:id': ({ req, params, body }) => {
      const u = staffAny(req, 'sales.use', 'sales.manage'), l = ownLead(u, params.id), n = { ...l };
      for (const k of ['company', 'contact', 'designation', 'email', 'phone', 'location', 'source', 'last_conversation', 'notes', 'next_follow_up']) if (body[k] !== undefined) n[k] = trim(body[k], 2000) || null;
      if (body.value_cents !== undefined) n.value_cents = Math.max(0, Math.round(Number(body.value_cents) || 0));
      if (body.stage !== undefined) { if (!STAGES.includes(body.stage)) throw bad('Unknown stage.'); n.stage = body.stage; }
      db.prepare('UPDATE sales_leads SET company=?,contact=?,designation=?,email=?,phone=?,location=?,source=?,last_conversation=?,notes=?,next_follow_up=?,value_cents=?,stage=?,updated_at=? WHERE id=?').run(n.company || l.company, n.contact, n.designation, n.email, n.phone, n.location, n.source, n.last_conversation, n.notes, n.next_follow_up, n.value_cents, n.stage, nowIso(), l.id);
      audit(u, 'update_lead', 'lead', l.id, 'ok', { stage: l.stage }, { stage: n.stage });
      return { ok: true };
    },
    'POST /api/sales/leads/:id/activities': ({ req, params, body }) => {
      const u = staffAny(req, 'sales.use', 'sales.manage'), l = ownLead(u, params.id);
      const kind = ['meeting', 'follow_up', 'note', 'contact'].includes(body.kind) ? body.kind : 'note', text = trim(body.body, 2000);
      if (!text) throw bad('Write a note.');
      db.prepare('INSERT INTO sales_activities (id,lead_id,kind,body,due_at,user_id,at) VALUES (?,?,?,?,?,?,?)').run(uuid(), l.id, kind, text, body.due_at || null, u.id, nowIso());
      db.prepare('UPDATE sales_leads SET last_conversation=?, next_follow_up=COALESCE(?,next_follow_up), updated_at=? WHERE id=?').run(text.slice(0, 200), body.due_at ? String(body.due_at).slice(0, 10) : null, nowIso(), l.id);
      return { ok: true };
    },
    'POST /api/sales/activities/:id/done': ({ req, params }) => { const u = staffAny(req, 'sales.use', 'sales.manage'); const a = one(db, 'SELECT * FROM sales_activities WHERE id=?', params.id); if (!a) throw nf('Activity'); ownLead(u, a.lead_id); db.prepare('UPDATE sales_activities SET done=1 WHERE id=?').run(a.id); return { ok: true }; },
    'POST /api/sales/leads/:id/proposals': ({ req, params, body }) => {
      const u = staffAny(req, 'sales.use', 'sales.manage'), l = ownLead(u, params.id);
      const p = one(db, 'SELECT * FROM corporate_packages WHERE id=? AND active=1', body.package_id); if (!p) throw bad('Choose a package.');
      const id = uuid();
      tx(db, () => {
        db.prepare('INSERT INTO proposals (id,quote_no,lead_id,package_id,package_name,coins_qty,price_cents,valid_until,user_id,at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, nextNo(db, 'proposals', 'quote_no', 'Q-'), l.id, p.id, p.name, p.coins_qty, p.price_cents, new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10), u.id, nowIso());
        db.prepare("UPDATE sales_leads SET stage='proposal', package_id=?, value_cents=?, updated_at=? WHERE id=?").run(p.id, p.price_cents, nowIso(), l.id);
        audit(u, 'create_proposal', 'lead', l.id, 'ok');
      });
      return { id };
    },
    'GET /api/sales/proposals/:id': ({ req, params }) => {
      const u = staffAny(req, 'sales.use', 'sales.manage'); const p = one(db, 'SELECT * FROM proposals WHERE id=?', params.id); if (!p) throw nf('Proposal'); const l = ownLead(u, p.lead_id);
      return printable(`Quotation ${p.quote_no}`, [['Prepared for', l.company], ['Contact', l.contact || '—'], ['Package', p.package_name], ['Coins', String(p.coins_qty)], ['Price', usd(p.price_cents)], ['Valid until', p.valid_until]], 'Subject to TS252 confirmation. Tax and terms are not configured.');
    },
    // Closing creates the company and a draft order. Invoice, payment and coins stay with finance and administrators.
    'POST /api/sales/leads/:id/close': ({ req, params }) => {
      const u = staffAny(req, 'sales.use', 'sales.manage'), l = ownLead(u, params.id);
      return tx(db, () => {
        const p = one(db, 'SELECT * FROM proposals WHERE lead_id=? ORDER BY at DESC, rowid DESC', l.id); if (!p) throw bad('Create a proposal first.');
        const pk = one(db, 'SELECT * FROM corporate_packages WHERE id=?', p.package_id);
        if (l.stage === 'awaiting_payment' || l.stage === 'won') throw bad('This deal already has an order.');
        let corp = l.corporate_id && one(db, 'SELECT * FROM corporate_accounts WHERE id=?', l.corporate_id);
        if (!corp) {
          corp = { id: uuid() };
          db.prepare('INSERT INTO corporate_accounts (id,corp_no,name,contact_name,contact_email,contact_phone,created_at,updated_at,sales_user_id) VALUES (?,?,?,?,?,?,?,?,?)').run(corp.id, nextNo(db, 'corporate_accounts', 'corp_no', 'CORP-', 3), l.company, l.contact, l.email, l.phone, nowIso(), nowIso(), l.owner_id);
        }
        const id = uuid(), no = nextNo(db, 'corporate_orders', 'order_no', 'ORD-');
        db.prepare("INSERT INTO corporate_orders (id,order_no,corporate_id,package_name,coins_qty,face_value_cents,price_cents,validity_days,status,created_by,created_at,updated_at,sales_user_id) VALUES (?,?,?,?,?,?,?,?,'draft',?,?,?,?)").run(id, no, corp.id, p.package_name, p.coins_qty, pk.face_value_cents, p.price_cents, pk.validity_days, u.id, nowIso(), nowIso(), l.owner_id);
        db.prepare("UPDATE sales_leads SET stage='awaiting_payment', corporate_id=?, updated_at=? WHERE id=?").run(corp.id, nowIso(), l.id);
        notify(db, 'role:finance_manager', 'Order awaiting invoice', `${l.company}: ${no}`);
        audit(u, 'close_deal', 'lead', l.id, 'ok', null, { order_no: no });
        return { order_no: no };
      });
    },
    'POST /api/sales/orders/:id/request': ({ req, params, body }) => {
      const u = staffAny(req, 'sales.use', 'sales.manage');
      const o = one(db, 'SELECT o.*, a.sales_user_id owner, a.name company FROM corporate_orders o JOIN corporate_accounts a ON a.id=o.corporate_id WHERE o.id=?', params.id);
      if (!o || (o.owner !== u.id && !can(u.role, 'sales.manage'))) throw nf('Order');
      const what = body.kind === 'allocation' ? 'Coin allocation' : 'Invoice';
      notify(db, body.kind === 'allocation' ? 'role:super_admin' : 'role:finance_manager', `${what} requested`, `${o.company}: ${o.order_no}`);
      audit(u, `request_${what.toLowerCase().replace(' ', '_')}`, 'order', o.id, 'ok');
      return { ok: true };
    },
    'POST /api/sales/targets': ({ req, body }) => {
      const u = requireUser(req, 'sales.manage');
      const month = /^\d{4}-\d{2}$/.test(body.month) ? body.month : monthStart();
      if (!one(db, "SELECT 1 x FROM users WHERE id=? AND role_id='salesperson'", body.user_id)) throw bad('Choose a salesperson.');
      const bps = body.commission_pct === '' || body.commission_pct == null ? null : Math.round(Number(body.commission_pct) * 100);
      if (bps != null && !(bps >= 0 && bps <= 5000)) throw bad('Commission must be 0–50%.');
      db.prepare('INSERT INTO sales_targets VALUES (?,?,?,?,?) ON CONFLICT(user_id,month) DO UPDATE SET target_cents=excluded.target_cents, commission_bps=excluded.commission_bps, incentive_cents=excluded.incentive_cents').run(body.user_id, month, Math.max(0, Math.round(Number(body.target_cents) || 0)), bps, Math.max(0, Math.round(Number(body.incentive_cents) || 0)));
      audit(u, 'set_sales_target', 'user', body.user_id, 'ok');
      return { ok: true };
    },

    // ----- finance -----
    'GET /api/finance/overview': ({ req }) => {
      requireUser(req, 'finance.view');
      tx(db, () => accrueCommissions(db));
      const today = new Date().toISOString().slice(0, 10);
      const orders = list(db, 'SELECT o.id, o.order_no, o.invoice_no, o.price_cents, o.status, o.allocated, o.created_at, a.name company, (SELECT COALESCE(SUM(amount_cents),0) FROM corporate_payments p WHERE p.order_id=o.id) paid_cents FROM corporate_orders o JOIN corporate_accounts a ON a.id=o.corporate_id ORDER BY o.created_at DESC LIMIT 200');
      // Reconciliation compares stored balances with the append-only ledger.
      const mismatched = list(db, 'SELECT c.serial, c.balance_cents, COALESCE((SELECT SUM(amount_cents) FROM coin_transactions t WHERE t.coin_id=c.id),0) ledger_cents FROM coins c WHERE c.balance_cents != COALESCE((SELECT SUM(amount_cents) FROM coin_transactions t WHERE t.coin_id=c.id),0)');
      return { stats: { today_cents: collections(today), month_cents: collections(monthStart()), pending_cents: orders.filter((o) => o.status === 'invoiced').reduce((s, o) => s + o.price_cents - o.paid_cents, 0),
          outstanding_credit_cents: outstanding(), redeemed_cents: redeemedAll(), refunds_cents: -sum(db, "SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE kind='refund'"), discounts_cents: sum(db, "SELECT COALESCE(SUM(discount_cents),0) n FROM orders"),
          deposits_cents: sum(db, "SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE kind='reservation_fee' AND status='succeeded'"), failed: sum(db, "SELECT COUNT(*) n FROM payments WHERE status='failed'") },
        orders, payments: list(db, 'SELECT p.receipt_no, p.kind, p.amount_cents, p.status, p.mode, p.at, g.full_name guest FROM payments p LEFT JOIN guests g ON g.id=p.guest_id ORDER BY p.at DESC, p.rowid DESC LIMIT 200'),
        redemptions: list(db, "SELECT t.at, c.serial, t.amount_cents, t.balance_after_cents, t.note, a.name company FROM coin_transactions t JOIN coins c ON c.id=t.coin_id LEFT JOIN corporate_accounts a ON a.id=c.corporate_id WHERE t.kind='redeemed' ORDER BY t.at DESC LIMIT 100"),
        commissions: list(db, 'SELECT c.id, c.amount_cents, c.status, c.at, u.name, o.order_no FROM commissions c JOIN users u ON u.id=c.user_id LEFT JOIN corporate_orders o ON o.id=c.order_id ORDER BY c.at DESC'),
        approvals: approvalsList(), reconciliation: { coins_checked: sum(db, 'SELECT COUNT(*) n FROM coins'), mismatched } };
    },
    'POST /api/approvals': ({ req, body }) => {
      const u = requireUser(req, 'finance.request');
      const kind = ['refund', 'credit_adjustment', 'complimentary', 'commission_payment', 'correction'].includes(body.kind) ? body.kind : null;
      const amount = Math.round(Number(body.amount_cents) || 0), subject = trim(body.subject_id, 80), reason = trim(body.reason, 300);
      if (!kind || !reason || (kind !== 'correction' && (!subject || (kind !== 'commission_payment' && !(amount > 0 && amount <= 10_000_000))))) throw bad('Choose a type and give the reference, amount and reason.');
      db.prepare('INSERT INTO approvals (id,kind,subject_id,amount_cents,reason,requested_by,created_at) VALUES (?,?,?,?,?,?,?)').run(uuid(), kind, subject || null, amount || null, reason, u.id, nowIso());
      notify(db, 'role:owner', 'Approval requested', `${kind.replace('_', ' ')}: ${reason}`);
      audit(u, 'request_approval', 'approval', null, 'ok', null, { kind, amount });
      return { ok: true };
    },
    'POST /api/approvals/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'approvals.decide');
      return tx(db, () => {
        const a = one(db, "SELECT * FROM approvals WHERE id=? AND status='pending'", params.id); if (!a) throw nf('Pending approval');
        if (a.requested_by === u.id) throw new HttpError(403, 'Someone else must approve your own request.');
        if (a.kind === 'commission_payment' && one(db, 'SELECT 1 x FROM commissions WHERE id=? AND user_id=?', a.subject_id, u.id)) throw new HttpError(403, 'You cannot approve your own commission.');
        const status = body.decision === 'approve' ? 'approved' : 'rejected';
        if (status === 'approved') execute(a, u);
        db.prepare('UPDATE approvals SET status=?, decided_by=?, decided_at=? WHERE id=?').run(status, u.id, nowIso(), a.id);
        notify(db, a.requested_by, `Request ${status}`, `${a.kind.replace('_', ' ')}: ${a.reason}`);
        audit(u, `approval_${status}`, 'approval', a.id, 'ok');
        return { ok: true };
      });
    },

    // ----- owner -----
    'GET /api/management/overview': ({ req }) => {
      requireUser(req, 'management.view');
      const today = nyToday(), venue = venueTools(db).getVenue();
      const day = new Date().toISOString().slice(0, 10);
      const series = [];
      for (let i = 13; i >= 0; i--) { const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10); series.push({ date: d, revenue_cents: sum(db, "SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE status='succeeded' AND substr(at,1,10)=?", d) + sum(db, 'SELECT COALESCE(SUM(amount_cents),0) n FROM corporate_payments WHERE substr(at,1,10)=?', d), guests: sum(db, 'SELECT COUNT(*) n FROM registrations WHERE substr(created_at,1,10)=?', d) }); }
      const occupied = sum(db, "SELECT COALESCE(SUM(party_size),0) n FROM reservations WHERE service_date=? AND status IN ('arrived','waiting','in_experience','seated')", today);
      const tables = sum(db, 'SELECT COUNT(*) n FROM seating_tables WHERE active=1'), used = sum(db, "SELECT COUNT(DISTINCT table_id) n FROM reservations WHERE service_date=? AND status='seated'", today);
      const fb = one(db, 'SELECT ROUND(AVG(rating),1) a, COUNT(*) n FROM feedback');
      const alerts = [];
      const low = list(db, 'SELECT name FROM menu_items WHERE sold_out=1 AND archived=0'); if (low.length) alerts.push(`Sold out: ${low.map((x) => x.name).join(', ')}`);
      const pend = sum(db, "SELECT COUNT(*) n FROM approvals WHERE status='pending'"); if (pend) alerts.push(`${pend} approval(s) waiting`);
      const reqs = sum(db, "SELECT COUNT(*) n FROM requests WHERE status='open'"); if (reqs) alerts.push(`${reqs} open customer request(s)`);
      return {
        stats: { revenue_today_cents: collections(day), revenue_week_cents: collections(ago(7)), revenue_month_cents: collections(monthStart()), registrations: sum(db, "SELECT COUNT(*) n FROM registrations WHERE status!='archived'"), target: 5000,
          confirmed: sum(db, "SELECT COUNT(*) n FROM reservations WHERE status IN ('confirmed','reconfirmed') AND service_date>=?", today), expected_today: sum(db, "SELECT COALESCE(SUM(party_size),0) n FROM reservations WHERE service_date=? AND status NOT IN ('cancelled','no_show','rescheduled')", today),
          occupancy_pct: venue.seats_total ? Math.round((occupied / venue.seats_total) * 100) : 0, tables_free: Math.max(0, tables - used), vip_active: sum(db, "SELECT COUNT(*) n FROM memberships WHERE status='active'"), corporate_accounts: sum(db, "SELECT COUNT(*) n FROM corporate_accounts WHERE status='active'"),
          package_sales_cents: sum(db, "SELECT COALESCE(SUM(price_cents),0) n FROM corporate_orders WHERE status='paid'"), active_coins: sum(db, "SELECT COUNT(*) n FROM coins WHERE status IN ('activated','partially_redeemed')"), redeemed_cents: redeemedAll(), outstanding_cents: outstanding(),
          avg_bill_cents: Math.round(sum(db, "SELECT COALESCE(AVG(paid_cents+credit_cents),0) n FROM orders WHERE status='closed'")), repeat_guests: sum(db, "SELECT COUNT(*) n FROM (SELECT guest_id FROM reservations WHERE status='completed' AND guest_id IS NOT NULL GROUP BY guest_id HAVING COUNT(*)>1)"),
          cancellations: sum(db, "SELECT COUNT(*) n FROM reservations WHERE status='cancelled' AND updated_at>=?", ago(30)), feedback_avg: fb.a, feedback_count: fb.n },
        series, sales: salesRows(),
        waiters: list(db, "SELECT u.name, COUNT(o.id) bills, COALESCE(SUM(o.paid_cents+o.credit_cents),0) value_cents FROM users u LEFT JOIN orders o ON o.waiter_id=u.id AND o.status='closed' WHERE u.role_id='waiter' GROUP BY u.id"),
        items: list(db, "SELECT name, SUM(qty) qty, SUM(qty*price_cents) value_cents FROM order_items WHERE status IN ('served','ready','preparing','accepted','sent') GROUP BY name ORDER BY qty DESC LIMIT 10"),
        campaigns: list(db, "SELECT c.name, c.status, c.budget_cents, (SELECT COUNT(*) FROM link_scans s JOIN tracking_links l ON l.id=s.link_id WHERE l.campaign_id=c.id) scans, (SELECT COUNT(*) FROM registrations r WHERE r.campaign=c.slug) registrations FROM marketing_campaigns c ORDER BY registrations DESC"),
        corporate: list(db, "SELECT a.name, COUNT(c.id) coins, COALESCE(SUM(c.balance_cents),0) balance_cents FROM corporate_accounts a LEFT JOIN coins c ON c.corporate_id=a.id GROUP BY a.id ORDER BY coins DESC LIMIT 12"),
        feedback: list(db, 'SELECT f.rating, f.comment, f.at FROM feedback f ORDER BY f.at DESC LIMIT 10'), alerts, approvals: approvalsList("a.status='pending'"),
      };
    },

    // ----- marketing -----
    'GET /api/marketing/summary': ({ req }) => {
      requireUser(req, 'marketing.use');
      const since = ago(30);
      return { stats: { visits: sum(db, 'SELECT COUNT(*) n FROM website_sessions WHERE started_at>=?', since), registrations: sum(db, "SELECT COUNT(*) n FROM registrations WHERE status!='archived'"), target: 5000,
          voice_started: sum(db, "SELECT COUNT(*) n FROM analytics_events WHERE name='voice_started' AND at>=?", since), voice_success: sum(db, "SELECT COUNT(*) n FROM analytics_events WHERE name='voice_success' AND at>=?", since), alt_entry: sum(db, "SELECT COUNT(*) n FROM analytics_events WHERE name='alt_entry' AND at>=?", since),
          scans: sum(db, 'SELECT COUNT(*) n FROM link_scans WHERE at>=?', since), waitlist: sum(db, "SELECT COUNT(*) n FROM waitlist_entries WHERE status IN ('pending','approved','deferred')"), invitations: sum(db, 'SELECT COUNT(*) n FROM invitations'), budget_cents: sum(db, 'SELECT COALESCE(SUM(budget_cents),0) n FROM marketing_campaigns') },
        sources: list(db, 'SELECT source, COUNT(*) registrations FROM registrations GROUP BY source ORDER BY registrations DESC LIMIT 10'),
        locations: list(db, "SELECT COALESCE(l.location, l.label) location, COUNT(s.id) scans, (SELECT COUNT(*) FROM registrations r WHERE r.qr_ref=l.code) registrations FROM tracking_links l LEFT JOIN link_scans s ON s.link_id=l.id GROUP BY l.id ORDER BY scans DESC") };
    },

    // ----- requests & events -----
    'GET /api/requests': ({ req }) => { staffAny(req, 'concierge.use', 'registrations.edit'); return { rows: list(db, 'SELECT q.*, g.full_name name, a.name company FROM requests q LEFT JOIN guests g ON g.id=q.guest_id LEFT JOIN corporate_accounts a ON a.id=q.corporate_id ORDER BY q.status=\'open\' DESC, q.created_at DESC LIMIT 200') }; },
    'PATCH /api/requests/:id': ({ req, params, body }) => {
      const u = staffAny(req, 'concierge.use', 'registrations.edit');
      const q = one(db, 'SELECT * FROM requests WHERE id=?', params.id); if (!q) throw nf('Request');
      db.prepare('UPDATE requests SET status=?, response=?, handled_by=?, updated_at=? WHERE id=?').run(['open', 'done', 'declined'].includes(body.status) ? body.status : q.status, trim(body.response, 1000) || q.response, u.id, nowIso(), q.id);
      notify(db, q.member_id, 'Update on your request', trim(body.response, 200) || q.subject);
      audit(u, 'handle_request', 'request', q.id, 'ok');
      return { ok: true };
    },
    'GET /api/events-list': ({ req }) => { requireUser(req, 'vip.view'); return { rows: list(db, 'SELECT * FROM events ORDER BY event_date DESC') }; },
    'POST /api/events-list': ({ req, body }) => { const u = requireUser(req, 'vip.edit'); const title = trim(body.title, 120); if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(body.event_date)) throw bad('Title and date are required.'); db.prepare('INSERT INTO events (id,title,event_date,details,created_at) VALUES (?,?,?,?,?)').run(uuid(), title, body.event_date, trim(body.details, 1000) || null, nowIso()); audit(u, 'create_event', 'event', null, 'ok'); return { ok: true }; },

    // ----- user management (super admin). Password hashes are never returned. -----
    'GET /api/users': ({ req, url }) => {
      requireUser(req, 'staff.manage');
      const q = `%${trim(url.searchParams.get('q') || '', 60).replace(/[%_]/g, '')}%`;
      const staff = list(db, "SELECT u.id, u.name, u.email, u.role_id role, u.active, (SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at>?) sessions, (SELECT MAX(at) FROM audit_logs l WHERE l.user_id=u.id AND l.action='login' AND l.outcome='ok') last_login FROM users u WHERE u.name LIKE ? OR u.email LIKE ? ORDER BY u.role_id, u.name", nowIso(), q, q).map((r) => ({ ...r, kind: 'staff', roleLabel: ROLES[r.role]?.label }));
      const members = list(db, 'SELECT m.id, g.full_name name, m.email, m.active, m.verified, m.guest_id, m.last_login_at last_login, (SELECT COUNT(*) FROM member_sessions s WHERE s.member_id=m.id AND s.expires_at>?) sessions FROM member_accounts m JOIN guests g ON g.id=m.guest_id WHERE g.full_name LIKE ? OR m.email LIKE ? ORDER BY m.created_at DESC LIMIT 100', nowIso(), q, q).map((r) => { const role = customerRole(db, r); return { ...r, kind: 'member', role, roleLabel: CUSTOMER_LABELS[role] }; });
      return { users: [...staff, ...members], roles: Object.entries(ROLES).map(([id, r]) => ({ id, label: r.label })), companies: list(db, 'SELECT id, name FROM corporate_accounts ORDER BY name'), salespeople: list(db, "SELECT id, name FROM users WHERE role_id='salesperson'"), waiters: list(db, "SELECT id, name FROM users WHERE role_id='waiter'"), tables: list(db, 'SELECT id, label, waiter_id FROM seating_tables WHERE active=1 ORDER BY label') };
    },
    'POST /api/users': ({ req, body }) => {
      const u = requireUser(req, 'staff.manage');
      const email = trim(body.email, 254).toLowerCase(), name = trim(body.name, 120), role = body.role;
      if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw bad('Enter a name and valid email.');
      return tx(db, () => {
        const id = uuid(), now = nowIso(), demo = isDemo() ? 1 : 0;
        if (role === 'member') {
          if (one(db, 'SELECT 1 x FROM member_accounts WHERE email=?', email)) throw new HttpError(409, 'That account already exists.');
          let g = one(db, 'SELECT id FROM guests WHERE email=?', email);
          if (!g) { g = { id: uuid() }; db.prepare("INSERT INTO guests (id,email,full_name,category,created_at,updated_at) VALUES (?,?,?,'public',?,?)").run(g.id, email, name, now, now); }
          db.prepare('INSERT INTO member_accounts (id,guest_id,email,password_hash,created_at,is_demo) VALUES (?,?,?,?,?,?)').run(id, g.id, email, hashPassword(newToken()), now, demo);
        } else {
          if (!ROLES[role]) throw bad('Choose a role.');
          if (one(db, 'SELECT 1 x FROM users WHERE email=?', email)) throw new HttpError(409, 'That account already exists.');
          db.prepare('INSERT INTO users (id,email,name,password_hash,role_id,active,created_at,updated_at,is_demo) VALUES (?,?,?,?,?,1,?,?,?)').run(id, email, name, hashPassword(newToken()), role, now, now, demo);
        }
        const link = issueReset(db, role === 'member' ? 'member' : 'staff', id);
        audit(u, 'create_user', 'user', id, 'ok', null, { email, role });
        return { link, message: 'Share this one-time activation link. It expires in 72 hours; no email is sent automatically.' };
      });
    },
    'POST /api/users/:kind/:id': ({ req, params, body }) => {
      const u = requireUser(req, 'staff.manage');
      const staff = params.kind === 'staff', table = staff ? 'users' : 'member_accounts';
      const t = one(db, `SELECT * FROM ${table} WHERE id=?`, params.id); if (!t) throw nf('User');
      const revoke = () => db.prepare(staff ? 'DELETE FROM sessions WHERE user_id=?' : 'DELETE FROM member_sessions WHERE member_id=?').run(t.id);
      return tx(db, () => {
        const a = body.action; let out = { ok: true };
        if (a === 'suspend' || a === 'activate') { if (t.id === u.id) throw bad('You cannot suspend yourself.'); db.prepare(`UPDATE ${table} SET active=? WHERE id=?`).run(a === 'activate' ? 1 : 0, t.id); if (a === 'suspend') revoke(); }
        else if (a === 'revoke') revoke();
        else if (a === 'reset') out = { link: issueReset(db, staff ? 'staff' : 'member', t.id), message: 'One-time password link, valid 72 hours.' };
        else if (a === 'role' && staff) { if (t.id === u.id || !ROLES[body.role]) throw bad('Choose a different role for someone else.'); db.prepare('UPDATE users SET role_id=? WHERE id=?').run(body.role, t.id); revoke(); }
        else if (a === 'verify' && !staff) db.prepare('UPDATE member_accounts SET verified=1, verified_by=?, verified_at=? WHERE id=?').run(u.id, nowIso(), t.id);
        else if (a === 'corporate' && !staff) { if (body.corporate_id) db.prepare('INSERT INTO corporate_admins VALUES (?,?,?) ON CONFLICT(member_id) DO UPDATE SET corporate_id=excluded.corporate_id').run(t.id, body.corporate_id, nowIso()); else db.prepare('DELETE FROM corporate_admins WHERE member_id=?').run(t.id); }
        else if (a === 'salesperson') db.prepare('UPDATE corporate_accounts SET sales_user_id=? WHERE id=?').run(t.id, body.corporate_id);
        else if (a === 'table') db.prepare('UPDATE seating_tables SET waiter_id=? WHERE id=?').run(t.id, body.table_id);
        else throw bad('Unknown action.');
        audit(u, `user_${a}`, 'user', t.id, 'ok');
        return out;
      });
    },
  };
}
