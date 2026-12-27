import { useEffect, useState } from 'react';
import { api, minLabel, minToInput, inputToMin, poolLabel, todayNY, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function Availability({ user }) {
  const [date, setDate] = useState(todayNY()), [av, setAv] = useState(null), [err, setErr] = useState(''), [v, setV] = useState(null);
  const [toast, show] = useToast();
  const edit = can(user, 'venue.configure');
  const load = () => api(`/api/admin/availability?date=${date}`).then((d) => { setAv(d); setV(d.venue); setErr(''); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className="ta-page"><div className="ta-card ta-err">{err}</div></div>;
  if (!av) return <div className="ta-page"><div className="ta-skel" /></div>;
  const set = (patch) => setV({ ...v, ...patch });
  const num = (k, o) => <input className="ta-input" type="number" value={o ? v[k][o] : v[k]} disabled={!edit} onChange={(e) => (o ? set({ [k]: { ...v[k], [o]: e.target.value } }) : set({ [k]: e.target.value }))} />;
  async function saveVenue(e) {
    e.preventDefault();
    try { await api('/api/admin/venue', { method: 'PUT', body: v }); show('Venue settings saved'); load(); } catch (x) { show(x.message); }
  }
  async function release(e) {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget));
    try { await api('/api/admin/availability/release', { method: 'POST', body: { service_date: date, from_pool: f.from_pool, to_pool: f.from_pool === 'public' ? 'vip_corporate' : 'public', seats: Number(f.seats) } }); show('Seats released'); load(); } catch (x) { show(x.message); }
  }
  const undo = async (id) => { try { await api(`/api/admin/availability/release/${id}/undo`, { method: 'POST', body: {} }); show('Release undone'); load(); } catch (x) { show(x.message); } };
  return (
    <div className="ta-page">
      <div><h1>Availability</h1><p className="ta-sub">Seat capacity by time, from real bookings. Values below are editable placeholders, not confirmed business rules.</p></div>
      <div className="ta-tools"><input className="ta-input" style={{ maxWidth: 170 }} type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value || todayNY())} />{av.closed && <span className="ta-pill ta-st-cancelled">{av.closed}</span>}</div>
      <div className="ta-grid g2">
        <div className="ta-card"><h3>Capacity on {date}</h3>
          {av.slots.map((s) => (
            <div className="ta-cap" key={s.start_min}><b>{minLabel(s.start_min)}</b>
              {['public', 'vip_corporate'].map((p) => <div key={p}><small>{poolLabel(p)} {s[p].used}/{s[p].cap}</small><div className="ta-bar"><i style={{ width: `${s[p].cap ? Math.min(100, (s[p].used / s[p].cap) * 100) : 0}%` }} /></div></div>)}
            </div>))}
          <p className="ta-sub" style={{ fontSize: 12, marginTop: 10 }}>Seats in use at each start time, counting every sitting still in progress.</p>
        </div>
        <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
          <div className="ta-card"><h3>Release unused seats</h3>
            <p className="ta-sub" style={{ marginBottom: 10 }}>Unused now: Public {av.releasable.public} · VIP/Corporate {av.releasable.vip_corporate} (free all evening).</p>
            {edit ? <form onSubmit={release} className="ta-actions" style={{ alignItems: 'end' }}>
              <label className="ta-field">Move from<select className="ta-input" name="from_pool"><option value="vip_corporate">VIP / Corporate → Public</option><option value="public">Public → VIP / Corporate</option></select></label>
              <label className="ta-field">Seats<input className="ta-input" name="seats" type="number" min="1" defaultValue="2" style={{ width: 90 }} /></label>
              <button className="ta-btn">Release</button></form> : <p className="ta-sub">You can view but not change inventory.</p>}
            {av.overrides.map((o) => <div className="ta-row" key={o.id}><span>{o.seats} seats {poolLabel(o.from_pool)} → {poolLabel(o.to_pool)}</span>{edit && <button className="ta-btn ghost" onClick={() => undo(o.id)}>Undo</button>}</div>)}
          </div>
          <form className="ta-card" onSubmit={saveVenue} style={{ display: 'grid', gap: 12 }}><h3 style={{ margin: 0 }}>Venue settings</h3>
            <div className="ta-formgrid">
              <label className="ta-field">Total seats{num('seats_total')}</label>
              <label className="ta-field">Seating duration (min){num('duration_min')}</label>
              <label className="ta-field">Public seats{num('alloc', 'public')}</label>
              <label className="ta-field">VIP / Corporate seats{num('alloc', 'vip_corporate')}</label>
              <label className="ta-field">Max party · public{num('max_party', 'public')}</label>
              <label className="ta-field">Max party · VIP/corp{num('max_party', 'vip_corporate')}</label>
              <label className="ta-field">Opens<input className="ta-input" type="time" disabled={!edit} value={minToInput(v.open_min)} onChange={(e) => set({ open_min: inputToMin(e.target.value) })} /></label>
              <label className="ta-field">Last seating<input className="ta-input" type="time" disabled={!edit} value={minToInput(v.last_start_min)} onChange={(e) => set({ last_start_min: inputToMin(e.target.value) })} /></label>
              <label className="ta-field">Slot every<select className="ta-input" disabled={!edit} value={v.step_min} onChange={(e) => set({ step_min: Number(e.target.value) })}>{[15, 30, 60].map((n) => <option key={n} value={n}>{n} min</option>)}</select></label>
              <label className="ta-field">Public bookings from (optional)<input className="ta-input" type="time" disabled={!edit} value={v.public_earliest_min == null ? '' : minToInput(v.public_earliest_min)} onChange={(e) => set({ public_earliest_min: e.target.value ? inputToMin(e.target.value) : null })} /></label>
            </div>
            <div className="ta-actions">{DAYS.map((d, i) => <label key={d} style={{ display: 'flex', gap: 4 }}><input type="checkbox" disabled={!edit} checked={v.operating_days.includes(i)} onChange={(e) => set({ operating_days: e.target.checked ? [...v.operating_days, i] : v.operating_days.filter((x) => x !== i) })} />{d}</label>)}</div>
            <label className="ta-field">Closed dates (YYYY-MM-DD, comma separated)<input className="ta-input" disabled={!edit} value={v.closed_dates.join(', ')} onChange={(e) => set({ closed_dates: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
            {edit && <button className="ta-btn">Save venue settings</button>}
          </form>
        </div>
      </div>
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
