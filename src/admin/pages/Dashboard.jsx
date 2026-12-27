import { useEffect, useState } from 'react';
import { api, fmt, nyHour, fmtDate, minLabel, usd } from '../api.js';

function Delta({ cur, prev }) {
  if (prev == null) return <div className="d">&nbsp;</div>;
  if (prev === 0) return <div className="d">{cur ? 'New this period' : 'No change'}</div>;
  const p = Math.round(((cur - prev) / prev) * 100);
  return <div className={`d ${p >= 0 ? 'up' : 'down'}`}>{p >= 0 ? '▲' : '▼'} {Math.abs(p)}% vs previous period</div>;
}
function Chart({ series }) {
  const W = 640, H = 200, P = 8;
  const max = Math.max(1, ...series.map((s) => s.visitors));
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(series.length - 1, 1);
  const y = (v) => H - P - (v / max) * (H - 2 * P);
  const line = (k) => series.map((s, i) => `${i ? 'L' : 'M'}${x(i)},${y(s[k])}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Visitors and registrations over time" style={{ width: '100%', height: 220 }}>
      <defs><linearGradient id="rg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#E50914" stopOpacity=".35" /><stop offset="1" stopColor="#E50914" stopOpacity="0" /></linearGradient></defs>
      <path d={`${line('visitors')} L${x(series.length - 1)},${H} L${x(0)},${H} Z`} fill="url(#rg)" />
      <path d={line('visitors')} fill="none" stroke="#E50914" strokeWidth="2" />
      <path d={line('registrations')} fill="none" stroke="#fff" strokeWidth="1.5" strokeDasharray="4 3" />
    </svg>
  );
}
function Ring({ pct }) {
  const r = 70, c = 2 * Math.PI * r;
  return (
    <svg width="180" height="180" viewBox="0 0 180 180" aria-hidden="true">
      <circle cx="90" cy="90" r={r} fill="none" stroke="#222" strokeWidth="12" />
      <circle cx="90" cy="90" r={r} fill="none" stroke="#E50914" strokeWidth="12" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(pct, 100) / 100)} transform="rotate(-90 90 90)" />
    </svg>
  );
}

export default function Dashboard({ user }) {
  const [days, setDays] = useState(30);
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const load = () => { setErr(''); api(`/api/admin/dashboard?days=${days}`).then(setD).catch((e) => setErr(e.message)); };
  useEffect(load, [days]); // eslint-disable-line react-hooks/exhaustive-deps
  const h = nyHour();
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const t = d?.registrationTarget;
  return (
    <div className="ta-page">
      <div><h1>{greet}, {user.name}.</h1><p className="ta-sub">Here is what is happening at TS252.</p></div>
      {err && <div className="ta-card ta-err">{err} <button className="ta-btn ghost" onClick={load}>Retry</button></div>}
      {!d && !err && <div className="ta-grid g4">{[1, 2, 3, 4].map((i) => <div key={i} className="ta-skel" />)}</div>}
      {d && (<>
        <div className="ta-grid g4">
          <div className="ta-card ta-kpi"><h3>Website visitors</h3><div className="v">{fmt(d.kpis.visitors.value)}</div><Delta cur={d.kpis.visitors.value} prev={d.kpis.visitors.previous} /></div>
          <div className="ta-card ta-kpi"><h3>Registrations</h3><div className="v">{fmt(d.kpis.registrations.value)}</div><Delta cur={d.kpis.registrations.value} prev={d.kpis.registrations.previous} /></div>
          <div className="ta-card ta-kpi"><h3>Active waitlist</h3><div className="v">{fmt(d.kpis.waitlist.value)}</div><div className="d">Registrations marked waitlisted</div></div>
          <div className="ta-card ta-kpi"><h3>Confirmed reservations</h3><div className="v">{fmt(d.kpis.reservations.value)}</div><div className="d">{d.kpis.reservations.note}</div></div>
        </div>
        <div className="ta-grid g2">
          <div className="ta-card">
            <div className="ta-tools" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>Traffic overview</h3>
              <div className="ta-seg" role="group" aria-label="Date range">{[[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days']].map(([n, l]) => <button key={n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>{l}</button>)}</div>
            </div>
            {d.series.every((s) => !s.visitors && !s.registrations) ? <div className="ta-empty">No visits recorded in this range yet.</div> : <Chart series={d.series} />}
            <p className="ta-sub" style={{ fontSize: 12 }}>Red: visitors (sessions). Dashed white: registrations.</p>
          </div>
          <div className="ta-card ta-ring" style={{ gap: 12 }}>
            <h3>Registration target</h3>
            <div className="ta-ring"><Ring pct={t.percent} /><div className="c"><b>{fmt(t.total)}</b>of {fmt(d.target)}</div></div>
            <div style={{ width: '100%' }}>
              <div className="ta-row"><span>Completed</span><b>{t.percent}%</b></div>
              <div className="ta-row"><span>Today</span><b>{fmt(t.today)}</b></div>
              <div className="ta-row"><span>This week</span><b>{fmt(t.week)}</b></div>
              <div className="ta-row"><span>Remaining</span><b>{fmt(t.remaining)}</b></div>
              <div className="ta-row"><span>Verified</span><b>{fmt(t.verified)}</b></div>
            </div>
          </div>
        </div>
        <div className="ta-grid g2">
          <div className="ta-card"><h3>Acquisition funnel</h3>
            {d.funnel.map((f, i) => (<div key={f.label}><div className="ta-row" style={{ border: 0, paddingBottom: 0 }}><span>{f.label}</span><b>{fmt(f.value)}{i > 0 && d.funnel[0].value ? ` · ${Math.round((f.value / d.funnel[0].value) * 100)}%` : ''}</b></div><div className="ta-bar"><i style={{ width: `${d.funnel[0].value ? (f.value / d.funnel[0].value) * 100 : 0}%` }} /></div></div>))}
            <p className="ta-sub" style={{ fontSize: 12, marginTop: 12 }}>Voice challenge, invitations, bookings and visits join the funnel once those modules are built.</p>
          </div>
          <div className="ta-card"><h3>Traffic sources</h3>
            {d.sources.length === 0 ? <div className="ta-empty">No sessions yet.</div> : d.sources.map((s) => <div className="ta-row" key={s.source}><span>{s.source}</span><b>{fmt(s.sessions)}</b></div>)}
          </div>
        </div>
        <div className="ta-grid g2">
          <div className="ta-card"><h3>Today's reservations</h3>
            {d.todayReservations.length === 0 ? <div className="ta-empty">No reservations today.</div> : d.todayReservations.map((r, i) => <div className="ta-row" key={i}><span>{minLabel(r.start_min)} · {r.guest_name} <span style={{ color: 'var(--mute)' }}>· {r.party_size}</span></span><span className="ta-pill">{r.status.replace(/_/g, ' ')}</span></div>)}
          </div>
          <div className="ta-card"><h3>The Coin Vault</h3>
            {[['Total coins', d.vault.total], ['Available stock', d.vault.available], ['Issued', d.vault.issued], ['Active', d.vault.active], ['Fully redeemed', d.vault.redeemed], ['Outstanding credits', usd(d.vault.outstanding_cents)], ['Corporate accounts', d.vault.corporate_accounts], ['Active VIP members', d.vault.active_vip]].map(([k, v]) => <div className="ta-row" key={k}><span>{k}</span><b>{v}</b></div>)}
          </div>
          <div className="ta-card"><h3>Recent registrations</h3>
            {d.recentRegistrations.length === 0 ? <div className="ta-empty">No registrations yet.</div> : d.recentRegistrations.map((r) => <div className="ta-row" key={r.reference}><span>{r.name} <span style={{ color: 'var(--mute)' }}>· {r.source}</span></span><span style={{ color: 'var(--tx2)' }}>{fmtDate(r.created_at)}</span></div>)}
          </div>
          <div className="ta-card"><h3>Recent activity</h3>
            {d.recentActivity.length === 0 ? <div className="ta-empty">Nothing to show.</div> : d.recentActivity.map((a, i) => <div className="ta-row" key={i}><span>{a.action}<span style={{ color: 'var(--mute)' }}> · {a.user_email || 'system'}</span></span><span style={{ color: 'var(--tx2)' }}>{fmtDate(a.at)}</span></div>)}
          </div>
        </div>
        <div className="ta-note"><b>Not built yet:</b> {d.notBuilt.join(' · ')}. These appear greyed out in the sidebar and show no figures, rather than invented ones.</div>
      </>)}
    </div>
  );
}
