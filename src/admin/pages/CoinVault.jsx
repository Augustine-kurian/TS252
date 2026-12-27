import { useEffect, useState, useCallback } from 'react';
import { api, fmtDate, label, usd, toCents, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const Pill = ({ s }) => <span className={`ta-pill ta-st-${s}`}>{label(s)}</span>;
const TYPES = ['vip', 'corporate', 'complimentary', 'management_gift', 'limited_edition'];

function Batch({ onDone, onClose }) {
  const [err, setErr] = useState('');
  async function go(e) {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const body = f.serials?.trim() ? { serials: f.serials.split(/[\s,]+/).filter(Boolean), coin_type: f.coin_type, manufactured_on: f.manufactured_on, note: f.note } : { quantity: Number(f.quantity), prefix: f.prefix, coin_type: f.coin_type, manufactured_on: f.manufactured_on, note: f.note };
      const r = await api('/api/admin/coins/batches', { method: 'POST', body }); onDone(`Batch ${r.batch_no}: ${r.count} coins (${r.first} – ${r.last})`);
    } catch (x) { setErr(x.message); }
  }
  return (
    <aside className="ta-drawer" aria-label="Create batch"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">Create batch</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <form onSubmit={go} style={{ display: 'grid', gap: 12 }}>
        <div className="ta-formgrid"><label className="ta-field">Quantity<input className="ta-input" name="quantity" type="number" min="1" max="500" defaultValue="10" /></label><label className="ta-field">Serial prefix<input className="ta-input" name="prefix" defaultValue="TS252" /></label>
          <label className="ta-field">Coin type<select className="ta-input" name="coin_type">{TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></label><label className="ta-field">Manufactured on<input className="ta-input" name="manufactured_on" type="date" /></label></div>
        <label className="ta-field">…or paste serial numbers to import (overrides quantity)<textarea className="ta-input" name="serials" rows="3" placeholder="TS252-0101, TS252-0102" /></label>
        <label className="ta-field">Note<input className="ta-input" name="note" maxLength={300} /></label>
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}<button className="ta-btn">Create coins</button></form></aside>
  );
}

function Detail({ id, user, onClose, onChange, show }) {
  const [d, setD] = useState(null), [err, setErr] = useState(''), [code, setCode] = useState(null), [key, setKey] = useState(() => crypto.randomUUID());
  const load = useCallback(() => api(`/api/admin/coins/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <aside className="ta-drawer">{err || 'Loading…'}</aside>;
  const c = d.coin;
  const run = async (fn, msg) => { setErr(''); try { const r = await fn(); if (r?.activation_code) setCode(r.activation_code); show(msg); await load(); onChange(); return r; } catch (e) { setErr(e.message); } };
  const f = (e) => Object.fromEntries(new FormData(e.currentTarget));
  const post = (p, b) => api(`/api/admin/coins/${id}/${p}`, { method: 'POST', body: b || {} });
  return (
    <aside className="ta-drawer" aria-label="Coin details">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{c.serial}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <div><Pill s={c.status} /> <span style={{ color: 'var(--mute)', marginLeft: 8 }}>{label(c.coin_type)}</span></div>
      {code && <div className="ta-code" role="status"><small>Activation code — shown once. Give it to the holder now.</small><b>{code}</b><button className="ta-btn ghost" onClick={() => setCode(null)}>I have recorded it</button></div>}
      <div><div className="ta-row"><span>Balance</span><b>{usd(c.balance_cents)}</b></div><div className="ta-row"><span>Face value</span><span>{usd(c.face_value_cents)}</span></div><div className="ta-row"><span>Holder</span><span>{c.holder_name || '—'}</span></div><div className="ta-row"><span>Corporate</span><span>{c.corporate_name || '—'}</span></div><div className="ta-row"><span>Expires</span><span>{c.expires_at || 'No expiry'}</span></div></div>
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      {can(user, 'coins.manage') && ['in_stock', 'reserved'].includes(c.status) && (
        <form onSubmit={(e) => { e.preventDefault(); const v = f(e); run(() => post('assign', { guest_name: v.guest_name, email: v.email, face_value_cents: c.status === 'in_stock' && v.value ? toCents(v.value) : undefined }), 'Coin assigned'); }} style={{ display: 'grid', gap: 8 }}>
          <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Assign to a holder</h3>
          <input className="ta-input" name="guest_name" placeholder="Holder name" required /><input className="ta-input" name="email" type="email" placeholder="Holder email" required />
          {c.status === 'in_stock' && <input className="ta-input" name="value" placeholder="Value in USD (optional, e.g. 200)" />}<button className="ta-btn">Assign</button></form>)}
      <div className="ta-actions">
        {can(user, 'coins.manage') && c.status === 'issued' && <button className="ta-btn ghost" onClick={() => run(() => post('deliver'), 'Marked delivered')}>Mark delivered</button>}
        {can(user, 'coins.manage') && ['issued', 'delivered'].includes(c.status) && <form onSubmit={(e) => { e.preventDefault(); run(() => post('activate', { code: f(e).code }), 'Coin activated'); }} className="ta-actions"><input className="ta-input" style={{ width: 150 }} name="code" placeholder="Activation code" required /><button className="ta-btn">Activate</button></form>}
      </div>
      {can(user, 'coins.redeem') && ['activated', 'partially_redeemed'].includes(c.status) && (
        <form onSubmit={(e) => { e.preventDefault(); const v = f(e), a = toCents(v.amount); if (!(a > 0)) return setErr('Enter an amount.'); if (!confirm(`Redeem ${usd(a)} from ${c.serial}?`)) return; run(async () => { const r = await api(`/api/admin/coins/${id}/redeem`, { method: 'POST', body: { amount_cents: a, note: v.note, idempotency_key: key } }); setKey(crypto.randomUUID()); return r; }, 'Redeemed'); }} style={{ display: 'grid', gap: 8 }}>
          <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Redeem credit</h3>
          <div className="ta-formgrid"><input className="ta-input" name="amount" placeholder="Amount in USD" required /><input className="ta-input" name="note" placeholder="Bill / note" /></div><button className="ta-btn">Redeem</button></form>)}
      {can(user, 'coins.credit') && ['issued', 'delivered', 'activated', 'partially_redeemed', 'fully_redeemed'].includes(c.status) && (
        <form onSubmit={(e) => { e.preventDefault(); const v = f(e); run(() => post('credit', { amount_cents: toCents(v.amount), note: v.note }), 'Credit added'); }} style={{ display: 'grid', gap: 8 }}>
          <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Add approved credit</h3>
          <div className="ta-formgrid"><input className="ta-input" name="amount" placeholder="Amount in USD" required /><input className="ta-input" name="note" placeholder="Reason (required)" required /></div><button className="ta-btn ghost">Add credit</button></form>)}
      {can(user, 'coins.manage') && (
        <div className="ta-actions">
          {c.status === 'blocked' ? <button className="ta-btn ghost" onClick={() => run(() => post('unblock'), 'Unblocked')}>Unblock</button> : !['replaced', 'retired', 'lost', 'in_stock'].includes(c.status) && <>
            <button className="ta-btn ghost" onClick={() => confirm('Block this coin?') && run(() => post('status', { status: 'blocked' }), 'Blocked')}>Block</button>
            <button className="ta-btn ghost" onClick={() => confirm('Mark this coin lost? This cannot be undone.') && run(() => post('status', { status: 'lost' }), 'Marked lost')}>Mark lost</button></>}
          {['issued', 'delivered', 'activated', 'partially_redeemed', 'blocked', 'lost'].includes(c.status) && <form onSubmit={(e) => { e.preventDefault(); run(() => post('replace', { new_serial: f(e).new_serial }), 'Coin replaced'); }} className="ta-actions"><input className="ta-input" style={{ width: 150 }} name="new_serial" placeholder="In-stock serial" required /><button className="ta-btn ghost">Replace</button></form>}
        </div>)}
      <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase', marginBottom: 8 }}>Ledger (cannot be edited)</h3>
        {d.transactions.length === 0 ? <p className="ta-sub">No transactions.</p> : d.transactions.map((t, i) => <div className="ta-row" key={i}><span>{label(t.kind)}{t.note ? ` · ${t.note}` : ''}<small style={{ display: 'block', color: 'var(--mute)' }}>{fmtDate(t.at)}</small></span><span>{t.amount_cents > 0 ? '+' : ''}{usd(t.amount_cents)} → {usd(t.balance_after_cents)}</span></div>)}</div>
      <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase', marginBottom: 8 }}>History</h3>
        {d.events.map((e, i) => <div className="ta-row" key={i}><span>{label(e.kind)}{e.note ? ` · ${e.note}` : ''}</span><span style={{ color: 'var(--mute)' }}>{e.by_name || 'system'} · {fmtDate(e.at)}</span></div>)}</div>
    </aside>
  );
}

export default function CoinVault({ user }) {
  const [data, setData] = useState(null), [q, setQ] = useState(''), [status, setStatus] = useState(''), [err, setErr] = useState('');
  const [sel, setSel] = useState(null), [batch, setBatch] = useState(false), [verify, setVerify] = useState(null);
  const [toast, show] = useToast();
  const load = useCallback(() => api(`/api/admin/coins?${new URLSearchParams({ q, status })}`).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)), [q, status]);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load]);
  async function doVerify(e) {
    e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget));
    try { setVerify(await api('/api/admin/coins/verify', { method: 'POST', body: v })); } catch (x) { setVerify({ valid: false, reason: x.message }); }
  }
  const s = data?.stats;
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>The Coin Vault</h1><p className="ta-sub">Every physical coin, its holder and its balance. Balances change only through the ledger.</p></div>
        <div className="ta-actions">{can(user, 'coins.export') && <a className="ta-btn ghost" href="/api/admin/coins/export.csv">Export CSV</a>}{can(user, 'coins.manage') && <button className="ta-btn" onClick={() => setBatch(true)}>Create batch</button>}</div></div>
      {err && <div className="ta-card ta-err">{err} <button className="ta-btn ghost" onClick={load}>Retry</button></div>}
      {s && <div className="ta-stats">{[['Manufactured', s.manufactured], ['In stock', s.available], ['Issued', s.issued], ['Activated', s.activated], ['Fully redeemed', s.redeemed], ['Blocked', s.blocked], ['Outstanding', usd(s.outstanding_cents)]].map(([k, v]) => <div className="ta-card" key={k}><h3>{k}</h3><div className="v">{v}</div></div>)}</div>}
      {can(user, 'coins.verify') && <form className="ta-card ta-tools" onSubmit={doVerify}><b>Verify a coin</b><input className="ta-input" style={{ maxWidth: 200 }} name="serial" placeholder="Serial" required /><input className="ta-input" style={{ maxWidth: 180 }} name="code" placeholder="Activation code (optional)" /><button className="ta-btn ghost">Verify</button>
        {verify && (verify.valid ? <span role="status">{verify.coin.serial}: <Pill s={verify.coin.status} /> {verify.coin.holder_name || verify.coin.corporate_name || ''} · balance {usd(verify.coin.balance_cents)} · {verify.redeemable ? 'can be redeemed' : 'cannot be redeemed'}</span> : <span role="alert" style={{ color: 'var(--err)' }}>{verify.reason}</span>)}</form>}
      <div className="ta-tools"><input className="ta-input" style={{ maxWidth: 280 }} placeholder="Search serial, holder, company" aria-label="Search coins" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="ta-input" style={{ maxWidth: 200 }} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{['in_stock', 'reserved', 'issued', 'delivered', 'activated', 'partially_redeemed', 'fully_redeemed', 'lost', 'blocked', 'replaced', 'retired'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select></div>
      {!data && !err && <div className="ta-skel" />}
      {data && (data.rows.length === 0 ? <div className="ta-card ta-empty">{q || status ? 'No coins match.' : 'No coins yet. Create a batch to add physical coins to the vault.'}</div> : (
        <div className="ta-tablewrap"><table><thead><tr><th>Serial</th><th>Type</th><th>Status</th><th>Holder</th><th>Batch</th><th>Face</th><th>Balance</th></tr></thead>
          <tbody>{data.rows.map((r) => <tr key={r.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setSel(r.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(r.id)}><td>{r.serial}</td><td>{label(r.coin_type)}</td><td><Pill s={r.status} /></td><td>{r.holder_name || r.corporate_name || '—'}</td><td>{r.batch_no}</td><td>{usd(r.face_value_cents)}</td><td>{usd(r.balance_cents)}</td></tr>)}</tbody></table></div>))}
      {batch && <Batch onClose={() => setBatch(false)} onDone={(m) => { setBatch(false); show(m); load(); }} />}
      {sel && !batch && <Detail id={sel} user={user} onClose={() => setSel(null)} onChange={load} show={show} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
