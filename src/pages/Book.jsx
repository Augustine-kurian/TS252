import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { request, minLabel, dayLabel, CATEGORY_LABEL } from '../lib/customer.js';
import s from './Members.module.css';

export default function Book() {
  const nav = useNavigate();
  const [o, setO] = useState(null), [loadErr, setLoadErr] = useState('');
  const [seg, setSeg] = useState(''), [date, setDate] = useState(''), [size, setSize] = useState(2), [start, setStart] = useState(null), [note, setNote] = useState(''), [guests, setGuests] = useState('');
  const [slots, setSlots] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState(null);

  const load = useCallback(() => request('/api/public/booking/options').then((r) => {
    setO(r); setSeg((v) => v || r.segments[0]?.id || ''); setDate((v) => v || r.today);
  }).catch((e) => { if (e.status === 401) nav('/login?next=/book', { replace: true }); else setLoadErr(e.message); }), [nav]);
  useEffect(() => { load(); }, [load]);

  const loadSlots = useCallback(() => {
    if (!seg || !date || !size || o?.closed) { setSlots(null); return; }
    setSlots(undefined); setStart(null); setErr('');
    request(`/api/public/booking/slots?${new URLSearchParams({ segment_id: seg, date, party_size: size })}`).then((r) => setSlots(r.slots)).catch((e) => { setSlots([]); setErr(e.message); });
  }, [seg, date, size, o?.closed]);
  useEffect(() => { loadSlots(); }, [loadSlots]);

  const act = async (fn) => { setBusy(true); setErr(''); try { await fn(); await load(); loadSlots(); } catch (x) { setErr(x.message); if (x.info?.full) loadSlots(); } finally { setBusy(false); } };
  const payload = () => ({ segment_id: seg, date, start_min: start, party_size: Number(size), special_requests: note, companions: guests });
  const book = () => act(async () => { const r = await request('/api/public/booking', payload()); setDone({ type: 'booked', ...r, date, start, size }); });
  const join = () => act(async () => { const r = await request('/api/public/booking/waitlist', payload()); setDone({ type: 'waiting', ...r, date, start, size }); });
  const cancel = (ref) => { if (window.confirm('Cancel this reservation?')) act(async () => { await request(`/api/public/booking/${ref}/cancel`, {}); setDone(null); }); };
  const leave = (id) => act(async () => { await request(`/api/public/booking/waitlist/${id}/leave`, {}); });
  const claim = (w) => act(async () => { const r = await request('/api/public/booking', { segment_id: w.segment_id, date: w.service_date, start_min: w.start_min, party_size: w.party_size }); setDone({ type: 'booked', ...r, date: w.service_date, start: w.start_min, size: w.party_size }); });
  const logout = async () => { await request('/api/public/members/logout', {}); nav('/'); };

  if (loadErr) return <main className={s.page}><p role="alert">{loadErr}</p></main>;
  if (!o) return <main className={s.page}><p className={s.muted} role="status">Loading your reservations…</p></main>;
  const c = o.customer, segment = o.segments.find((x) => x.id === seg), chosen = slots?.find((x) => x.start_min === start);

  return (
    <main className={s.page}>
      <div className={s.top}><span className="brand">TS252<i>.</i></span><span><Link to="/account">My dashboard</Link><button onClick={logout}>Log out</button></span></div>
      <div className={s.wrap}>
        <h1>Reserve a table.</h1>
        <div className={s.org}>
          {c.organization?.logo && <img src={c.organization.logo} alt="" />}
          <div><span className={s.badge}>{CATEGORY_LABEL[c.category]}</span>
            <p className={s.muted}>{c.name} · {c.code}{c.organization ? ` · ${c.organization.name}` : ''}{c.card ? ` · card ${c.card}` : ''}</p></div>
        </div>
        {o.pending && <p className={s.panel}>Your card activation{o.pending.org_name ? ` for ${o.pending.org_name}` : ''} is waiting for approval. Until then you see general public times.</p>}

        {done && (
          <div className={`${s.panel} ${s.confirm}`} role="status">
            <h2>{done.type !== 'booked' ? 'You are on the waiting list' : done.status === 'awaiting_payment' ? 'Seats held: payment needed' : 'Reservation confirmed'}</h2>
            <b>{dayLabel(done.date)} · {minLabel(done.start)} · {done.size} guests</b>
            {done.type === 'booked' ? <><span className={s.code}>{done.confirm_code}</span><span className={s.muted}>Reservation {done.reference}. Keep this code; show it when you arrive.</span><Link className="btn btn--red" to="/account">{done.status === 'awaiting_payment' ? 'Pay the fee (sandbox)' : 'Get your arrival QR'}</Link></>
              : <span className={s.muted}>Reference {done.reference}. If a place opens it will appear on this page. No email is sent automatically.</span>}
          </div>
        )}

        {o.closed ? <p className={s.panel}>{o.closed}</p> : o.segments.length === 0 ? <p className={s.panel}>No booking times have been published for you yet. Please check back soon.</p> : (
          <div className={`${s.panel} ${s.form}`}>
            <div className={s.row}>
              <label>Experience<select value={seg} onChange={(e) => setSeg(e.target.value)}>{o.segments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label>Date<input type="date" value={date} min={o.today} max={o.max_date || undefined} onChange={(e) => setDate(e.target.value)} /></label>
              <label>Guests<select value={size} onChange={(e) => setSize(Number(e.target.value))}>{Array.from({ length: segment?.max_guests || 1 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label>
            </div>
            {slots === undefined && <p className={s.muted} role="status">Checking availability…</p>}
            {slots?.length === 0 && !err && <p className={s.muted}>No times on that date. Try another day.</p>}
            {slots?.length > 0 && (
              <div className={s.slots} role="group" aria-label="Time">
                {slots.map((x) => (
                  <button type="button" key={x.start_min} className={`${s.slot} ${x.available ? '' : s.full}`} aria-pressed={start === x.start_min} disabled={!x.available && !x.waitlist} onClick={() => setStart(x.start_min)}>
                    {x.time && minLabel(x.start_min)}<small>{x.available ? 'Available' : x.waitlist ? 'Waiting list' : 'Full'}</small>
                  </button>
                ))}
              </div>
            )}
            {chosen?.available && size > 1 && <label>Names of accompanying guests (optional)<input value={guests} maxLength={500} onChange={(e) => setGuests(e.target.value)} /></label>}
            {chosen?.available && <label>Anything we should know? (optional)<textarea value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} /></label>}
            {err && <p role="alert" className={s.error}>{err}</p>}
            {chosen && (chosen.available
              ? <button className="btn btn--red" disabled={busy} onClick={book}>{busy ? 'Reserving…' : 'Confirm reservation'}</button>
              : <button className="btn btn--red" disabled={busy} onClick={join}>{busy ? 'Joining…' : 'Join the waiting list'}</button>)}
          </div>
        )}

        {o.waitlist.length > 0 && (
          <div className={s.panel}><h2>Waiting list</h2>
            {o.waitlist.map((w) => (
              <div key={w.id} className={s.item}>
                <span>{dayLabel(w.service_date)} · {minLabel(w.start_min)} · {w.party_size} guests{w.status === 'notified' && <b> · A place is free</b>}</span>
                <span>{w.status === 'notified' && <button className="btn btn--red" disabled={busy} onClick={() => claim(w)}>Book it</button>} <button className={s.link} onClick={() => leave(w.id)}>Leave list</button></span>
              </div>
            ))}
          </div>
        )}
        <div className={s.panel}><h2>Your reservations</h2>
          {o.reservations.length === 0 && <p className={s.muted}>No reservations yet.</p>}
          {o.reservations.map((r) => (
            <div key={r.reference} className={s.item}>
              <span>{dayLabel(r.service_date)} · {minLabel(r.start_min)} · {r.party_size} guests · {r.status.replace(/_/g, ' ')}<br /><small className={s.muted}>{r.reference}{r.confirm_code ? ` · code ${r.confirm_code}` : ''}</small></span>
              {r.can_cancel && <button className={s.link} onClick={() => cancel(r.reference)}>Cancel</button>}
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
