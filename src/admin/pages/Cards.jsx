import { useCallback, useEffect, useState } from 'react';
import { api, label, can, fmtDate } from '../api.js';
import { useToast } from '../AdminApp.jsx';
import { Logo } from './Board.jsx';

export default function Cards({ user }) {
  const [tab, setTab] = useState('inventory'), [f, setF] = useState({ q: '', org: '', status: '' });
  const [d, setD] = useState(null), [acts, setActs] = useState(null), [orgs, setOrgs] = useState([]), [err, setErr] = useState('');
  const [toast, show] = useToast();
  const load = useCallback(() => {
    setErr('');
    Promise.all([api(`/api/admin/cards?${new URLSearchParams(f)}`), api('/api/admin/activations'), api('/api/admin/organizations')])
      .then(([c, a, o]) => { setD(c); setActs(a.rows); setOrgs(o.rows); }).catch((e) => setErr(e.message));
  }, [f]);
  useEffect(() => { load(); }, [load]);
  const may = can(user, 'cards.manage');
  const run = async (path, body, msg, method = 'POST') => { try { const r = await api(path, { method, body }); show(typeof msg === 'function' ? msg(r) : msg); load(); return true; } catch (e) { show(e.message); return false; } };
  const form = (fn) => async (e) => { e.preventDefault(); const el = e.currentTarget; if (await fn(Object.fromEntries(new FormData(el)))) el.reset(); };
  const orgSelect = (name, first) => <select className="ta-input" name={name} aria-label="Organization">{first}{orgs.filter((o) => o.org_code).map((o) => <option key={o.id} value={o.id}>{o.name} ({o.org_code})</option>)}</select>;
  const holder = (c) => {
    const name = window.prompt(`Holder name for ${c.code} (blank clears)`, c.holder_name || ''); if (name === null) return;
    const email = window.prompt('Holder email', c.holder_email || ''); if (email === null) return;
    run(`/api/admin/cards/${c.id}`, { holder_name: name, holder_email: email }, 'Holder saved', 'PATCH');
  };
  const pending = acts?.filter((a) => a.status === 'pending').length || 0;
  return (
    <div className="ta-page">
      <div><h1>Membership cards</h1><p className="ta-sub">Every card has one unique code. Allocate to organizations, then members activate their own.</p></div>
      <div className="ta-seg" role="group" aria-label="View"><button className={tab === 'inventory' ? 'on' : ''} aria-pressed={tab === 'inventory'} onClick={() => setTab('inventory')}>Inventory</button><button className={tab === 'activations' ? 'on' : ''} aria-pressed={tab === 'activations'} onClick={() => setTab('activations')}>Activations{pending ? ` (${pending} waiting)` : ''}</button></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!d && !err && <div className="ta-skel" />}
      {tab === 'inventory' && d && <>
        {may && <div className="ta-grid g3">
          <form className="ta-card" style={{ display: 'grid', gap: 10, alignContent: 'start' }} onSubmit={form((v) => run('/api/admin/cards/generate', { org_id: v.org_id, quantity: Number(v.quantity), kind: v.org_id === '' ? v.kind : undefined }, (r) => `${r.count} cards created: ${r.first} to ${r.last}`))}>
            <h3>Generate cards</h3>{orgSelect('org_id', <option value="">Not allocated to an organization</option>)}
            <select className="ta-input" name="kind" aria-label="Type when not allocated"><option value="individual">If not allocated: individual members</option><option value="generic">If not allocated: pre-printed stock</option></select>
            <input className="ta-input" name="quantity" type="number" min="1" max="5000" placeholder="Quantity" aria-label="Quantity" required /><button className="ta-btn">Generate</button>
          </form>
          <form className="ta-card" style={{ display: 'grid', gap: 10, alignContent: 'start' }} onSubmit={form((v) => run('/api/admin/cards/register', v, (r) => `${r.count} serials registered`))}>
            <h3>Register pre-printed serials</h3><textarea className="ta-input" name="serials" rows={4} aria-label="Serial numbers" placeholder="One serial per line" required /><button className="ta-btn">Register</button>
          </form>
          <form className="ta-card" style={{ display: 'grid', gap: 10, alignContent: 'start' }} onSubmit={form((v) => run('/api/admin/cards/allocate', v, (r) => `${r.count} cards allocated`))}>
            <h3>Allocate a serial range</h3>{orgSelect('org_id', null)}
            <input className="ta-input" name="from" placeholder="First serial" aria-label="First serial" required /><input className="ta-input" name="to" placeholder="Last serial" aria-label="Last serial" required /><button className="ta-btn">Allocate</button>
          </form>
        </div>}
        <div className="ta-tools">
          <input className="ta-input" style={{ maxWidth: 260 }} placeholder="Code, name or email" aria-label="Search cards" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <select className="ta-input" style={{ maxWidth: 240 }} aria-label="Organization filter" value={f.org} onChange={(e) => setF({ ...f, org: e.target.value })}><option value="">All organizations</option><option value="none">Unallocated</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
          <select className="ta-input" style={{ maxWidth: 170 }} aria-label="Status filter" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All statuses</option>{['available', 'pending', 'activated', 'blocked'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
          <span className="ta-sub">{d.total} cards{d.total > d.rows.length ? `, showing ${d.rows.length}` : ''}</span>
        </div>
        {d.rows.length === 0 ? <div className="ta-card ta-empty">No cards match.</div> : <div className="ta-tablewrap"><table><thead><tr><th>Code</th><th>Type</th><th>Organization</th><th>Holder</th><th>Status</th><th>Valid until</th><th>Actions</th></tr></thead>
          <tbody>{d.rows.map((c) => <tr key={c.id}><td>{c.code}{c.serial !== c.code && <small style={{ display: 'block', color: 'var(--mute)' }}>serial {c.serial}</small>}</td><td>{label(c.card_type)}</td><td>{c.org_name ? <><Logo src={c.org_logo} name={c.org_name} /> {c.org_name}</> : '—'}</td><td>{c.holder_name || <span style={{ color: 'var(--mute)' }}>Unassigned</span>}<small style={{ display: 'block', color: 'var(--mute)' }}>{c.holder_email}</small></td><td><span className={`ta-pill ta-st-${c.status === 'available' ? 'draft' : c.status}`}>{c.expired ? 'Expired' : label(c.status)}</span></td><td>{c.valid_until || '—'}</td>
            <td>{may && <div className="ta-actions" style={{ flexWrap: 'nowrap' }}>{!c.guest_id && <button className="ta-btn ghost" onClick={() => holder(c)}>Holder</button>}<button className="ta-btn ghost" onClick={() => window.confirm(`${c.status === 'blocked' ? 'Unblock' : 'Block'} card ${c.code}?`) && run(`/api/admin/cards/${c.id}`, { blocked: c.status !== 'blocked' }, 'Card updated', 'PATCH')}>{c.status === 'blocked' ? 'Unblock' : 'Block'}</button></div>}</td></tr>)}</tbody></table></div>}
      </>}
      {tab === 'activations' && acts && (acts.length === 0 ? <div className="ta-card ta-empty">No activation requests yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>Requested</th><th>Card</th><th>Organization</th><th>Name</th><th>Email / mobile</th><th>Employee ID</th><th>On approved list</th><th>Status</th><th></th></tr></thead>
        <tbody>{acts.map((a) => <tr key={a.id}><td>{fmtDate(a.created_at)}</td><td>{a.code}</td><td>{a.org_name ? <><Logo src={a.org_logo} name={a.org_name} /> {a.org_name}</> : 'Individual'}</td><td>{a.full_name}</td><td>{a.email}<small style={{ display: 'block', color: 'var(--mute)' }}>{a.mobile}</small></td><td>{a.employee_id || '—'}</td><td>{a.on_list ? 'Yes' : 'No'}</td><td><span className={`ta-pill ta-st-${a.status === 'approved' ? 'active' : a.status === 'rejected' ? 'blocked' : 'draft'}`}>{label(a.status)}</span></td>
          <td>{may && a.status === 'pending' && <div className="ta-actions" style={{ flexWrap: 'nowrap' }}><button className="ta-btn" onClick={() => run(`/api/admin/activations/${a.id}`, { decision: 'approve' }, 'Approved')}>Approve</button><button className="ta-btn ghost" onClick={() => window.confirm(`Reject ${a.full_name}'s activation?`) && run(`/api/admin/activations/${a.id}`, { decision: 'reject' }, 'Rejected')}>Reject</button></div>}</td></tr>)}</tbody></table></div>)}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
