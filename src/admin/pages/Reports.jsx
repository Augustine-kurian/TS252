import { useEffect, useState, useCallback } from 'react';
import { api, fmt, usd, label, can, todayNY } from '../api.js';

const Bars = ({ rows, k = 'key', v = 'count', fmtK = (x) => x }) => {
  const max = Math.max(1, ...rows.map((r) => r[v]));
  return rows.length === 0 ? <p className="ta-sub">No data in this range.</p> : <div>{rows.map((r) => <div key={r[k]} style={{ display: 'grid', gridTemplateColumns: '140px 1fr 44px', gap: 10, alignItems: 'center', padding: '3px 0' }}><span style={{ color: 'var(--tx2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fmtK(r[k])}</span><span style={{ background: 'var(--redbtn)', height: 8, borderRadius: 4, width: `${(r[v] / max) * 100}%`, minWidth: 2 }} /><b style={{ textAlign: 'right' }}>{fmt(r[v])}</b></div>)}</div>;
};

export default function Reports({ user }) {
  const [to, setTo] = useState(todayNY());
  const [from, setFrom] = useState(() => new Date(Date.now() - 29 * 86400_000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }));
  const [d, setD] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); api(`/api/admin/reports?${new URLSearchParams({ from, to })}`).then(setD).catch((e) => setErr(e.message)); }, [from, to]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>Reports</h1><p className="ta-sub">Dates are New York time. Counts only: nothing here is estimated.</p></div>
        {can(user, 'registrations.export') && <a className="ta-btn ghost" href={`/api/admin/reports/reservations.csv?${new URLSearchParams({ from, to })}`}>Export reservations CSV</a>}</div>
      <div className="ta-tools"><label className="ta-field">From<input className="ta-input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label className="ta-field">To<input className="ta-input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!d && !err && <div className="ta-skel" />}
      {d && <>
        <div className="ta-grid g4">
          <div className="ta-card ta-kpi"><h3>Registrations</h3><div className="v">{fmt(d.registrations.total)}</div></div>
          <div className="ta-card ta-kpi"><h3>Reservations</h3><div className="v">{fmt(d.reservations.total)}</div><div className="d">{fmt(d.reservations.covers)} covers (active + completed)</div></div>
          <div className="ta-card ta-kpi"><h3>No-show rate</h3><div className="v">{d.reservations.no_show_rate == null ? '—' : `${d.reservations.no_show_rate}%`}</div><div className="d">No-shows ÷ (arrived + no-shows)</div></div>
          <div className="ta-card ta-kpi"><h3>QR / link scans</h3><div className="v">{fmt(d.campaigns.scans)}</div><div className="d">Live links only</div></div>
        </div>
        {d.coins && <div className="ta-grid g3">
          <div className="ta-card ta-kpi"><h3>Coin credit added</h3><div className="v">{usd(d.coins.credited_cents)}</div></div>
          <div className="ta-card ta-kpi"><h3>Coin value redeemed</h3><div className="v">{usd(d.coins.redeemed_cents)}</div></div>
          <div className="ta-card ta-kpi"><h3>Outstanding coin balance</h3><div className="v">{usd(d.coins.outstanding_cents)}</div><div className="d">Right now, not just this range</div></div>
        </div>}
        <div className="ta-grid g3">
          <div className="ta-card"><h3>Registrations by source</h3><Bars rows={d.registrations.by_source} /></div>
          <div className="ta-card"><h3>Registrations by status</h3><Bars rows={d.registrations.by_status} fmtK={label} /></div>
          <div className="ta-card"><h3>Scans by campaign</h3><Bars rows={d.campaigns.by_campaign} /></div>
          <div className="ta-card"><h3>Reservations by status</h3><Bars rows={d.reservations.by_status} fmtK={label} /></div>
          <div className="ta-card"><h3>Reservations by pool</h3><Bars rows={d.reservations.by_pool} fmtK={(x) => (x === 'public' ? 'Public' : 'VIP / Corporate')} /></div>
          <div className="ta-card"><h3>Waitlist requests</h3><p style={{ marginBottom: 8 }}><b>{fmt(d.waitlist.total)}</b> in range</p><Bars rows={d.waitlist.by_status} fmtK={label} /></div>
        </div>
        <div className="ta-grid g2">
          <div className="ta-card"><h3>Registrations per day</h3><Bars rows={d.registrations.by_day} k="date" /></div>
          <div className="ta-card"><h3>Covers per service day</h3><Bars rows={d.reservations.by_day} k="date" v="covers" /></div>
        </div>
      </>}
    </div>
  );
}
