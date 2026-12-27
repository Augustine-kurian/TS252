import { useEffect, useState, useCallback } from 'react';
import { api, label, usd, toCents, can, fmtDate } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const Pill = ({ s }) => <span className={`ta-pill ta-st-${s}`}>{label(s)}</span>;

function Detail({ m, privileges, user, onClose, onChange, show }) {
  const [err, setErr] = useState(''), [link, setLink] = useState(null), [code, setCode] = useState(null), [stock, setStock] = useState([]);
  const edit = can(user, 'vip.edit');
  useEffect(() => { if (can(user, 'coins.view') && !m.coin_id) api('/api/admin/coins?status=in_stock').then((d) => setStock(d.rows)).catch(() => {}); }, [m.coin_id, user]);
  const run = async (fn, msg) => { setErr(''); try { const r = await fn(); if (r?.link_path) setLink(location.origin + r.link_path); if (r?.activation_code) setCode(r.activation_code); show(msg); onChange(); } catch (e) { setErr(e.message); } };
  const patch = (b) => api(`/api/admin/vip/${m.id}`, { method: 'PATCH', body: b });
  const f = (e) => Object.fromEntries(new FormData(e.currentTarget));
  return (
    <aside className="ta-drawer" aria-label="VIP membership">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{m.full_name}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <div className="ta-card-vip"><b>TS252</b><div><div style={{ letterSpacing: '.2em', fontSize: 11, color: 'var(--tx2)' }}>MEMBER</div><div style={{ fontSize: 18 }}>{m.full_name}</div><div style={{ color: 'var(--tx2)', fontSize: 12 }}>{m.membership_no}{m.coin_serial ? ` · Coin ${m.coin_serial}` : ''}</div></div></div>
      <div><Pill s={m.status} /> <span style={{ color: 'var(--mute)', marginLeft: 8 }}>{m.email}</span></div>
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      {link && <div className="ta-code" role="status"><small>One-time activation link (shown once, expires in 7 days). Email delivery is not connected — share it yourself.</small><code style={{ wordBreak: 'break-all' }}>{link}</code><button className="ta-btn ghost" onClick={() => navigator.clipboard?.writeText(link)}>Copy link</button></div>}
      {code && <div className="ta-code" role="status"><small>Coin activation code — shown once.</small><b>{code}</b><button className="ta-btn ghost" onClick={() => setCode(null)}>I have recorded it</button></div>}
      {edit && <div className="ta-actions">
        {['draft', 'invited', 'pending_activation'].includes(m.status) && <button className="ta-btn" onClick={() => run(() => api(`/api/admin/vip/${m.id}/invite`, { method: 'POST', body: {} }), 'Activation link created')}>{m.status === 'draft' ? 'Invite' : 'New activation link'}</button>}
        {m.status === 'active' && <button className="ta-btn ghost" onClick={() => confirm('Suspend this membership?') && run(() => patch({ status: 'suspended' }), 'Suspended')}>Suspend</button>}
        {m.status === 'suspended' && <button className="ta-btn" onClick={() => run(() => patch({ status: 'active' }), 'Reinstated')}>Reinstate</button>}
        {!['revoked', 'expired'].includes(m.status) && <button className="ta-btn ghost" onClick={() => confirm('Revoke this membership? This cannot be undone.') && run(() => patch({ status: 'revoked' }), 'Revoked')}>Revoke</button>}</div>}
      {edit && m.status !== 'revoked' && <form onSubmit={(e) => { e.preventDefault(); const v = e.currentTarget; const fd = new FormData(v); run(() => patch({ privileges: fd.getAll('priv'), relationship_manager: fd.get('rm'), guest_allowance: Number(fd.get('allow')), benefits: fd.get('benefits'), instructions: fd.get('instr') }), 'Saved'); }} style={{ display: 'grid', gap: 10 }}>
        <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Privileges</h3>
        <div className="ta-flags">{privileges.map((p) => <label key={p}><input type="checkbox" name="priv" value={p} defaultChecked={m.privileges.includes(p)} /> {label(p)}</label>)}</div>
        <div className="ta-formgrid"><label className="ta-field">Relationship manager<input className="ta-input" name="rm" defaultValue={m.relationship_manager || ''} /></label><label className="ta-field">Guest allowance<input className="ta-input" name="allow" type="number" min="0" max="20" defaultValue={m.guest_allowance} /></label></div>
        <label className="ta-field">Complimentary benefits<input className="ta-input" name="benefits" defaultValue={m.benefits || ''} /></label><label className="ta-field">Special instructions<input className="ta-input" name="instr" defaultValue={m.instructions || ''} /></label><button className="ta-btn ghost">Save changes</button></form>}
      {can(user, 'coins.manage') && !m.coin_id && !['revoked', 'expired'].includes(m.status) && stock.length > 0 && <form onSubmit={(e) => { e.preventDefault(); const v = f(e); run(() => api(`/api/admin/coins/${v.coin}/assign`, { method: 'POST', body: { membership_id: m.id, face_value_cents: v.value ? toCents(v.value) : undefined } }), 'Coin assigned'); }} style={{ display: 'grid', gap: 8 }}>
        <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Issue a coin</h3>
        <select className="ta-input" name="coin">{stock.slice(0, 100).map((c) => <option key={c.id} value={c.id}>{c.serial}</option>)}</select><input className="ta-input" name="value" placeholder="Value in USD (optional)" /><button className="ta-btn ghost">Assign coin</button></form>}
      <p className="ta-sub" style={{ fontSize: 12 }}>Created {fmtDate(m.created_at)}{m.activation_date ? ` · activated ${fmtDate(m.activation_date)}` : ''}</p>
    </aside>
  );
}

export default function Vip({ user }) {
  const [data, setData] = useState(null), [err, setErr] = useState(''), [sel, setSel] = useState(null), [creating, setCreating] = useState(false);
  const [toast, show] = useToast();
  const load = useCallback(() => api('/api/admin/vip').then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  async function create(e) {
    e.preventDefault(); const fd = new FormData(e.currentTarget), v = Object.fromEntries(fd);
    try { await api('/api/admin/vip', { method: 'POST', body: { ...v, guest_allowance: Number(v.guest_allowance) || 0, privileges: fd.getAll('priv') } }); show('Membership created'); setCreating(false); load(); } catch (x) { show(x.message); }
  }
  const cur = data?.rows.find((r) => r.id === sel);
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>VIP members</h1><p className="ta-sub">Personal-invitation memberships. Activation is by one-time link or coin.</p></div>{can(user, 'vip.edit') && <button className="ta-btn" onClick={() => setCreating(true)}>New membership</button>}</div>
      {err && <div className="ta-card ta-err">{err} <button className="ta-btn ghost" onClick={load}>Retry</button></div>}
      {!data && !err && <div className="ta-skel" />}
      {data && (data.rows.length === 0 ? <div className="ta-card ta-empty">No VIP memberships yet.</div> : (
        <div className="ta-tablewrap"><table><thead><tr><th>Member</th><th>Membership</th><th>Status</th><th>Coin</th><th>Relationship manager</th><th>Privileges</th></tr></thead>
          <tbody>{data.rows.map((r) => <tr key={r.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setSel(r.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(r.id)}><td>{r.full_name}<small style={{ display: 'block', color: 'var(--mute)' }}>{r.email}</small></td><td>{r.membership_no}</td><td><Pill s={r.status} /></td><td>{r.coin_serial || '—'}</td><td>{r.relationship_manager || '—'}</td><td>{r.privileges.length}</td></tr>)}</tbody></table></div>))}
      {creating && data && <aside className="ta-drawer"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">New membership</h2><button className="ta-btn ghost" onClick={() => setCreating(false)}>Close</button></div>
        <form onSubmit={create} style={{ display: 'grid', gap: 10 }}>
          <div className="ta-formgrid"><label className="ta-field">Name<input className="ta-input" name="guest_name" required /></label><label className="ta-field">Email<input className="ta-input" name="email" type="email" required /></label><label className="ta-field">Phone<input className="ta-input" name="phone" /></label><label className="ta-field">Invited by<input className="ta-input" name="invited_by" /></label><label className="ta-field">Relationship manager<input className="ta-input" name="relationship_manager" /></label><label className="ta-field">Guest allowance<input className="ta-input" name="guest_allowance" type="number" min="0" max="20" defaultValue="0" /></label></div>
          <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Privileges</h3><div className="ta-flags">{data.privileges.map((p) => <label key={p}><input type="checkbox" name="priv" value={p} /> {label(p)}</label>)}</div>
          <button className="ta-btn">Create (draft)</button></form></aside>}
      {cur && !creating && <Detail key={cur.id + cur.status + cur.coin_id} m={cur} privileges={data.privileges} user={user} onClose={() => setSel(null)} onChange={load} show={show} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
