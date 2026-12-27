import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, label, minLabel, minToInput, inputToMin, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CATS = [['general_public', 'General Public'], ['individual', 'Individual Member'], ['corporate', 'Corporate Member'], ['institutional', 'Institutional Member']];
const NUM = [['customer', 'Customer code (general public)'], ['member_customer', 'Customer code (new members)'], ['organization', 'Corporate organization'], ['institution', 'Institution'], ['individual_card', 'Individual card'], ['org_card', 'Organization card (after its code)'], ['reservation', 'Reservation'], ['waitlist', 'Waiting list']];

function SegmentForm({ seg, onSave, onClose }) {
  const submit = (e) => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    onSave({ name: f.get('name'), categories: f.getAll('categories'), days: f.getAll('days').map(Number), start_min: inputToMin(f.get('start')), last_start_min: inputToMin(f.get('last')), step_min: Number(f.get('step_min')), duration_min: Number(f.get('duration_min')), seats: Number(f.get('seats')), tables: f.get('tables'), max_guests: Number(f.get('max_guests')), from_date: f.get('from_date'), to_date: f.get('to_date'), waitlist_enabled: f.get('waitlist') === 'on', active: f.get('active') === 'on' });
  };
  const num = (name, text, v, extra) => <label className="ta-field">{text}<input className="ta-input" type="number" name={name} defaultValue={v ?? ''} {...extra} /></label>;
  return (
    <aside className="ta-drawer" aria-label="Booking segment">
      <div className="ta-row"><b>{seg.id ? 'Edit segment' : 'New segment'}</b><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <label className="ta-field">Name<input className="ta-input" name="name" defaultValue={seg.name} required maxLength={80} /></label>
        <fieldset className="ta-field"><legend>Who can book it</legend>{CATS.map(([v, t]) => <label key={v}><input type="checkbox" name="categories" value={v} defaultChecked={seg.categories?.includes(v)} /> {t}</label>)}</fieldset>
        <fieldset className="ta-field"><legend>Days</legend><div className="ta-actions">{DAYS.map((t, i) => <label key={t}><input type="checkbox" name="days" value={i} defaultChecked={seg.days?.includes(i)} /> {t}</label>)}</div></fieldset>
        <div className="ta-formgrid">
          <label className="ta-field">First time<input className="ta-input" type="time" name="start" defaultValue={seg.start_min != null ? minToInput(seg.start_min) : ''} required /></label>
          <label className="ta-field">Last time<input className="ta-input" type="time" name="last" defaultValue={seg.last_start_min != null ? minToInput(seg.last_start_min) : ''} required /></label>
          {num('step_min', 'Minutes between times', seg.step_min, { min: 15, max: 240, required: true })}
          {num('duration_min', 'Slot duration (minutes)', seg.duration_min, { min: 15, max: 480, required: true })}
          {num('seats', 'Seats for this segment', seg.seats, { min: 1, required: true })}
          {num('tables', 'Tables (blank = no limit)', seg.tables, { min: 1 })}
          {num('max_guests', 'Maximum guests per booking', seg.max_guests, { min: 1, max: 50, required: true })}
          <label className="ta-field">From date (optional)<input className="ta-input" type="date" name="from_date" defaultValue={seg.from_date || ''} /></label>
          <label className="ta-field">Until date (optional)<input className="ta-input" type="date" name="to_date" defaultValue={seg.to_date || ''} /></label>
        </div>
        <label><input type="checkbox" name="waitlist" defaultChecked={seg.id ? Boolean(seg.waitlist_enabled) : true} /> Offer a waiting list when full</label>
        <label><input type="checkbox" name="active" defaultChecked={seg.id ? Boolean(seg.active) : true} /> Published (customers can see it)</label>
        <button className="ta-btn">Save segment</button>
      </form>
    </aside>
  );
}

export default function BookingSetup({ user }) {
  const [d, setD] = useState(null), [err, setErr] = useState(''), [edit, setEdit] = useState(null);
  const [toast, show] = useToast();
  const load = useCallback(() => api('/api/admin/booking/config').then(setD).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const may = can(user, 'booking.configure');
  const run = async (path, method, body, msg) => { try { await api(path, { method, body }); show(msg); await load(); return true; } catch (e) { show(e.message); return false; } };
  const saveSegment = async (body) => { if (await run(edit.id ? `/api/admin/booking/segments/${edit.id}` : '/api/admin/booking/segments', edit.id ? 'PATCH' : 'POST', body, 'Segment saved')) setEdit(null); };
  const saveRules = (e) => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    run('/api/admin/booking/rules', 'PUT', { advance_days: Object.fromEntries(CATS.map(([c]) => [c, f.get(`adv_${c}`)])), priority: Object.fromEntries(CATS.map(([c]) => [c, f.get(`pri_${c}`)])), min_notice_hours: f.get('min_notice_hours'), cancel_cutoff_hours: f.get('cancel_cutoff_hours'), max_active_per_customer: f.get('max_active_per_customer'), offers_per_opening: f.get('offers_per_opening') }, 'Rules saved');
  };
  const saveNumbering = (e) => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    run('/api/admin/booking/numbering', 'PUT', Object.fromEntries(NUM.map(([k]) => [k, { ...(k === 'org_card' ? { separator: f.get(`p_${k}`) } : { prefix: f.get(`p_${k}`) }), width: Number(f.get(`w_${k}`)) }])), 'Numbering saved');
  };
  if (err) return <div className="ta-page"><div className="ta-card ta-err">{err}</div></div>;
  if (!d) return <div className="ta-page"><div className="ta-skel" /></div>;
  const off = Object.entries(d.flags).filter(([, v]) => !v).map(([k]) => label(k));
  const field = (name, text, v) => <label className="ta-field" key={name}>{text}<input className="ta-input" name={name} type="number" min="0" defaultValue={v ?? ''} disabled={!may} /></label>;
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>Booking setup</h1><p className="ta-sub">Times, capacity, priority and numbering. Nothing is bookable until a segment is published.</p></div>{may && <button className="ta-btn" onClick={() => setEdit({})}>New segment</button>}</div>
      <div className="ta-banner">{off.length ? <>Online booking is switched off for: {off.join(', ')}. Turn it on in <Link to="/admin/site-control" style={{ textDecoration: 'underline' }}>Website control</Link>. </> : 'Online booking is switched on for all categories. '}Venue-wide seats and closed dates in <Link to="/admin/availability" style={{ textDecoration: 'underline' }}>Availability</Link> also apply. Every default below awaits management confirmation.</div>
      {d.segments.length === 0 ? <div className="ta-card ta-empty">No booking segments yet. Add one to publish dates and times to customers.</div> : (
        <div className="ta-tablewrap"><table><thead><tr><th>Segment</th><th>Categories</th><th>Days</th><th>Times</th><th>Duration</th><th>Seats / tables</th><th>Max guests</th><th>Waiting list</th><th>Status</th><th></th></tr></thead>
          <tbody>{d.segments.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.categories.map((c) => CATS.find((x) => x[0] === c)[1].replace(' Member', '')).join(', ')}</td><td>{s.days.length === 7 ? 'Every day' : s.days.map((i) => DAYS[i]).join(' ')}</td><td>{minLabel(s.start_min)} – {minLabel(s.last_start_min)}</td><td>{s.duration_min} min</td><td>{s.seats} / {s.tables ?? '—'}</td><td>{s.max_guests}</td><td>{s.waitlist_enabled ? 'On' : 'Off'}</td><td><span className={`ta-pill ${s.active ? 'ta-st-active' : 'ta-st-draft'}`}>{s.active ? 'Published' : 'Hidden'}</span></td><td>{may && <button className="ta-btn ghost" onClick={() => setEdit(s)}>Edit</button>}</td></tr>)}</tbody></table></div>
      )}
      <form className="ta-card" onSubmit={saveRules} style={{ display: 'grid', gap: 14 }}>
        <h3>Rules</h3>
        <div className="ta-stats">{CATS.map(([c, t]) => field(`adv_${c}`, `${t}: days ahead`, d.rules.advance_days[c]))}{CATS.map(([c, t]) => field(`pri_${c}`, `${t}: priority`, d.rules.priority[c]))}
          {field('min_notice_hours', 'Minimum notice (hours)', d.rules.min_notice_hours)}{field('cancel_cutoff_hours', 'Cancel cut-off (hours)', d.rules.cancel_cutoff_hours)}{field('max_active_per_customer', 'Max upcoming per person (blank = no limit)', d.rules.max_active_per_customer)}{field('offers_per_opening', 'Waiting list offers per opening', d.rules.offers_per_opening)}</div>
        {may && <button className="ta-btn" style={{ justifySelf: 'start' }}>Save rules</button>}
      </form>
      <form className="ta-card" onSubmit={saveNumbering} style={{ display: 'grid', gap: 10 }}>
        <h3>Numbering formats</h3>
        {NUM.map(([k, t]) => <div key={k} className="ta-cap" style={{ gridTemplateColumns: '2fr 1fr 1fr' }}><span>{t}</span><input className="ta-input" name={`p_${k}`} aria-label={`${t} ${k === 'org_card' ? 'separator' : 'prefix'}`} defaultValue={k === 'org_card' ? d.numbering[k].separator : d.numbering[k].prefix} disabled={!may} /><input className="ta-input" type="number" min="1" max="10" name={`w_${k}`} aria-label={`${t} digits`} defaultValue={d.numbering[k].width} disabled={!may} /></div>)}
        <p className="ta-sub">Prefix and number of digits. Changes apply to new numbers only.</p>
        {may && <button className="ta-btn" style={{ justifySelf: 'start' }}>Save numbering</button>}
      </form>
      {edit && <SegmentForm seg={edit} onSave={saveSegment} onClose={() => setEdit(null)} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
