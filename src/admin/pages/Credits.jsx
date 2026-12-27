import { useEffect, useState, useCallback } from 'react';
import { api, fmt, fmtDate, usd, can } from '../api.js';

export default function Credits({ user }) {
  const [kind, setKind] = useState(''), [page, setPage] = useState(1), [d, setD] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); api(`/api/admin/credits?${new URLSearchParams({ kind, page })}`).then(setD).catch((e) => setErr(e.message)); }, [kind, page]);
  useEffect(() => { load(); }, [load]);
  const pages = d ? Math.max(1, Math.ceil(d.total / d.size)) : 1;
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>Credits & redemptions</h1><p className="ta-sub">Every entry in the coin ledger. Entries are permanent: corrections are new entries, never edits.</p></div>
        {can(user, 'coins.export') && <a className="ta-btn ghost" href="/api/admin/credits/export.csv">Export ledger CSV</a>}</div>
      {d && <div className="ta-grid g3">
        <div className="ta-card ta-kpi"><h3>Credit added</h3><div className="v">{usd(d.credited_cents)}</div></div>
        <div className="ta-card ta-kpi"><h3>Redeemed</h3><div className="v">{usd(d.redeemed_cents)}</div></div>
        <div className="ta-card ta-kpi"><h3>Outstanding on coins</h3><div className="v">{usd(d.outstanding_cents)}</div><div className="d">Owed to holders right now</div></div></div>}
      <div className="ta-tools"><div className="ta-seg" role="group" aria-label="Entry type">{[['', 'All'], ['credit', 'Credits'], ['redemption', 'Redemptions']].map(([k, t]) => <button key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => { setKind(k); setPage(1); }}>{t}</button>)}</div></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!d && !err && <div className="ta-skel" />}
      {d && (d.rows.length === 0 ? <div className="ta-card ta-empty">No ledger entries yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>When</th><th>Type</th><th>Coin</th><th>Holder</th><th>Amount</th><th>Balance after</th><th>Reservation</th><th>By</th></tr></thead><tbody>{d.rows.map((r) => <tr key={r.id}><td>{fmtDate(r.at)}</td><td>{r.amount_cents >= 0 ? 'Credit' : 'Redemption'}</td><td>{r.serial}</td><td>{r.holder || r.corporate || '—'}</td><td style={{ color: r.amount_cents < 0 ? 'var(--warn)' : 'var(--ok)' }}>{r.amount_cents < 0 ? '−' : '+'}{usd(Math.abs(r.amount_cents))}</td><td>{usd(r.balance_after_cents)}</td><td>{r.reservation || '—'}</td><td>{r.staff || 'system'}</td></tr>)}</tbody></table></div>)}
      {d && d.total > d.size && <div className="ta-tools"><button className="ta-btn ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {pages} · {fmt(d.total)} entries</span><button className="ta-btn ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div>}
    </div>
  );
}
