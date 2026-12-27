import { useEffect, useState, useCallback } from 'react';
import { api, fmtDate, minLabel, label, poolLabel, todayNY, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const Pill = ({ s }) => <span className={`ta-pill ta-st-${s}`}>{label(s)}</span>;

function Form({ venue, onDone, onClose, initial }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const times = []; for (let t = venue.open_min; t <= venue.last_start_min; t += venue.step_min) times.push(t);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('');
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try { await api('/api/admin/reservations', { method: 'POST', body: { ...f, party_size: Number(f.party_size), start_min: Number(f.start_min) } }); onDone(); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <aside className="ta-drawer" aria-label="New reservation">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{initial?.source === 'walk_in' ? 'Walk-in' : 'New reservation'}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
        {initial?.source && <input type="hidden" name="source" value={initial.source} />}
        <label className="ta-field">Guest name<input className="ta-input" name="guest_name" required maxLength={120} /></label>
        <div className="ta-formgrid">
          <label className="ta-field">Email (optional)<input className="ta-input" name="email" type="email" /></label>
          <label className="ta-field">Phone (optional)<input className="ta-input" name="phone" /></label>
          <label className="ta-field">Date<input className="ta-input" name="service_date" type="date" defaultValue={initial?.date || todayNY()} required /></label>
          <label className="ta-field">Time<select className="ta-input" name="start_min" defaultValue={initial?.start}>{times.map((t) => <option key={t} value={t}>{minLabel(t)}</option>)}</select></label>
          <label className="ta-field">Party size<input className="ta-input" name="party_size" type="number" min="1" max="50" defaultValue="2" required /></label>
          <label className="ta-field">Seating pool<select className="ta-input" name="pool"><option value="public">Public</option><option value="vip_corporate">VIP / Corporate</option></select></label>
          <label className="ta-field">Status<select className="ta-input" name="status"><option value="confirmed">Confirmed</option><option value="held">Held</option><option value="requested">Requested (no seats held)</option></select></label>
          <label className="ta-field">Host (optional)<input className="ta-input" name="host" /></label>
        </div>
        <label className="ta-field">Special requests<input className="ta-input" name="special_requests" maxLength={500} /></label>
        <label className="ta-field">Internal notes<input className="ta-input" name="internal_notes" maxLength={1000} /></label>
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
        <button className="ta-btn" disabled={busy}>{busy ? 'Saving…' : 'Create reservation'}</button>
      </form>
    </aside>
  );
}

function Detail({ r, venue, user, onChange, onClose, show }) {
  const [hist, setHist] = useState([]), [err, setErr] = useState('');
  const loadHist = () => api(`/api/admin/reservations/${r.id}/history`).then((x) => setHist(x.history)).catch(() => {});
  useEffect(() => { loadHist(); }, [r.id, r.status, r.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn, msg) => { setErr(''); try { await fn(); show(msg); onChange(); } catch (e) { setErr(e.message); } };
  const times = []; for (let t = venue.open_min; t <= venue.last_start_min; t += venue.step_min) times.push(t);
  const closed = ['completed', 'cancelled', 'no_show'].includes(r.status);
  const permFor = (s) => can(user, ['arrived', 'waiting', 'in_experience', 'seated', 'completed', 'no_show'].includes(s) ? 'reservations.checkin' : 'reservations.edit');
  async function save(e) {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget));
    act(() => api(`/api/admin/reservations/${r.id}`, { method: 'PATCH', body: { ...f, party_size: Number(f.party_size), start_min: Number(f.start_min) } }), 'Saved');
  }
  return (
    <aside className="ta-drawer" aria-label="Reservation details">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{r.guest_name}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <div><Pill s={r.status} /> <span style={{ color: 'var(--mute)', marginLeft: 8 }}>{r.reference}</span></div>
      <div>
        <div className="ta-row"><span>When</span><span>{r.service_date} · {minLabel(r.start_min)}–{minLabel(r.start_min + r.duration_min)}</span></div>
        <div className="ta-row"><span>Party</span><span>{r.party_size} · {poolLabel(r.pool)}</span></div>
        <div className="ta-row"><span>Contact</span><span>{r.email || r.phone || '—'}</span></div>
      </div>
      {r.next.length > 0 && <div className="ta-actions">{r.next.filter(permFor).map((s) => <button key={s} className={`ta-btn${['cancelled', 'no_show'].includes(s) ? ' ghost' : ''}`} onClick={() => (!['cancelled', 'no_show'].includes(s) || confirm(`Mark this reservation ${label(s).toLowerCase()}?`)) && act(() => api(`/api/admin/reservations/${r.id}/status`, { method: 'POST', body: { status: s } }), `Marked ${label(s).toLowerCase()}`)}>{label(s)}</button>)}</div>}
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      {can(user, 'reservations.edit') && !closed && (
        <form onSubmit={save} style={{ display: 'grid', gap: 10 }}>
          <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Reschedule / edit</h3>
          <div className="ta-formgrid">
            <label className="ta-field">Date<input className="ta-input" name="service_date" type="date" defaultValue={r.service_date} /></label>
            <label className="ta-field">Time<select className="ta-input" name="start_min" defaultValue={r.start_min}>{times.map((t) => <option key={t} value={t}>{minLabel(t)}</option>)}</select></label>
            <label className="ta-field">Party size<input className="ta-input" name="party_size" type="number" min="1" defaultValue={r.party_size} /></label>
            <label className="ta-field">Pool<select className="ta-input" name="pool" defaultValue={r.pool}><option value="public">Public</option><option value="vip_corporate">VIP / Corporate</option></select></label>
            <label className="ta-field">Table<input className="ta-input" name="table_label" defaultValue={r.table_label || ''} /></label>
            <label className="ta-field">Host<input className="ta-input" name="host" defaultValue={r.host || ''} /></label>
          </div>
          <label className="ta-field">Special requests<input className="ta-input" name="special_requests" defaultValue={r.special_requests || ''} /></label>
          <label className="ta-field">Internal notes<input className="ta-input" name="internal_notes" defaultValue={r.internal_notes || ''} /></label>
          <button className="ta-btn ghost">Save changes</button>
        </form>)}
      <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase', marginBottom: 8 }}>History</h3>
        {hist.map((h, i) => <div className="ta-row" key={i} style={{ display: 'block' }}><div>{h.from_status && h.from_status !== h.to_status ? `${label(h.from_status)} → ` : ''}{label(h.to_status)}{h.note ? ` · ${h.note}` : ''}</div><small style={{ color: 'var(--mute)' }}>{h.by_name || 'system'} · {fmtDate(h.at)}</small></div>)}
      </div>
    </aside>
  );
}

export default function Reservations({ user, walkIn }) {
  const [date, setDate] = useState(todayNY()), [all, setAll] = useState(false), [status, setStatus] = useState(''), [q, setQ] = useState('');
  const [data, setData] = useState(null), [venue, setVenue] = useState(null), [err, setErr] = useState(''), [sel, setSel] = useState(null), [creating, setCreating] = useState(Boolean(walkIn));
  const [toast, show] = useToast();
  const load = useCallback(() => {
    setErr('');
    const p = new URLSearchParams({ status, q }); if (!all) p.set('date', date); else p.set('scope', 'upcoming');
    api(`/api/admin/reservations?${p}`).then((d) => { setData(d); setSel((s) => (s ? d.rows.find((r) => r.id === s.id) || null : s)); }).catch((e) => setErr(e.message));
  }, [date, all, status, q]);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load]);
  useEffect(() => { api('/api/admin/venue').then((r) => setVenue(r.venue)).catch(() => {}); }, []);
  const seats = data ? data.rows.filter((r) => !['cancelled', 'no_show', 'requested'].includes(r.status)).reduce((n, r) => n + r.party_size, 0) : 0;
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}>
        <div><h1>{walkIn ? 'Walk-ins' : 'Reservations'}</h1><p className="ta-sub">{data ? `${data.rows.length} bookings · ${seats} seats` : 'Loading…'}</p></div>
        {can(user, 'reservations.create') && venue && <button className="ta-btn" onClick={() => setCreating(true)}>{walkIn ? 'Add walk-in' : 'New reservation'}</button>}
      </div>
      <div className="ta-tools">
        <input className="ta-input" style={{ maxWidth: 170 }} type="date" aria-label="Date" value={date} disabled={all} onChange={(e) => setDate(e.target.value)} />
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All upcoming</label>
        <select className="ta-input" style={{ maxWidth: 190 }} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{['requested', 'pending_approval', 'held', 'confirmed', 'reconfirmed', 'arrived', 'waiting', 'in_experience', 'seated', 'completed', 'cancelled', 'no_show'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <input className="ta-input" style={{ maxWidth: 260 }} placeholder="Search guest, email, reference" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {err && <div className="ta-card ta-err">{err} <button className="ta-btn ghost" onClick={load}>Retry</button></div>}
      {!data && !err && <div className="ta-skel" />}
      {data && (data.rows.length === 0 ? <div className="ta-card ta-empty">No reservations {all ? 'upcoming' : 'on this date'}{status || q ? ' match these filters' : ''}.</div> : (
        <div className="ta-tablewrap"><table><thead><tr>{all && <th>Date</th>}<th>Time</th><th>Guest</th><th>Party</th><th>Pool</th><th>Status</th><th>Source</th><th>Reference</th></tr></thead>
          <tbody>{data.rows.map((r) => <tr key={r.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setSel(r)} onKeyDown={(e) => e.key === 'Enter' && setSel(r)}>{all && <td>{r.service_date}</td>}<td>{minLabel(r.start_min)}</td><td>{r.guest_name}</td><td>{r.party_size}</td><td>{poolLabel(r.pool)}</td><td><Pill s={r.status} /></td><td>{r.source}</td><td>{r.reference}</td></tr>)}</tbody></table></div>
      ))}
      {creating && venue && <Form venue={venue} initial={walkIn ? { source: 'walk_in', start: Math.min(Math.max(Math.round((new Date().getHours() * 60) / venue.step_min) * venue.step_min, venue.open_min), venue.last_start_min) } : undefined} onClose={() => setCreating(false)} onDone={() => { setCreating(false); show('Reservation created'); load(); }} />}
      {sel && venue && !creating && <Detail r={sel} venue={venue} user={user} onChange={load} onClose={() => setSel(null)} show={show} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
