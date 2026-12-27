import { useEffect, useState, useCallback } from 'react';
import { api, minLabel, label, poolLabel, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const FLOW = { confirmed: ['arrived', 'no_show'], reconfirmed: ['arrived', 'no_show'], arrived: ['waiting', 'in_experience', 'seated'], waiting: ['in_experience', 'seated'], in_experience: ['seated'], seated: ['completed'] };
const IN_VENUE = ['arrived', 'waiting', 'in_experience', 'seated'];

export default function CheckIn({ user }) {
  const [rows, setRows] = useState(null), [err, setErr] = useState(''), [toast, show] = useToast(), [stamp, setStamp] = useState('');
  const load = useCallback(() => api('/api/admin/reservations?date=' + new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }))
    .then((d) => { setRows(d.rows); setErr(''); setStamp(new Date().toLocaleTimeString()); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);
  const move = async (r, s) => { try { await api(`/api/admin/reservations/${r.id}/status`, { method: 'POST', body: { status: s } }); show(`${r.guest_name}: ${label(s).toLowerCase()}`); load(); } catch (e) { show(e.message); } };
  const live = rows?.filter((r) => FLOW[r.status]) || [];
  const expected = live.filter((r) => ['confirmed', 'reconfirmed'].includes(r.status));
  const inside = rows?.filter((r) => IN_VENUE.includes(r.status)) || [];
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>Live arrivals</h1><p className="ta-sub">Today in New York. Refreshes every 20 seconds{stamp ? ` · updated ${stamp}` : ''}. Live push updates are not built yet.</p></div><button className="ta-btn ghost" onClick={load}>Refresh</button></div>
      {err && <div className="ta-card ta-err">{err} <button className="ta-btn ghost" onClick={load}>Retry</button></div>}
      {!rows && !err && <div className="ta-skel" />}
      {rows && <>
        <div className="ta-grid g3">
          <div className="ta-card ta-kpi"><h3>Expected</h3><div className="v">{expected.reduce((n, r) => n + r.party_size, 0)}</div><div className="d">{expected.length} parties yet to arrive</div></div>
          <div className="ta-card ta-kpi"><h3>In the venue</h3><div className="v">{inside.reduce((n, r) => n + r.party_size, 0)}</div><div className="d">{inside.length} parties</div></div>
          <div className="ta-card ta-kpi"><h3>Completed</h3><div className="v">{rows.filter((r) => r.status === 'completed').reduce((n, r) => n + r.party_size, 0)}</div><div className="d">guests served today</div></div>
        </div>
        {live.length === 0 ? <div className="ta-card ta-empty">No arrivals to process right now.</div> : (
          <div className="ta-tablewrap"><table><thead><tr><th>Time</th><th>Guest</th><th>Party</th><th>Category</th><th>Status</th><th>Host</th><th>Actions</th></tr></thead>
            <tbody>{live.map((r) => <tr key={r.id}><td>{minLabel(r.start_min)}</td><td>{r.guest_name}{r.special_requests ? <small style={{ display: 'block', color: 'var(--warn)' }}>{r.special_requests}</small> : null}</td><td>{r.party_size}</td><td>{poolLabel(r.pool)}</td><td><span className={`ta-pill ta-st-${r.status}`}>{label(r.status)}</span></td><td>{r.host || '—'}</td>
              <td><div className="ta-actions">{FLOW[r.status].filter((s) => can(user, 'reservations.checkin')).map((s) => <button key={s} className={`ta-btn${s === 'no_show' ? ' ghost' : ''}`} onClick={() => (s !== 'no_show' || confirm(`Mark ${r.guest_name} as a no-show?`)) && move(r, s)}>{label(s)}</button>)}</div></td></tr>)}</tbody></table></div>)}
      </>}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
