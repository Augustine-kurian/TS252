import { useCallback, useEffect, useState } from 'react';
import { api, fmt, label, minLabel, can, todayNY } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const CATS = [['general_public', 'General Public'], ['individual', 'Individual'], ['corporate', 'Corporate'], ['institutional', 'Institutional']];
const catName = (c) => CATS.find((x) => x[0] === c)?.[1] || c;
const NEXT = { confirmed: ['reconfirmed', 'arrived', 'cancelled', 'no_show'], reconfirmed: ['arrived', 'cancelled', 'no_show'], arrived: ['seated', 'cancelled'], seated: ['completed'], waiting: ['seated', 'cancelled'], requested: ['confirmed', 'cancelled'], pending_approval: ['confirmed', 'cancelled'], held: ['confirmed', 'cancelled'] };
export const Logo = ({ src, name }) => (src ? <img src={src} alt={name || ''} title={name} style={{ width: 28, height: 28, objectFit: 'contain', background: '#fff', borderRadius: 4, padding: 2, verticalAlign: 'middle' }} /> : <span style={{ color: 'var(--mute)' }}>—</span>);

export default function Board({ user }) {
  const [f, setF] = useState({ from: todayNY(), to: '', category: '', org: '', status: '', q: '' });
  const [d, setD] = useState(null), [w, setW] = useState([]), [err, setErr] = useState(''), [sort, setSort] = useState(['service_date', 1]);
  const [toast, show] = useToast();
  const load = useCallback(() => {
    Promise.all([api(`/api/admin/board?${new URLSearchParams(f)}`), api('/api/admin/booking/waitlist')])
      .then(([b, wl]) => { setD(b); setW(wl.rows); setErr(''); }).catch((e) => setErr(e.message));
  }, [f]);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const act = async (path, method, body, msg) => { try { await api(path, { method, body }); show(msg); load(); } catch (e) { show(e.message); } };
  const priority = (path, method, current) => { const v = window.prompt('Priority (0–1000, higher goes first)', current); if (v !== null) act(path, method, { priority: Number(v) }, 'Priority updated'); };
  const edit = can(user, 'reservations.edit');

  const rows = d ? [...d.rows].sort((a, b) => { const [k, dir] = sort; const x = a[k] ?? '', y = b[k] ?? ''; return (x > y ? 1 : x < y ? -1 : a.start_min - b.start_min) * dir; }) : [];
  const Th = ({ k, children }) => <th className="s" aria-sort={sort[0] === k ? (sort[1] > 0 ? 'ascending' : 'descending') : undefined} onClick={() => setSort([k, sort[0] === k ? -sort[1] : 1])}>{children}{sort[0] === k ? (sort[1] > 0 ? ' ↑' : ' ↓') : ''}</th>;
  const s = d?.stats;
  return (
    <div className="ta-page">
      <div><h1>Live reservation board</h1><p className="ta-sub">Updates every 10 seconds. New online bookings appear here as they are made.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!d && !err && <div className="ta-skel" />}
      {s && <div className="ta-stats">
        {[['Reservations', s.total], ['Confirmed', s.confirmed], ['Open slots (first day)', s.open_slots], ['Waiting list', s.waitlist], ['Cancelled', s.cancelled], ['General public', s.by_category.general_public], ['Individual', s.by_category.individual], ['Corporate', s.by_category.corporate], ['Institutional', s.by_category.institutional], ['Tables in use (first day)', s.tables_total ? `${s.tables_used}/${s.tables_total}` : '—'], ['Upcoming', s.upcoming]]
          .map(([t, v]) => <div key={t} className="ta-card"><h3>{t}</h3><div className="v">{typeof v === 'number' ? fmt(v) : v}</div></div>)}
      </div>}
      <div className="ta-tools">
        <input className="ta-input" style={{ maxWidth: 240 }} placeholder="Name, code or company" aria-label="Search" value={f.q} onChange={set('q')} />
        <label className="ta-field">From<input className="ta-input" type="date" value={f.from} onChange={set('from')} /></label>
        <label className="ta-field">To<input className="ta-input" type="date" value={f.to || d?.to || ''} onChange={set('to')} /></label>
        <select className="ta-input" style={{ maxWidth: 170 }} aria-label="Category" value={f.category} onChange={set('category')}><option value="">All categories</option>{CATS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        <select className="ta-input" style={{ maxWidth: 200 }} aria-label="Company" value={f.org} onChange={set('org')}><option value="">All companies</option>{d?.organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
        <select className="ta-input" style={{ maxWidth: 160 }} aria-label="Status" value={f.status} onChange={set('status')}><option value="">All statuses</option>{['confirmed', 'reconfirmed', 'arrived', 'seated', 'completed', 'cancelled', 'no_show'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
      </div>
      {d && (rows.length === 0 ? <div className="ta-card ta-empty">No reservations in this range.</div> : (
        <div className="ta-tablewrap"><table><thead><tr><Th k="reference">Reservation</Th><Th k="guest_name">Customer</Th><Th k="customer_code">Customer code</Th><Th k="category">Category</Th><th>Logo</th><Th k="org_name">Company</Th><Th k="card_code">Card</Th><Th k="service_date">Date</Th><Th k="start_min">Time</Th><Th k="party_size">Guests</Th><th>Table</th><Th k="priority">Priority</Th><Th k="status">Status</Th><th>Actions</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td>{r.reference}{r.confirm_code && <small style={{ display: 'block', color: 'var(--mute)' }}>{r.confirm_code}</small>}</td><td>{r.guest_name}</td><td>{r.customer_code || '—'}</td><td><span className="ta-pill">{catName(r.category)}</span></td><td><Logo src={r.org_logo} name={r.org_name} /></td><td>{r.org_name || '—'}</td><td>{r.card_code || '—'}</td><td>{r.service_date}</td><td>{minLabel(r.start_min)}</td><td>{r.party_size}</td><td>{r.table_label || '—'}</td><td>{r.priority}</td><td><span className={`ta-pill ta-st-${r.status}`}>{label(r.status)}</span></td>
            <td><div className="ta-actions" style={{ flexWrap: 'nowrap' }}>
              {edit && NEXT[r.status] && <select className="ta-input" style={{ width: 130 }} aria-label={`Change status of ${r.reference}`} value="" onChange={(e) => e.target.value && act(`/api/admin/reservations/${r.id}/status`, 'POST', { status: e.target.value }, 'Status updated')}><option value="">Change…</option>{NEXT[r.status].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>}
              {edit && <button className="ta-btn ghost" onClick={() => priority(`/api/admin/board/${r.id}/priority`, 'POST', r.priority)}>Priority</button>}
            </div></td></tr>)}</tbody></table></div>
      ))}
      <h2 style={{ font: '600 20px Georgia,serif' }}>Waiting list</h2>
      {w.length === 0 ? <div className="ta-card ta-empty">Nobody is waiting.</div> : (
        <div className="ta-tablewrap"><table><thead><tr><th>Position</th><th>Customer</th><th>Code</th><th>Category</th><th>Company</th><th>Date</th><th>Time</th><th>Guests</th><th>Priority</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{w.map((r) => <tr key={r.id}><td>{r.position}</td><td>{r.full_name}</td><td>{r.customer_code}</td><td>{catName(r.category)}</td><td>{r.org_name ? <><Logo src={r.org_logo} name={r.org_name} /> {r.org_name}</> : '—'}</td><td>{r.service_date}</td><td>{r.time}</td><td>{r.party_size}</td><td>{r.priority}</td><td><span className={`ta-pill ${r.status === 'notified' ? 'ta-st-active' : ''}`}>{r.status === 'notified' ? 'Offered — contact guest' : 'Waiting'}</span></td>
            <td>{edit && <div className="ta-actions" style={{ flexWrap: 'nowrap' }}><button className="ta-btn ghost" onClick={() => priority(`/api/admin/booking/waitlist/${r.id}`, 'PATCH', r.priority)}>Priority</button><button className="ta-btn ghost" onClick={() => window.confirm(`Remove ${r.full_name} from the waiting list?`) && act(`/api/admin/booking/waitlist/${r.id}`, 'PATCH', { status: 'cancelled' }, 'Removed')}>Remove</button></div>}</td></tr>)}</tbody></table></div>
      )}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
