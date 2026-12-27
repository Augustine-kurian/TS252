import { useEffect, useState, useCallback } from 'react';
import { api, fmtDate, label, can, todayNY, inputToMin } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const Pill = ({ s }) => <span className={`ta-pill ta-st-${s}`}>{label(s)}</span>;
const H = ({ children }) => <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase', margin: '8px 0' }}>{children}</h3>;
const STAT = ['pending', 'approved', 'deferred', 'invited', 'accepted', 'reserved', 'declined'];

function LinkBox({ r, onClose }) {
  return (
    <aside className="ta-drawer" aria-label="Invitation link"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">Invitation issued</h2><button className="ta-btn ghost" onClick={onClose}>Done</button></div>
      <div className="ta-note"><b>Copy this link now.</b> {r.notice}</div>
      <textarea className="ta-input" readOnly rows="4" value={r.link} onFocus={(e) => e.target.select()} aria-label="Invitation link" />
      <button className="ta-btn" onClick={() => navigator.clipboard?.writeText(r.link)}>Copy link</button>
      <p className="ta-sub">Valid until {fmtDate(r.expires_at)} · up to {r.party_size} guests.</p>
      <div className="ta-note" role="status">{r.email?.recorded ? 'Email recorded in the delivery log (test mode — not delivered).' : `No email recorded: ${r.email?.reason || 'unavailable'}`}</div>
    </aside>
  );
}

function Detail({ id, user, onClose, onChange, show, onLink }) {
  const [d, setD] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => api(`/api/admin/waitlist/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <aside className="ta-drawer">{err || 'Loading…'}</aside>;
  const e = d.entry, canDecide = can(user, 'waitlist.decide'), canInv = can(user, 'invitations.issue');
  const run = async (fn, msg) => { setErr(''); try { await fn(); show(msg); await load(); onChange(); } catch (x) { setErr(x.message); } };
  const decide = (decision, extra = {}) => run(() => api(`/api/admin/waitlist/${id}/decide`, { method: 'POST', body: { decision, ...extra } }), 'Saved');
  return (
    <aside className="ta-drawer" aria-label="Request"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{e.full_name}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <div><Pill s={e.status} /> <span style={{ color: 'var(--mute)', marginLeft: 8 }}>{e.reference}</span></div>
      <div><div className="ta-row"><span>Email</span><span>{e.email}</span></div><div className="ta-row"><span>Party</span><span>{e.party_size}</span></div><div className="ta-row"><span>Source</span><span>{e.source || '—'}{e.qr_ref ? ` · QR ${e.qr_ref}` : ''}</span></div><div className="ta-row"><span>Requested</span><span>{fmtDate(e.created_at)}</span></div>{e.message && <div className="ta-row"><span>Message</span><span>{e.message}</span></div>}</div>
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      <div className="ta-actions">
        {canDecide && ['pending', 'deferred'].includes(e.status) && <button className="ta-btn" onClick={() => decide('approve')}>Approve</button>}
        {canDecide && ['pending', 'approved'].includes(e.status) && <button className="ta-btn ghost" onClick={() => { const n = prompt('Defer until (YYYY-MM-DD), optional note after a space:'); if (n) { const [date, ...rest] = n.split(' '); decide('defer', { defer_until: date, note: rest.join(' ') }); } }}>Defer</button>}
        {canDecide && ['pending', 'deferred', 'approved'].includes(e.status) && <button className="ta-btn ghost" onClick={() => confirm('Decline this request? The guest is not emailed.') && decide('decline')}>Decline</button>}
        {canInv && e.status === 'approved' && <button className="ta-btn" onClick={() => run(async () => onLink(await api(`/api/admin/waitlist/${id}/invite`, { method: 'POST', body: {} })), 'Invitation issued')}>Issue invitation</button>}
      </div>
      <H>Decision history</H>
      {d.decisions.map((x, i) => <div className="ta-row" key={i} style={{ display: 'block' }}><b>{label(x.to_status)}</b> <small style={{ color: 'var(--mute)' }}>{fmtDate(x.at)}{x.by_name ? ` · ${x.by_name}` : ''}</small>{x.note && <div style={{ color: 'var(--tx2)' }}>{x.note}</div>}</div>)}
      {d.invitations.length > 0 && <><H>Invitations</H>{d.invitations.map((i) => <div className="ta-row" key={i.id}><span><Pill s={i.status} /></span><span style={{ color: 'var(--tx2)' }}>until {fmtDate(i.expires_at)}</span></div>)}</>}
    </aside>
  );
}

function Book({ inv, onClose, onDone }) {
  const [err, setErr] = useState('');
  async function go(e) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    try {
      await api('/api/admin/reservations', { method: 'POST', body: { guest_name: inv.full_name, email: inv.email, party_size: Number(f.get('size')), service_date: f.get('date'), start_min: inputToMin(f.get('time')), pool: f.get('pool'), invitation_id: inv.id } });
      onDone();
    } catch (x) { setErr(x.message); }
  }
  return (
    <aside className="ta-drawer" aria-label="Book invitation"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">Book {inv.full_name}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <p className="ta-sub">Uses this invitation (up to {inv.party_size_allowed} guests). It is consumed only if the booking succeeds.</p>
      <form onSubmit={go} style={{ display: 'grid', gap: 12 }}>
        <label className="ta-field">Date<input className="ta-input" type="date" name="date" min={todayNY()} required /></label>
        <label className="ta-field">Start time<input className="ta-input" type="time" name="time" defaultValue="20:00" required /></label>
        <label className="ta-field">Party size<input className="ta-input" type="number" name="size" min="1" max={inv.party_size_allowed} defaultValue={inv.party_size_allowed} required /></label>
        <label className="ta-field">Seat pool<select className="ta-input" name="pool"><option value="public">Public</option><option value="vip_corporate">VIP / Corporate</option></select></label>
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}<button className="ta-btn">Create reservation</button></form>
    </aside>
  );
}

function Invitations({ user, show }) {
  const [rows, setRows] = useState(null), [status, setStatus] = useState(''), [book, setBook] = useState(null), [creating, setCreating] = useState(false), [link, setLink] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => api(`/api/admin/invitations?status=${status}`).then((d) => setRows(d.rows)).catch((e) => setErr(e.message)), [status]);
  useEffect(() => { load(); }, [load]);
  async function direct(e) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    try { const r = await api('/api/admin/invitations', { method: 'POST', body: { guest_name: f.get('name'), email: f.get('email'), party_size: Number(f.get('size')) } }); setCreating(false); setLink(r); load(); } catch (x) { setErr(x.message); }
  }
  return (<>
    <div className="ta-tools" style={{ justifyContent: 'space-between' }}><select className="ta-input" style={{ maxWidth: 190 }} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{['issued', 'accepted', 'used', 'expired', 'revoked'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>{can(user, 'invitations.issue') && <button className="ta-btn" onClick={() => { setErr(''); setCreating(true); }}>Invite a guest directly</button>}</div>
    {err && !creating && <div className="ta-card ta-err">{err}</div>}
    {!rows ? <div className="ta-skel" /> : rows.length === 0 ? <div className="ta-card ta-empty">No invitations yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>Guest</th><th>Status</th><th>Party</th><th>Expires</th><th></th></tr></thead><tbody>{rows.map((i) => <tr key={i.id}><td>{i.full_name}<small style={{ display: 'block', color: 'var(--mute)' }}>{i.email}</small></td><td><Pill s={i.status} /></td><td>{i.party_size_allowed}</td><td>{fmtDate(i.expires_at)}</td><td style={{ whiteSpace: 'nowrap' }}>
      {can(user, 'reservations.create') && ['issued', 'accepted'].includes(i.status) && <button className="ta-btn ghost" onClick={() => setBook(i)}>Book table</button>}{' '}
      {can(user, 'invitations.issue') && ['issued', 'accepted'].includes(i.status) && <button className="ta-btn ghost" onClick={async () => { const reason = prompt('Why is this invitation being revoked? (optional)'); if (reason === null) return; try { await api(`/api/admin/invitations/${i.id}/revoke`, { method: 'POST', body: { reason } }); show('Revoked'); load(); } catch (x) { show(x.message); } }}>Revoke</button>}</td></tr>)}</tbody></table></div>}
    {creating && <aside className="ta-drawer"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">Invite directly</h2><button className="ta-btn ghost" onClick={() => setCreating(false)}>Close</button></div>
      <form onSubmit={direct} style={{ display: 'grid', gap: 12 }}><label className="ta-field">Guest name<input className="ta-input" name="name" required maxLength={120} /></label><label className="ta-field">Email<input className="ta-input" type="email" name="email" required /></label><label className="ta-field">Party size<input className="ta-input" type="number" name="size" min="1" defaultValue="2" /></label>{err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}<button className="ta-btn">Issue invitation</button></form></aside>}
    {book && <Book inv={book} onClose={() => setBook(null)} onDone={() => { setBook(null); show('Reservation created'); load(); }} />}
    {link && <LinkBox r={link} onClose={() => setLink(null)} />}
  </>);
}

function Limits({ user, show }) {
  const [d, setD] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => api('/api/admin/access-control').then(setD).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!d) return err ? <div className="ta-card ta-err">{err}</div> : <div className="ta-skel" />;
  const edit = can(user, 'access.configure');
  async function save(e) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    try { await api('/api/admin/access-control', { method: 'PUT', body: Object.fromEntries(f) }); setErr(''); show('Saved'); load(); } catch (x) { setErr(x.message); }
  }
  return (
    <div className="ta-grid g2">
      <form className="ta-card" onSubmit={save} style={{ display: 'grid', gap: 12 }}>
        <h3>Invitation limits</h3>
        <label className="ta-field">Per day (blank = no limit)<input className="ta-input" name="daily_limit" type="number" min="1" defaultValue={d.access.daily_limit ?? ''} disabled={!edit} /></label>
        <label className="ta-field">Per rolling 7 days (blank = no limit)<input className="ta-input" name="weekly_limit" type="number" min="1" defaultValue={d.access.weekly_limit ?? ''} disabled={!edit} /></label>
        <label className="ta-field">Invitation valid for (hours)<input className="ta-input" name="validity_hours" type="number" min="1" max="720" defaultValue={d.access.validity_hours} disabled={!edit} /></label>
        <label className="ta-field">Largest party per invitation<input className="ta-input" name="max_party" type="number" min="1" max="50" defaultValue={d.access.max_party} disabled={!edit} /></label>
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
        {edit && <button className="ta-btn">Save limits</button>}
        <p className="ta-sub" style={{ fontSize: 12 }}>These are placeholder defaults until the client sets the real access policy.</p>
      </form>
      <div className="ta-card"><h3>Issued so far</h3><div className="ta-row"><span>Today (New York)</span><b>{d.usage.today}{d.access.daily_limit ? ` / ${d.access.daily_limit}` : ''}</b></div><div className="ta-row"><span>Last 7 days</span><b>{d.usage.week}{d.access.weekly_limit ? ` / ${d.access.weekly_limit}` : ''}</b></div></div>
    </div>
  );
}

export default function Waitlist({ user, section = 'waitlist' }) {
  const [tab, setTab] = useState(section === 'invitations' ? 'invitations' : 'waitlist'), [d, setD] = useState(null), [err, setErr] = useState(''), [status, setStatus] = useState(''), [q, setQ] = useState(''), [sel, setSel] = useState(null), [link, setLink] = useState(null);
  const [toast, show] = useToast();
  const load = useCallback(() => api(`/api/admin/waitlist?${new URLSearchParams({ status, q })}`).then(setD).catch((e) => setErr(e.message)), [status, q]);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load]);
  const process = async () => { const n = prompt('Approve the oldest how many pending requests?', '10'); if (!n) return; try { const r = await api('/api/admin/waitlist/process', { method: 'POST', body: { count: Number(n) } }); show(`Approved ${r.approved}`); load(); } catch (x) { show(x.message); } };
  return (
    <div className="ta-page">
      <div><h1>{tab === 'invitations' ? 'Invitations' : 'Waitlist'}</h1><p className="ta-sub">Requests, approvals, one-time invitation links and access limits.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      <div className="ta-seg" role="tablist">{[['waitlist', 'Waitlist'], ['invitations', 'Invitations'], ['limits', 'Access limits']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'waitlist' && <>
        {d && <div className="ta-grid g4">{['pending', 'approved', 'invited', 'reserved'].map((s) => <div className="ta-card" key={s}><h3>{label(s)}</h3><div className="ta-kpi"><div className="v">{d.counts[s] || 0}</div></div></div>)}</div>}
        <div className="ta-tools"><select className="ta-input" style={{ maxWidth: 190 }} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{STAT.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select><input className="ta-input" style={{ maxWidth: 260 }} placeholder="Search name, email, reference" value={q} onChange={(e) => setQ(e.target.value)} />{can(user, 'waitlist.decide') && <button className="ta-btn ghost" onClick={process}>Approve oldest…</button>}</div>
        {!d ? <div className="ta-skel" /> : d.rows.length === 0 ? <div className="ta-card ta-empty">No requests yet. They appear here when guests use the request-an-invitation page, and that page only works when “Invitation requests” is switched on in Website Control.</div> : <div className="ta-tablewrap"><table><thead><tr><th>#</th><th>Guest</th><th>Party</th><th>Status</th><th>Source</th><th>Requested</th></tr></thead><tbody>{d.rows.map((r) => <tr key={r.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setSel(r.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(r.id)}><td>{r.position || ''}</td><td>{r.full_name}<small style={{ display: 'block', color: 'var(--mute)' }}>{r.email}</small></td><td>{r.party_size}</td><td><Pill s={r.status} /></td><td>{r.origin === 'admin' ? 'Staff' : r.source || '—'}</td><td>{fmtDate(r.created_at)}</td></tr>)}</tbody></table></div>}</>}
      {tab === 'invitations' && <Invitations user={user} show={show} />}
      {tab === 'limits' && <Limits user={user} show={show} />}
      {sel && <Detail id={sel} user={user} show={show} onClose={() => setSel(null)} onChange={load} onLink={(r) => { setLink(r); setSel(null); }} />}
      {link && <LinkBox r={link} onClose={() => setLink(null)} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
