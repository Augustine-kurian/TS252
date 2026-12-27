import { useEffect, useState, useCallback } from 'react';
import { api, label, usd, toCents, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const Pill = ({ s }) => <span className={`ta-pill ta-st-${s}`}>{label(s)}</span>;
const H = ({ children }) => <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase', margin: '8px 0' }}>{children}</h3>;

function Account({ id, packages, user, onClose, onChange, show }) {
  const [d, setD] = useState(null), [err, setErr] = useState(''), [code, setCode] = useState(null);
  const load = useCallback(() => api(`/api/admin/corporate/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <aside className="ta-drawer">{err || 'Loading…'}</aside>;
  const run = async (fn, msg) => { setErr(''); try { const r = await fn(); if (r?.activation_code) setCode({ code: r.activation_code }); show(msg); await load(); onChange(); } catch (e) { setErr(e.message); } };
  const f = (e) => Object.fromEntries(new FormData(e.currentTarget));
  const a = d.account, sm = d.summary, free = d.coins.filter((c) => c.status === 'reserved' && !c.holder_name);
  return (
    <aside className="ta-drawer" aria-label="Corporate account">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{a.name}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <div><span style={{ color: 'var(--mute)' }}>{a.corp_no}</span> · {a.contact_name || 'No contact'} {a.contact_email ? `· ${a.contact_email}` : ''}</div>
      <div><div className="ta-row"><span>Package value ordered</span><b>{usd(sm.ordered_cents)}</b></div><div className="ta-row"><span>Payments recorded</span><b>{usd(sm.paid_cents)}</b></div><div className="ta-row"><span>Coin value allocated</span><b>{usd(sm.coin_value_cents)}</b></div><div className="ta-row"><span>Redeemed</span><b>{usd(sm.redeemed_cents)}</b></div><div className="ta-row"><span>Outstanding balance</span><b>{usd(sm.outstanding_cents)}</b></div><div className="ta-row"><span>Coins assigned</span><b>{sm.coins_assigned} / {sm.coins_allocated}</b></div></div>
      <p className="ta-sub" style={{ fontSize: 12 }}>Redemptions use up prepaid balance; they are not new revenue.</p>
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      {code && <div className="ta-code" role="status"><small>Activation code — shown once. Give it to the recipient now.</small><b>{code.code}</b><button className="ta-btn ghost" onClick={() => setCode(null)}>I have recorded it</button></div>}
      <H>Orders</H>
      {d.orders.length === 0 && <p className="ta-sub">No orders yet.</p>}
      {d.orders.map((o) => (
        <div className="ta-card" key={o.id} style={{ padding: 14, display: 'grid', gap: 8 }}>
          <div className="ta-tools" style={{ justifyContent: 'space-between' }}><b>{o.order_no} · {o.package_name}</b><Pill s={o.status} /></div>
          <span>{o.coins_qty} × {usd(o.face_value_cents)} for {usd(o.price_cents)} · paid {usd(o.paid_cents)}{o.invoice_no ? ` · ${o.invoice_no}` : ''}</span>
          <div className="ta-actions">
            {can(user, 'corporate.edit') && o.status === 'draft' && <button className="ta-btn" onClick={() => run(() => api(`/api/admin/corporate/orders/${o.id}/invoice`, { method: 'POST', body: {} }), 'Invoice generated')}>Generate invoice</button>}
            {can(user, 'corporate.payment') && o.status === 'invoiced' && <form className="ta-actions" onSubmit={(e) => { e.preventDefault(); const v = f(e); run(() => api(`/api/admin/corporate/orders/${o.id}/payment`, { method: 'POST', body: { amount_cents: toCents(v.amount), method: v.method, reference: v.reference } }), 'Payment recorded'); }}><input className="ta-input" style={{ width: 110 }} name="amount" placeholder="USD" defaultValue={((o.price_cents - o.paid_cents) / 100).toFixed(2)} /><input className="ta-input" style={{ width: 100 }} name="method" placeholder="Method" defaultValue="wire" /><input className="ta-input" style={{ width: 120 }} name="reference" placeholder="Reference" /><button className="ta-btn">Record payment</button></form>}
            {can(user, 'coins.manage') && !o.allocated && (o.status === 'paid' || (o.status === 'invoiced' && o.price_cents === 0)) && <button className="ta-btn" onClick={() => run(() => api(`/api/admin/corporate/orders/${o.id}/allocate`, { method: 'POST', body: {} }), 'Coins allocated')}>Allocate coins</button>}
          </div>
          {o.status !== 'draft' && o.status !== 'paid' && <small style={{ color: 'var(--mute)' }}>Payments are recorded manually; no payment provider is connected.</small>}
        </div>))}
      {can(user, 'corporate.edit') && (
        <form onSubmit={(e) => { e.preventDefault(); const v = f(e); run(() => api(`/api/admin/corporate/${id}/orders`, { method: 'POST', body: v.package_id ? { package_id: v.package_id } : { name: 'Custom', coins_qty: Number(v.qty), face_value_cents: toCents(v.face), price_cents: toCents(v.price) } }), 'Order created'); }} style={{ display: 'grid', gap: 8 }}>
          <H>New order</H>
          <select className="ta-input" name="package_id"><option value="">Custom (fill in below)</option>{packages.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} — {p.coins_qty} × {usd(p.face_value_cents)} = {usd(p.price_cents)}</option>)}</select>
          <div className="ta-formgrid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}><input className="ta-input" name="qty" placeholder="Coins" /><input className="ta-input" name="face" placeholder="Value USD" /><input className="ta-input" name="price" placeholder="Price USD" /></div><button className="ta-btn ghost">Create order</button></form>)}
      <H>Coins</H>
      {can(user, 'coins.manage') && free.length > 0 && <form onSubmit={(e) => { e.preventDefault(); const v = f(e); run(() => api(`/api/admin/coins/${v.coin}/assign`, { method: 'POST', body: { guest_name: v.name, email: v.email } }), 'Recipient assigned'); }} style={{ display: 'grid', gap: 8 }}>
        <select className="ta-input" name="coin">{free.map((c) => <option key={c.id} value={c.id}>{c.serial} · {usd(c.balance_cents)}</option>)}</select>
        <div className="ta-formgrid"><input className="ta-input" name="name" placeholder="Recipient name" required /><input className="ta-input" name="email" type="email" placeholder="Recipient email" required /></div><button className="ta-btn ghost">Assign recipient</button></form>}
      {d.coins.length === 0 ? <p className="ta-sub">No coins allocated yet.</p> : d.coins.map((c) => <div className="ta-row" key={c.id}><span>{c.serial} <span style={{ color: 'var(--mute)' }}>· {c.holder_name || 'unassigned'}</span></span><span><Pill s={c.status} /> {usd(c.balance_cents)}</span></div>)}
      <a className="ta-btn ghost" href={`/api/admin/corporate/${id}/statement.csv`} style={{ textAlign: 'center' }}>Download statement (CSV)</a>
    </aside>
  );
}

export default function Corporate({ user }) {
  const [data, setData] = useState(null), [err, setErr] = useState(''), [sel, setSel] = useState(null), [form, setForm] = useState(null);
  const [toast, show] = useToast();
  const load = useCallback(() => api('/api/admin/corporate').then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  async function create(e) {
    e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (form === 'account') await api('/api/admin/corporate', { method: 'POST', body: v });
      else await api('/api/admin/corporate/packages', { method: 'POST', body: { name: v.name, coins_qty: Number(v.coins_qty), face_value_cents: toCents(v.face), price_cents: toCents(v.price), validity_days: v.validity_days ? Number(v.validity_days) : null, transferable: v.transferable === 'on', terms: v.terms } });
      show('Saved'); setForm(null); load();
    } catch (x) { show(x.message); }
  }
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>Corporate accounts</h1><p className="ta-sub">Prepaid coin packages for companies. Package → invoice → payment → coins → recipients.</p></div>
        {can(user, 'corporate.edit') && <div className="ta-actions"><button className="ta-btn ghost" onClick={() => setForm('package')}>New package</button><button className="ta-btn" onClick={() => setForm('account')}>New account</button></div>}</div>
      {err && <div className="ta-card ta-err">{err} <button className="ta-btn ghost" onClick={load}>Retry</button></div>}
      {!data && !err && <div className="ta-skel" />}
      {data && (data.rows.length === 0 ? <div className="ta-card ta-empty">No corporate accounts yet.</div> : (
        <div className="ta-tablewrap"><table><thead><tr><th>Company</th><th>Contact</th><th>Coins</th><th>Paid</th><th>Redeemed</th><th>Outstanding</th><th>Status</th></tr></thead>
          <tbody>{data.rows.map((r) => <tr key={r.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setSel(r.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(r.id)}><td>{r.name}<small style={{ display: 'block', color: 'var(--mute)' }}>{r.corp_no}</small></td><td>{r.contact_name || '—'}</td><td>{r.coins_assigned}/{r.coins_allocated}</td><td>{usd(r.paid_cents)}</td><td>{usd(r.redeemed_cents)}</td><td>{usd(r.outstanding_cents)}</td><td><Pill s={r.status} /></td></tr>)}</tbody></table></div>))}
      {data && data.packages.length > 0 && <div className="ta-card"><h3>Packages</h3>{data.packages.map((p) => <div className="ta-row" key={p.id}><span>{p.name}</span><span>{p.coins_qty} × {usd(p.face_value_cents)} = {usd(p.price_cents)}{p.validity_days ? ` · ${p.validity_days} days` : ''}</span></div>)}</div>}
      {form && <aside className="ta-drawer"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{form === 'account' ? 'New corporate account' : 'New package'}</h2><button className="ta-btn ghost" onClick={() => setForm(null)}>Close</button></div>
        <form onSubmit={create} style={{ display: 'grid', gap: 10 }}>
          {form === 'account' ? <><label className="ta-field">Company name<input className="ta-input" name="name" required /></label><div className="ta-formgrid"><label className="ta-field">Industry<input className="ta-input" name="industry" /></label><label className="ta-field">Account manager<input className="ta-input" name="account_manager" /></label><label className="ta-field">Contact person<input className="ta-input" name="contact_name" /></label><label className="ta-field">Designation<input className="ta-input" name="contact_title" /></label><label className="ta-field">Contact email<input className="ta-input" name="contact_email" type="email" /></label><label className="ta-field">Contact phone<input className="ta-input" name="contact_phone" /></label></div><label className="ta-field">Office address<input className="ta-input" name="address" /></label><label className="ta-field">Billing address<input className="ta-input" name="billing_address" /></label></>
            : <><label className="ta-field">Package name<input className="ta-input" name="name" required placeholder="e.g. Package B" /></label><div className="ta-formgrid"><label className="ta-field">Coins<input className="ta-input" name="coins_qty" type="number" min="1" required /></label><label className="ta-field">Value per coin (USD)<input className="ta-input" name="face" required /></label><label className="ta-field">Package price (USD)<input className="ta-input" name="price" required /></label><label className="ta-field">Valid for (days)<input className="ta-input" name="validity_days" type="number" /></label></div><label style={{ display: 'flex', gap: 8 }}><input type="checkbox" name="transferable" /> Transferable</label><label className="ta-field">Terms<input className="ta-input" name="terms" /></label></>}
          <button className="ta-btn">Save</button></form></aside>}
      {sel && !form && data && <Account id={sel} packages={data.packages} user={user} onClose={() => setSel(null)} onChange={load} show={show} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
