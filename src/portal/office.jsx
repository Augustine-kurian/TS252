// Management, finance, marketing and administrator screens.
import { useState } from 'react';
import { api, usd, label, fmtDate } from '../admin/api.js';
import { useData, useAction, Page, Card, Stats, Table, Form, Bars, Pill, money, day, pill } from './ui.jsx';

function Approvals({ rows, a, user }) {
  const can = user.permissions.includes('*') || user.permissions.includes('approvals.decide');
  return <Table rows={rows} empty="No approvals." cols={[['Date', day('created_at')], ['Type', (r) => label(r.kind)], ['Reference', (r) => r.subject_id?.slice(0, 18) || '—'], ['Amount', (r) => (r.amount_cents ? usd(r.amount_cents) : '—')], ['Reason', 'reason'], ['Requested by', 'requested_name'], ['Status', pill('status')],
    ['', (r) => r.status === 'pending' && can && (r.requested_by === user.id ? <span className="ta-sub">Needs another approver</span> : <span className="ta-actions"><button className="ta-btn" onClick={() => a.run(`/api/approvals/${r.id}`, { decision: 'approve' }, { ok: 'Approved.' })}>Approve</button><button className="ta-btn ghost" onClick={() => a.run(`/api/approvals/${r.id}`, { decision: 'reject' }, { ok: 'Rejected.' })}>Reject</button></span>)]]} />;
}

export function Management({ user }) {
  const { data: d, err, reload } = useData('/api/management/overview');
  const a = useAction(reload);
  return (
    <Page title="Executive summary" sub="New York time. Revenue counts sandbox and recorded payments; no live payment provider is connected." data={d} err={err}>{() => { const s = d.stats; return <>{a.note}
      {d.alerts.map((x) => <div key={x} className="ta-banner ta-bad">{x}</div>)}
      <Stats items={[['Revenue today', usd(s.revenue_today_cents)], ['Last 7 days', usd(s.revenue_week_cents)], ['This month', usd(s.revenue_month_cents)], ['Registrations', s.registrations.toLocaleString(), `${Math.round((s.registrations / s.target) * 100)}% of ${s.target.toLocaleString()}`], ['Confirmed bookings', s.confirmed], ['Expected today', s.expected_today], ['Occupancy now', `${s.occupancy_pct}%`], ['Tables free', s.tables_free], ['Active VIPs', s.vip_active], ['Corporate accounts', s.corporate_accounts], ['Package sales', usd(s.package_sales_cents)], ['Active coins', s.active_coins], ['Redeemed value', usd(s.redeemed_cents)], ['Outstanding credit', usd(s.outstanding_cents)], ['Average bill', usd(s.avg_bill_cents)], ['Repeat guests', s.repeat_guests], ['Cancellations (30d)', s.cancellations], ['Feedback', s.feedback_avg ? `${s.feedback_avg} / 5` : '—', `${s.feedback_count} responses`]]} />
      <div className="ta-grid half">
        <Card title="Revenue, last 14 days"><Bars rows={d.series.map((x) => ({ label: x.date.slice(5), value: x.revenue_cents }))} format={usd} /></Card>
        <Card title="New registrations, last 14 days"><Bars rows={d.series.map((x) => ({ label: x.date.slice(5), value: x.guests }))} /></Card>
      </div>
      <Card title="Approvals waiting"><Approvals rows={d.approvals} a={a} user={user} /></Card>
      <div className="ta-grid half">
        <Card title="Salesperson performance"><Table rows={d.sales} cols={[['Name', 'name'], ['Target', money('target_cents')], ['Achieved', money('achieved_cents')], ['Open leads', 'leads']]} /></Card>
        <Card title="Waiter performance"><Table rows={d.waiters} cols={[['Name', 'name'], ['Bills', 'bills'], ['Value', money('value_cents')]]} /></Card>
        <Card title="Menu performance"><Bars rows={d.items} name="name" value="qty" /></Card>
        <Card title="Corporate performance"><Table rows={d.corporate} cols={[['Company', 'name'], ['Coins', 'coins'], ['Balance', money('balance_cents')]]} /></Card>
      </div>
      <Card title="Campaign performance"><Table rows={d.campaigns} cols={[['Campaign', 'name'], ['Status', pill('status')], ['Budget', (r) => (r.budget_cents ? usd(r.budget_cents) : '—')], ['Scans', 'scans'], ['Registrations', 'registrations']]} /></Card>
      <Card title="Guest feedback"><Table rows={d.feedback} cols={[['Date', day('at')], ['Rating', (r) => `${r.rating} / 5`], ['Comment', 'comment']]} /></Card>
    </>; }}</Page>
  );
}

export function Finance({ user, view = 'overview' }) {
  const { data: d, err, reload } = useData('/api/finance/overview');
  const a = useAction(reload);
  const titles = { overview: 'Finance overview', invoices: 'Invoices and payments', payments: 'Payment activity', redemptions: 'Coin redemptions', approvals: 'Refunds, credits and corrections', commissions: 'Sales commissions', reconciliation: 'Reconciliation' };
  return (
    <Page title={titles[view]} sub="No payment provider is connected: sandbox payments move no money; recorded payments are entered by staff." data={d} err={err}>{() => <>{a.note}
      {view === 'overview' && <><Stats items={[['Collected today', usd(d.stats.today_cents)], ['This month', usd(d.stats.month_cents)], ['Pending', usd(d.stats.pending_cents)], ['Reservation fees', usd(d.stats.deposits_cents)], ['Outstanding credit', usd(d.stats.outstanding_credit_cents)], ['Redeemed', usd(d.stats.redeemed_cents)], ['Refunds', usd(d.stats.refunds_cents)], ['Discounts', usd(d.stats.discounts_cents)], ['Failed payments', d.stats.failed]]} />
        <div className="ta-actions"><a className="ta-btn" href="/api/admin/credits/export.csv">Export credit ledger</a></div></>}
      {view === 'invoices' && <Table rows={d.orders} cols={[['Order', 'order_no'], ['Invoice', (r) => r.invoice_no || '—'], ['Company', 'company'], ['Amount', money('price_cents')], ['Paid', money('paid_cents')], ['Status', pill('status')], ['', (r) => <span className="ta-actions">
        {r.status === 'draft' && <button className="ta-btn" onClick={() => a.run(`/api/admin/corporate/orders/${r.id}/invoice`, {}, { ok: 'Invoice issued.' })}>Issue invoice</button>}
        {r.status === 'invoiced' && <button className="ta-btn" onClick={() => confirm(`Record ${usd(r.price_cents - r.paid_cents)} received for ${r.order_no}?`) && a.run(`/api/admin/corporate/orders/${r.id}/payment`, { amount_cents: r.price_cents - r.paid_cents, method: 'sandbox' }, { ok: 'Payment recorded.' })}>Record payment</button>}
        {r.status === 'paid' && !r.allocated && (user.permissions.includes('*') || user.permissions.includes('coins.manage')) && <button className="ta-btn" onClick={() => a.run(`/api/admin/corporate/orders/${r.id}/allocate`, {}, { ok: 'Coins allocated.' })}>Allocate coins</button>}</span>]]} />}
      {view === 'payments' && <Table rows={d.payments} cols={[['Receipt', 'receipt_no'], ['Date', (r) => fmtDate(r.at)], ['Guest', 'guest'], ['Type', (r) => label(r.kind)], ['Amount', money('amount_cents')], ['Status', pill('status')], ['Mode', 'mode']]} />}
      {view === 'redemptions' && <Table rows={d.redemptions} cols={[['Date', (r) => fmtDate(r.at)], ['Coin', 'serial'], ['Company', 'company'], ['Amount', (r) => usd(-r.amount_cents)], ['Balance after', money('balance_after_cents')], ['Note', 'note']]} />}
      {view === 'approvals' && <><Card title="Request an approval"><Form fields={[['kind', 'Type', 'select', [['refund', 'Refund (reference: receipt number)'], ['credit_adjustment', 'Credit adjustment (reference: coin number)'], ['complimentary', 'Complimentary balance (reference: coin number)'], ['correction', 'Financial correction (recorded only)']], true], ['subject_id', 'Reference'], ['amount_cents', 'Amount (USD)', 'money'], ['reason', 'Reason', 'text', null, true]]} submit="Send for approval" onSubmit={async (v) => Boolean(await a.run('/api/approvals', v, { ok: 'Sent for approval.' }))} /></Card><Approvals rows={d.approvals} a={a} user={user} /></>}
      {view === 'commissions' && <Table rows={d.commissions} empty="No commissions accrued." cols={[['Person', 'name'], ['Order', 'order_no'], ['Amount', money('amount_cents')], ['Status', pill('status')], ['', (r) => r.status !== 'paid' && <button className="ta-btn" onClick={() => a.run('/api/approvals', { kind: 'commission_payment', subject_id: r.id, amount_cents: r.amount_cents, reason: `Commission for ${r.name}, ${r.order_no}` }, { ok: 'Sent for approval.' })}>Request payment</button>]]} />}
      {view === 'reconciliation' && <Card><p>{d.reconciliation.coins_checked} coins checked against the ledger. {d.reconciliation.mismatched.length ? 'Mismatches found:' : 'All balances match.'}</p><Table rows={d.reconciliation.mismatched} empty="No mismatches." cols={[['Coin', 'serial'], ['Stored', money('balance_cents')], ['Ledger', money('ledger_cents')]]} /></Card>}
    </>}</Page>
  );
}

export function Marketing() {
  const { data: d, err } = useData('/api/marketing/summary');
  return (
    <Page title="Marketing overview" sub="Last 30 days. Instagram is not connected (setup required)." data={d} err={err}>{() => <>
      <Stats items={[['Website visits', d.stats.visits], ['Registrations', d.stats.registrations.toLocaleString()], ['Target', `${Math.round((d.stats.registrations / d.stats.target) * 100)}%`, `of ${d.stats.target.toLocaleString()}`], ['Voice attempts', d.stats.voice_started], ['Voice success', d.stats.voice_success], ['Alternative entry', d.stats.alt_entry], ['QR scans', d.stats.scans], ['Waiting list', d.stats.waitlist], ['Invitations', d.stats.invitations], ['Campaign budget', usd(d.stats.budget_cents)]]} />
      <div className="ta-grid half"><Card title="Registrations by source"><Bars rows={d.sources} name="source" value="registrations" /></Card><Card title="Location performance"><Table rows={d.locations} cols={[['Location', 'location'], ['Scans', 'scans'], ['Registrations', 'registrations']]} /></Card></div>
    </>}</Page>
  );
}

export function Users({ user }) {
  const [q, setQ] = useState('');
  const { data: d, err, reload } = useData(`/api/users?q=${encodeURIComponent(q)}`);
  const a = useAction(reload);
  const [sel, setSel] = useState(null);
  const u = sel && d?.users.find((x) => x.id === sel);
  const act = (action, extra, ok) => a.run(`/api/users/${u.kind}/${u.id}`, { action, ...extra }, { ok });
  const Pick = ({ text, options, onPick }) => <label className="ta-field">{text}<select className="ta-input" value="" onChange={(e) => e.target.value && onPick(e.target.value)}><option value="">Choose…</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
  return (
    <Page title="Users and roles" sub="Passwords are stored only as one-way hashes and can never be viewed." data={d} err={err}>{() => <>{a.note}
      <Card title="Create a user"><Form fields={[['name', 'Name', 'text', null, true], ['email', 'Email', 'email', null, true], ['role', 'Role', 'select', [['member', 'Customer'], ...d.roles.map((r) => [r.id, r.label])], true]]} submit="Create and get activation link" onSubmit={async (v) => Boolean(await a.run('/api/users', v))} /></Card>
      <input className="ta-input" placeholder="Search users" aria-label="Search users" value={q} onChange={(e) => setQ(e.target.value)} />
      <Table rows={d.users} cols={[['Name', 'name'], ['Email', 'email'], ['Role', 'roleLabel'], ['Status', (r) => <Pill s={r.active ? 'active' : 'suspended'} />], ['Sessions', 'sessions'], ['Last login', (r) => (r.last_login ? fmtDate(r.last_login) : '—')], ['', (r) => <button className="ta-btn ghost" onClick={() => setSel(r.id)}>Manage</button>]]} />
      {u && <div className="ta-drawer" role="dialog" aria-label={u.name}>
        <div className="ta-head"><h2>{u.name}</h2><button className="ta-btn ghost" onClick={() => setSel(null)}>Close</button></div>
        {a.note}<p className="ta-sub">{u.email} · {u.roleLabel}</p>
        <div className="ta-actions">
          <button className="ta-btn ghost" onClick={() => act(u.active ? 'suspend' : 'activate', {}, u.active ? 'Suspended.' : 'Activated.')}>{u.active ? 'Suspend' : 'Activate'}</button>
          <button className="ta-btn ghost" onClick={() => act('reset')}>Password reset link</button>
          <button className="ta-btn ghost" onClick={() => act('revoke', {}, 'Signed out everywhere.')}>Revoke sessions</button>
          {u.kind === 'member' && !u.verified && <button className="ta-btn" onClick={() => act('verify', {}, 'Verified.')}>Verify email identity</button>}
        </div>
        {u.kind === 'staff' && <Pick text="Change role" options={d.roles.map((r) => [r.id, r.label])} onPick={(role) => act('role', { role }, 'Role changed.')} />}
        {u.kind === 'member' && <><Pick text="Make corporate administrator for" options={d.companies.map((c) => [c.id, c.name])} onPick={(corporate_id) => act('corporate', { corporate_id }, 'Corporate account assigned.')} />
          <p className="ta-sub">VIP membership is created under VIP members, and coins are assigned in Coin vault.</p></>}
        {u.role === 'salesperson' && <Pick text="Assign corporate account" options={d.companies.map((c) => [c.id, c.name])} onPick={(corporate_id) => act('salesperson', { corporate_id }, 'Account assigned.')} />}
        {u.role === 'waiter' && <><p className="ta-sub">Tables: {d.tables.filter((t) => t.waiter_id === u.id).map((t) => t.label).join(', ') || 'none'}</p><Pick text="Assign table" options={d.tables.map((t) => [t.id, t.label])} onPick={(table_id) => act('table', { table_id }, 'Table assigned.')} /></>}
      </div>}
    </>}</Page>
  );
}

const readImage = (file) => new Promise((ok, no) => { if (file.size > 500_000) return no(new Error('Images must be under 500 KB.')); const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
export function Menu() {
  const { data: d, err, reload } = useData('/api/menu');
  const a = useAction(reload);
  const [edit, setEdit] = useState(null);
  const save = (path, body, method = 'PATCH', ok = 'Saved.') => a.run(path, body, { method, ok });
  return (
    <Page title="Menu management" sub="Waiters see only published, unarchived items." data={d} err={err}>{() => <>{a.note}
      <Card title="New category"><Form fields={[['name', 'Category name', 'text', null, true], ['station', 'Preparation station'], ['position', 'Order', 'number']]} submit="Add category" onSubmit={async (v) => Boolean(await save('/api/menu/categories', v, 'POST'))} /></Card>
      <Card title={edit ? `Edit ${edit.name}` : 'New item'} actions={edit && <button className="ta-btn ghost" onClick={() => setEdit(null)}>Cancel edit</button>}>
        <Form key={edit?.id || 'new'} initial={edit ? { ...edit, price_cents: edit.price_cents / 100, modifiers: edit.modifiers.join(', ') } : {}}
          fields={[['category_id', 'Category', 'select', d.categories.map((c) => [c.id, c.name]), true], ['name', 'Item name', 'text', null, true], ['price_cents', 'Price (USD)', 'money', null, true], ['description', 'Description', 'textarea'], ['modifiers', 'Modifiers (comma separated)'], ['dietary', 'Dietary information']]} submit={edit ? 'Save item' : 'Add item'}
          onSubmit={async (v) => { const body = { ...v, modifiers: v.modifiers.split(',').map((x) => x.trim()).filter(Boolean) }; const r = await save(edit ? `/api/menu/items/${edit.id}` : '/api/menu/items', body, edit ? 'PATCH' : 'POST'); if (r) setEdit(null); return Boolean(r); }} /></Card>
      {d.categories.map((c) => <Card key={c.id} title={`${c.name} · ${c.station}`} actions={<button className="ta-btn ghost" onClick={() => { const n = prompt('Category name', c.name); if (n) save(`/api/menu/categories/${c.id}`, { name: n }); }}>Rename</button>}>
        <Table rows={c.items} empty="No items." cols={[['', (i) => (i.image ? <img src={i.image} alt="" width="40" height="40" style={{ objectFit: 'cover', borderRadius: 6 }} /> : null)], ['Item', 'name'], ['Price', money('price_cents')], ['Status', (i) => <Pill s={i.archived ? 'archived' : !i.published ? 'draft' : i.sold_out ? 'sold out' : 'published'} />],
          ['', (i) => <span className="ta-actions">
            <button className="ta-btn ghost" onClick={() => setEdit(i)}>Edit</button>
            <button className="ta-btn ghost" onClick={() => save(`/api/menu/items/${i.id}`, { published: !i.published })}>{i.published ? 'Unpublish' : 'Publish'}</button>
            <button className="ta-btn ghost" onClick={() => save(`/api/menu/items/${i.id}`, { sold_out: !i.sold_out })}>{i.sold_out ? 'Available' : 'Sold out'}</button>
            <button className="ta-btn ghost" onClick={() => save(`/api/menu/items/${i.id}`, { archived: !i.archived })}>{i.archived ? 'Restore' : 'Archive'}</button>
            <label className="ta-btn ghost">Image<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async (e) => { try { if (e.target.files[0]) await save(`/api/menu/items/${i.id}`, { image: await readImage(e.target.files[0]) }); } catch (x) { a.setMsg({ text: x.message, bad: true }); } }} /></label>
          </span>]]} />
      </Card>)}
    </>}</Page>
  );
}

export function LoadingVideo() {
  const { data: d, err, reload } = useData('/api/admin/intro');
  const a = useAction(reload);
  const [busy, setBusy] = useState('');
  const save = (patch) => a.run('/api/admin/intro', { ...d.draft, ...patch }, { method: 'PUT', ok: 'Draft saved. Publish to make it live.' });
  async function upload(slot, file) {
    if (!file) return;
    setBusy(slot);
    const r = await fetch(`/api/admin/intro/upload?slot=${slot}`, { method: 'POST', body: file, credentials: 'same-origin' });
    const j = await r.json().catch(() => ({}));
    setBusy(''); a.setMsg({ text: r.ok ? 'Uploaded to the draft. Preview it, then publish.' : j.error || 'Upload failed.', bad: !r.ok }); reload();
  }
  return (
    <Page title="Home page video and voice entry" sub="One clip plays as the loading video, then continues behind the voice and sign-in screens." data={d} err={err}>{() => { const v = d.draft; return <>{a.note}
      {!d.voice_on && <div className="ta-banner">The voice screen is switched off in Website control (feature “voice_challenge”).</div>}
      <div className="ta-grid half">{[['desktop', 'Desktop video (MP4, H.264)'], ['mobile', 'Mobile video (MP4, H.264)'], ['poster', 'Poster image'], ['reference_audio', 'Recording of the secret phrase (MP3 or M4A)']].map(([slot, l]) => <Card key={slot} title={l}>
        {v[slot] ? slot === 'poster' ? <img src={v[slot]} alt="Poster preview" className="ta-media" /> : slot === 'reference_audio' ? <audio src={v[slot]} controls /> : <video key={v[slot]} src={v[slot]} controls muted playsInline preload="metadata" className="ta-media" /> : <p className="ta-sub">Not added.</p>}
        <label className="ta-btn ghost">{busy === slot ? 'Uploading…' : 'Upload or replace'}<input type="file" hidden accept={slot === 'poster' ? 'image/jpeg,image/png' : slot === 'reference_audio' ? 'audio/mpeg,audio/mp4' : 'video/mp4'} onChange={(e) => upload(slot, e.target.files[0])} /></label>
      </Card>)}</div>
      <Card title="Behaviour and wording"><Form key={JSON.stringify(v)} initial={{ ...v, enabled: v.enabled ? 'yes' : '', skip: v.skip ? 'yes' : '', sound: v.sound ? 'yes' : '', background: v.background ? 'yes' : '', loop: v.loop ? 'yes' : '' }}
        fields={[['enabled', 'Loading video', 'select', [['yes', 'Enabled'], ['no', 'Disabled']]], ['frequency', 'Play', 'select', [['every', 'On every visit'], ['session', 'Once per session']]], ['skip', 'Skip button', 'select', [['yes', 'Shown'], ['no', 'Hidden']]], ['sound', 'Sound button', 'select', [['no', 'Hidden'], ['yes', 'Shown']]], ['transition_ms', 'Transition (milliseconds)', 'number'], ['background', 'Keep playing behind the sign-in screens', 'select', [['yes', 'Enabled'], ['no', 'Disabled']]], ['loop', 'Looping', 'select', [['yes', 'Enabled'], ['no', 'Disabled']]], ['position_desktop', 'Desktop video position (across% down%)'], ['position_mobile', 'Mobile video position (across% down%)'], ['overlay_desktop', 'Desktop overlay darkness (0–95%)', 'number'], ['overlay_mobile', 'Mobile overlay darkness (0–95%)', 'number'], ['phrase', 'Secret phrase'], ['malayalam', 'Malayalam text'], ['translation', 'English translation'], ['response', 'Response'], ['max_attempts', 'Maximum attempts', 'number']]}
        submit="Save draft" onSubmit={async (f) => { await save({ ...f, enabled: f.enabled === 'yes', skip: f.skip === 'yes', sound: f.sound === 'yes', background: f.background === 'yes', loop: f.loop === 'yes' }); return false; }} />
        <p className="ta-sub">The supplied clip has no audio track, so a sound button does nothing until a clip with sound is uploaded.</p></Card>
      <div className="ta-actions"><button className="ta-btn" onClick={() => confirm('Publish this draft to the public website?') && a.run('/api/admin/intro/publish', {}, { ok: 'Published.' })}>Publish changes</button><button className="ta-btn ghost" onClick={() => a.run('/api/admin/intro/defaults', {}, { ok: 'Default video settings restored to the draft. Publish to make them live.' })}>Restore default settings</button></div>
      <Card title="Previous versions"><Table rows={d.history} empty="No earlier versions yet." cols={[['Replaced', (r) => fmtDate(r.at)], ['By', 'by'], ['Video', 'desktop'], ['', (r) => <button className="ta-btn ghost" onClick={() => confirm('Restore this version on the public website?') && a.run('/api/admin/intro/publish', { restore: r.id }, { ok: 'Restored.' })}>Restore</button>]]} /></Card>
    </>; }}</Page>
  );
}
export function Events() {
  const { data, err, reload } = useData('/api/events-list');
  const a = useAction(reload);
  return <Page title="VIP events" data={data} err={err}>{() => <>{a.note}<Card title="Announce an event"><Form fields={[['title', 'Title', 'text', null, true], ['event_date', 'Date', 'date', null, true], ['details', 'Details', 'textarea']]} submit="Publish event" onSubmit={async (v) => Boolean(await a.run('/api/events-list', v))} /></Card><Table rows={data.rows} cols={[['Date', 'event_date'], ['Title', 'title'], ['Details', 'details']]} /></>}</Page>;
}
