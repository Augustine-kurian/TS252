// Concierge reception and experience-host journey control.
import { useEffect, useRef, useState } from 'react';
import { api, usd, label, fmtDate } from '../admin/api.js';
import { useData, useAction, Page, Card, Stats, Table, Form, Pill, money, day, pill } from './ui.jsx';

const Day = ({ title, children }) => { const { data, err, reload } = useData('/api/concierge/today'); const a = useAction(reload); return <Page title={title} data={data} err={err}>{() => <>{a.note}{children(data, a)}</>}</Page>; };

function Scan({ onCode }) {
  const [live, setLive] = useState(false); const video = useRef(null);
  useEffect(() => {
    if (!live) return;
    let stream, timer, stop = false;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(async (s) => {
      stream = s; if (stop) return s.getTracks().forEach((t) => t.stop());
      video.current.srcObject = s; await video.current.play();
      const det = new window.BarcodeDetector({ formats: ['qr_code'] });
      timer = setInterval(async () => { const [c] = await det.detect(video.current).catch(() => []); if (c) { setLive(false); onCode(c.rawValue); } }, 500);
    }).catch(() => setLive(false));
    return () => { stop = true; clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!window.BarcodeDetector) return <p className="ta-sub">Camera scanning is not supported in this browser. Use a handheld scanner or type the code.</p>;
  return <><button type="button" className="ta-btn ghost" onClick={() => setLive(!live)}>{live ? 'Stop camera' : 'Scan QR with camera'}</button>{live && <video ref={video} muted playsInline className="ta-cam" />}</>;
}

function Verify({ a }) {
  const [r, setR] = useState(null), [code, setCode] = useState('');
  const check = async (c) => { if (c.trim()) setR(await api('/api/concierge/verify', { method: 'POST', body: { code: c } }).catch((e) => ({ valid: false, message: e.message }))); };
  return (
    <Card title="Verify guest, membership or coin">
      <form className="ta-actions" onSubmit={(e) => { e.preventDefault(); check(code); }}><input className="ta-input" style={{ flex: 1 }} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Scan or type: booking, member, coin or QR code" aria-label="Code to verify" /><button className="ta-btn big">Verify</button></form>
      <Scan onCode={(c) => { setCode(c); check(c); }} />
      {r && (r.valid ? <div className="ta-pick"><b>{r.name}</b>
        {r.reservation ? <p>{r.reservation.reference} · {r.reservation.date} {r.reservation.time} · {r.reservation.party_size} guest(s) <Pill s={r.reservation.status} /> Payment: {label(r.reservation.payment_status)}</p> : <p className="ta-sub">No reservation for today.</p>}
        {r.membership && <p>Membership {r.membership.membership_no} <Pill s={r.membership.status} /></p>}
        {r.coins.map((c) => <p key={c.serial}>Coin {c.serial} <Pill s={c.status} /> balance {usd(c.balance_cents)}</p>)}
        {r.reservation?.today && ['confirmed', 'reconfirmed'].includes(r.reservation.status) && <button className="ta-btn big" onClick={async () => { if (await a.run(`/api/concierge/reservations/${r.reservation.id}`, { action: 'arrive' }, { ok: 'Checked in.' })) check(code); }}>Check in</button>}
      </div> : <p className="ta-alert">{r.message}</p>)}
    </Card>
  );
}

function Guest({ r, d, a }) {
  const go = (action, extra, ok) => a.run(`/api/concierge/reservations/${r.id}`, { action, ...extra }, { ok });
  const here = ['arrived', 'waiting', 'in_experience'].includes(r.status);
  return (
    <article className="ta-table">
      <div className="ta-head"><b>{r.time} · {r.guest_name}</b><Pill s={r.status} /></div>
      <p className="ta-sub">{r.type} · party of {r.party_size} · {r.reference}{r.org_name && ` · ${r.org_name}`}{r.table_label && ` · ${r.table_label}`}{r.host && ` · host ${r.host}`}</p>
      {r.special_requests && <p className="ta-sub">“{r.special_requests}”</p>}{r.payment_status === 'paid' && <p className="ta-sub">Fee paid</p>}{r.status === 'awaiting_payment' && <p className="ta-alert">Payment outstanding</p>}
      <div className="ta-actions">
        {['confirmed', 'reconfirmed'].includes(r.status) && <><button className="ta-btn big" onClick={() => { const c = r.party_size > 1 ? prompt('Names of accompanying guests (optional)', r.companions || '') : ''; if (c !== null) go('arrive', { companions: c }, 'Checked in.'); }}>Check in</button><button className="ta-btn ghost" onClick={() => confirm('Mark as no-show?') && go('no_show', {}, 'Marked no-show.')}>No-show</button></>}
        {r.status === 'arrived' && <button className="ta-btn ghost" onClick={() => go('waiting', {}, 'Added to waiting queue.')}>Waiting queue</button>}
        {here && !r.batch_id && d.batches.filter((b) => b.status === 'waiting').map((b) => <button key={b.id} className="ta-btn ghost" onClick={() => go('batch', { batch_id: b.id }, `Added to ${b.batch_no}.`)}>Add to {b.batch_no}</button>)}
        {here && <><select className="ta-input ta-auto" aria-label={`Seat ${r.guest_name}`} value="" onChange={(e) => e.target.value && go('seat', { table_id: e.target.value }, 'Seated.')}><option value="">Seat at…</option>{d.tables.filter((t) => ['available', 'reserved'].includes(t.status) && t.seats >= r.party_size).map((t) => <option key={t.id} value={t.id}>{t.label} ({t.seats})</option>)}</select>
          <button className="ta-btn ghost" onClick={() => { const h = prompt('Host name', r.host || ''); if (h !== null) go('host', { host: h }, 'Host assigned.'); }}>Assign host</button>
          <button className="ta-btn ghost" disabled={Boolean(r.garment)} onClick={() => go('garment', {}, 'Recorded.')}>{r.garment ? 'Kailimundu given' : 'Provide Kailimundu'}</button></>}
        {r.type === 'VIP' && r.status !== 'completed' && here && <button className="ta-btn ghost" disabled={Boolean(r.escorted)} onClick={() => go('escort', {}, 'Escort recorded.')}>{r.escorted ? 'Escorted' : 'Escort VIP'}</button>}
      </div>
    </article>
  );
}
export function Reception() {
  const [q, setQ] = useState('');
  return <Day title="Arrivals today">{(d, a) => <>
    <Stats items={[['Expected', d.stats.expected], ['Arrived', d.stats.arrived], ['VIP', d.stats.vip], ['Corporate', d.stats.corporate], ['Public', d.stats.public], ['Waiting', d.stats.waiting], ['Seats free', d.stats.seats_free], ['Next batch', d.next_batch || 'None'], ['Avg wait', `${d.stats.avg_wait_min} min`]]} />
    <Verify a={a} />
    <input className="ta-input" placeholder="Search guest or reference" aria-label="Search guests" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="ta-floor">{d.rows.filter((r) => `${r.guest_name} ${r.reference}`.toLowerCase().includes(q.toLowerCase())).map((r) => <Guest key={r.id} r={r} d={d} a={a} />)}</div>
    {!d.rows.length && <p className="ta-empty">No bookings today.</p>}
    <Card title="Arrival timeline">{d.rows.filter((r) => r.arrived_at).sort((x, y) => y.arrived_at.localeCompare(x.arrived_at)).map((r) => <div key={r.id} className="ta-row"><span>{fmtDate(r.arrived_at)} · {r.guest_name} ({r.party_size})</span><Pill s={r.status} /></div>)}</Card>
    <Card title="Approve a walk-in"><Form fields={[['name', 'Guest name', 'text', null, true], ['party_size', 'Guests', 'number', null, true]]} submit="Check seats and admit" onSubmit={async (v) => Boolean(await a.run('/api/concierge/walk-in', { name: v.name, party_size: Number(v.party_size) }, { ok: 'Walk-in admitted.' }))} /></Card>
  </>}</Day>;
}

const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
function Batch({ b, d, a }) {
  const [now, setNow] = useState(Date.now()); const at = useRef(Date.now());
  useEffect(() => { at.current = Date.now(); setNow(Date.now()); }, [b.elapsed_ms]);
  useEffect(() => { if (!b.running) return; const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, [b.running]);
  const el = b.elapsed_ms + (b.running ? Math.max(0, now - at.current) : 0);
  const act = (action, ok) => a.run(`/api/journey/batches/${b.id}/action`, { action }, { ok });
  const Btn = ({ x, l, ghost }) => <button className={`ta-btn big${ghost ? ' ghost' : ''}`} onClick={() => act(x, l)}>{l}</button>;
  return (
    <Card title={b.batch_no} actions={<Pill s={b.status} />}>
      {b.guests.map((g) => <div key={g.id} className="ta-row"><span>{g.guest_name} · {g.party_size}{g.table_label && ` · ${g.table_label}`}</span>{b.status === 'completed' && g.status !== 'seated' && g.status !== 'completed' ? <select className="ta-input ta-auto" aria-label={`Seat ${g.guest_name}`} value="" onChange={(e) => e.target.value && a.run('/api/journey/seat', { reservation_id: g.id, table_id: e.target.value }, { ok: 'Guest sent to seating.' })}><option value="">Transfer to seating…</option>{d.tables.filter((t) => t.seats >= g.party_size).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select> : <Pill s={g.status} />}</div>)}
      {b.status !== 'waiting' && <>
        <div className="ta-clock"><b>{clock(el)}</b><span>elapsed · {clock(Math.max(0, d.total_ms - el))} remaining</span></div>
        <div className="ta-bar big"><i style={{ width: `${Math.min(100, (el / d.total_ms) * 100)}%` }} /></div>
        <ol className="ta-chapters">{d.chapters.map((c, i) => <li key={c} className={b.chapter === i + 1 && b.status !== 'completed' ? 'on' : i + 1 < b.chapter || b.status === 'completed' ? 'done' : ''}><span>0{i + 1}</span> {c}</li>)}</ol></>}
      <div className="ta-actions">
        {b.status === 'waiting' && <Btn x="start" l="Start journey" />}
        {b.status === 'running' && <><Btn x="pause" l="Pause" ghost />{b.chapter < d.chapters.length && <Btn x="next" l="Next chapter" />}<Btn x="complete" l="Complete" /><Btn x="stop" l="Stop" ghost /></>}
        {b.status === 'paused' && <><Btn x="resume" l="Resume" /><Btn x="reset" l="Reset" ghost /><Btn x="stop" l="Stop" ghost /></>}
        {b.status === 'stopped' && <Btn x="reset" l="Reset" />}
        {b.status === 'completed' && (b.escorted ? <Pill s="escorted" /> : <Btn x="escort" l="Mark guests escorted" />)}
      </div>
    </Card>
  );
}
export function Journey() {
  const { data: d, err, reload } = useData('/api/journey');
  const a = useAction(reload);
  return (
    <Page title="Panchendriya Kerala Journey" sub="Five chapters · 240 seconds · up to 4 guests. Physical equipment control is disabled." data={d} err={err} actions={<button className="ta-btn" onClick={() => a.run('/api/journey/batches', {}, { ok: 'Batch created.' })}>Create batch</button>}>{() => {
      const active = d.batches.find((b) => ['running', 'paused'].includes(b.status)), next = d.batches.find((b) => b.status === 'waiting');
      return <>{a.note}
        <Stats items={[['Current batch', active?.batch_no || 'None'], ['Active chapter', active ? d.chapters[active.chapter - 1] : '—'], ['Assigned guests', active?.guests.reduce((s, g) => s + g.party_size, 0) || 0], ['Waiting guests', d.waiting.reduce((s, g) => s + g.party_size, 0)], ['Next batch', next?.batch_no || 'None'], ['Completed today', d.completed_today]]} />
        <Card title="Waiting guests">{d.waiting.length === 0 ? <p className="ta-sub">No checked-in guests are waiting.</p> : d.waiting.map((g) => <div key={g.id} className="ta-row"><span>{g.guest_name} · {g.party_size} · {g.type}</span><span className="ta-actions">{d.batches.filter((b) => b.status === 'waiting').map((b) => <button key={b.id} className="ta-btn ghost" onClick={() => a.run(`/api/journey/batches/${b.id}/assign`, { reservation_id: g.id }, { ok: `Added to ${b.batch_no}.` })}>Add to {b.batch_no}</button>)}</span></div>)}</Card>
        {[...d.batches].sort((x, y) => (x.status === 'completed') - (y.status === 'completed')).map((b) => <Batch key={b.id} b={b} d={d} a={a} />)}
      </>;
    }}</Page>
  );
}
export function Requests() {
  const { data, err, reload } = useData('/api/requests');
  const a = useAction(reload);
  return (
    <Page title="Customer requests" data={data} err={err}>{() => <>{a.note}
      <Table rows={data.rows} empty="No requests." cols={[['Date', day('created_at')], ['From', (r) => r.company ? `${r.name} (${r.company})` : r.name], ['Type', (r) => label(r.kind)], ['Subject', (r) => <span title={r.body || ''}>{r.subject}</span>], ['Status', pill('status')], ['Reply', (r) => r.response || '—'], ['', (r) => r.status === 'open' && <button className="ta-btn" onClick={() => { const t = prompt('Reply to the customer', ''); if (t !== null) a.run(`/api/requests/${r.id}`, { status: 'done', response: t }, { method: 'PATCH', ok: 'Replied.' }); }}>Reply and close</button>]]} />
    </>}</Page>
  );
}
