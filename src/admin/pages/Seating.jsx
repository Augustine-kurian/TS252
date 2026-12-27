import { useEffect, useState, useCallback } from 'react';
import { api, can, minLabel, label, todayNY } from '../api.js';
import { useToast } from '../AdminApp.jsx';

export default function Seating({ user }) {
  const [date, setDate] = useState(todayNY()), [d, setD] = useState(null), [err, setErr] = useState('');
  const [picked, setPicked] = useState(null), [over, setOver] = useState(null), [pending, setPending] = useState(null);
  const [toast, show] = useToast();
  const edit = can(user, 'seating.edit');
  const load = useCallback(() => { setErr(''); api(`/api/admin/seating/plan?date=${date}`).then(setD).catch((e) => setErr(e.message)); }, [date]);
  useEffect(() => { load(); }, [load]);

  async function assign(reservation_id, table_label, force = false) {
    try { await api('/api/admin/seating/assign', { method: 'POST', body: { reservation_id, table_label, force } }); setPending(null); setPicked(null); show(table_label ? `Seated at ${table_label}` : 'Table cleared'); load(); }
    catch (e) { if (e.status === 409 && /seats \d+ but/.test(e.message)) setPending({ reservation_id, table_label, message: e.message }); else show(e.message); }
  }
  async function addTable(e) {
    e.preventDefault(); const form = e.currentTarget; const f = new FormData(form);
    try { await api('/api/admin/seating/tables', { method: 'POST', body: { label: f.get('label'), seats: Number(f.get('seats')), zone: f.get('zone') } }); form.reset(); show('Table added'); load(); } catch (x) { show(x.message); }
  }
  const unseated = d ? d.reservations.filter((r) => !r.table_label || !d.tables.some((t) => t.label === r.table_label)) : [];
  const zones = d ? [...new Set(d.tables.map((t) => t.zone || 'Tables'))] : [];
  const card = (r) => (
    <button key={r.id} draggable={edit} onDragStart={(e) => { e.dataTransfer.setData('text/plain', r.id); setPicked(r.id); }} onClick={() => edit && setPicked(picked === r.id ? null : r.id)} aria-pressed={picked === r.id}
      className="ta-card" style={{ textAlign: 'left', padding: 10, cursor: edit ? 'grab' : 'default', borderColor: picked === r.id ? 'var(--red)' : undefined, display: 'block', width: '100%' }}>
      <b>{minLabel(r.start_min)} · {r.guest_name}</b><div style={{ color: 'var(--tx2)', fontSize: 12 }}>Party of {r.party_size} · {label(r.status)} · {r.reference}</div></button>);
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>Seating plan</h1><p className="ta-sub">Drag a reservation onto a table, or select it and press "Seat here". The server refuses double-booked tables.</p></div>
        <label className="ta-field">Service date<input className="ta-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {pending && <div className="ta-banner" role="alert">{pending.message} <button className="ta-btn" onClick={() => assign(pending.reservation_id, pending.table_label, true)}>Seat anyway</button> <button className="ta-btn ghost" onClick={() => setPending(null)}>Cancel</button></div>}
      {!d && !err && <div className="ta-skel" />}
      {d && <div className="ta-grid" style={{ gridTemplateColumns: 'minmax(240px,1fr) 3fr' }}>
        <div className="ta-card" style={{ display: 'grid', gap: 8, alignContent: 'start' }}
          onDragOver={(e) => edit && e.preventDefault()} onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); if (id) assign(id, null); }}>
          <h3>Not seated · {unseated.length}</h3>{unseated.length === 0 ? <p className="ta-sub">{d.reservations.length ? 'Everyone has a table.' : 'No active reservations on this date.'}</p> : unseated.map(card)}</div>
        <div style={{ display: 'grid', gap: 16 }}>
          {d.tables.length === 0 ? <div className="ta-card ta-empty">No tables yet. Add your first table below.</div> : zones.map((z) => (
            <div key={z}><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase', marginBottom: 8 }}>{z}</h3>
              <div className="ta-grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))' }}>{d.tables.filter((t) => (t.zone || 'Tables') === z).map((t) => {
                const here = d.reservations.filter((r) => r.table_label === t.label);
                return (<div key={t.id} className="ta-card" style={{ borderColor: over === t.id ? 'var(--red)' : undefined, display: 'grid', gap: 8, alignContent: 'start' }}
                  onDragOver={(e) => { if (edit) { e.preventDefault(); setOver(t.id); } }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); if (id) assign(id, t.label); }}>
                  <div className="ta-tools" style={{ justifyContent: 'space-between' }}><b>{t.label}</b><span className="ta-pill">{t.seats} seats</span>{edit && here.length === 0 && <button className="ta-btn ghost" onClick={() => api(`/api/admin/seating/tables/${t.id}`, { method: 'PATCH', body: { active: false } }).then(() => { show(`${t.label} switched off`); load(); }).catch((e) => show(e.message))}>Switch off</button>}</div>
                  {here.map(card)}
                  {edit && picked && <button className="ta-btn ghost" onClick={() => assign(picked, t.label)}>Seat here</button>}
                  {here.length === 0 && !picked && <small style={{ color: 'var(--mute)' }}>Free all night</small>}</div>);
              })}</div></div>))}
        </div></div>}
      {edit && d && <form className="ta-card" onSubmit={addTable} style={{ maxWidth: 640, display: 'grid', gap: 12 }}><h3>Add a table</h3>
        <div className="ta-formgrid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}><label className="ta-field">Label<input className="ta-input" name="label" placeholder="T1" required maxLength={30} /></label><label className="ta-field">Seats<input className="ta-input" name="seats" type="number" min={1} max={50} required /></label><label className="ta-field">Zone<input className="ta-input" name="zone" placeholder="Main room" maxLength={40} /></label></div>
        <div><button className="ta-btn">Add table</button></div>
        <p className="ta-sub">Tables cannot be renamed or deleted once reservations may use them. Switch them off instead of removing them.</p></form>}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
