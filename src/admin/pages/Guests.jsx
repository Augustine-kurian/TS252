import { useEffect, useState, useCallback } from 'react';
import { api, fmt, fmtDate, label, minLabel, usd, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

export default function Guests({ user }) {
  const [q, setQ] = useState(''), [cat, setCat] = useState(''), [page, setPage] = useState(1);
  const [data, setData] = useState(null), [err, setErr] = useState(''), [sel, setSel] = useState(null), [d, setD] = useState(null);
  const [toast, show] = useToast();
  const edit = can(user, 'registrations.edit');
  const load = useCallback(() => { setErr(''); api(`/api/admin/guests?${new URLSearchParams({ q, category: cat, page })}`).then(setData).catch((e) => setErr(e.message)); }, [q, cat, page]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  const open = useCallback((id) => { setSel(id); setD(null); api(`/api/admin/guests/${id}`).then(setD).catch((e) => show(e.message)); }, [show]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  async function act(fn, msg) { try { await fn(); show(msg); open(sel); load(); } catch (e) { show(e.message); } }
  return (
    <div className="ta-page">
      <div><h1>Guest directory</h1><p className="ta-sub">{data ? `${fmt(data.total)} guests` : 'Loading…'} · everyone who has registered, booked, joined a waitlist or created an account.</p></div>
      <div className="ta-tools">
        <input className="ta-input" style={{ maxWidth: 320 }} placeholder="Search name, email or phone" aria-label="Search guests" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="ta-input" style={{ maxWidth: 180 }} aria-label="Category" value={cat} onChange={(e) => { setCat(e.target.value); setPage(1); }}><option value="">All categories</option>{['public', 'vip', 'corporate'].map((c) => <option key={c} value={c}>{label(c)}</option>)}</select>
      </div>
      {err && <div className="ta-card ta-err">{err} <button className="ta-btn ghost" onClick={load}>Retry</button></div>}
      {!data && !err && <div className="ta-skel" />}
      {data && (data.rows.length === 0 ? <div className="ta-card ta-empty">{q || cat ? 'No guests match.' : 'No guests yet. They appear as people register, book or create an account.'}</div> : (
        <div className="ta-tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Category</th><th>Registration</th><th>Bookings</th><th>Visits</th><th>Marketing consent</th></tr></thead>
          <tbody>{data.rows.map((g) => <tr key={g.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => open(g.id)} onKeyDown={(e) => e.key === 'Enter' && open(g.id)}>
            <td>{g.full_name}</td><td>{g.email}</td><td>{label(g.category)}</td><td>{g.registration_status ? <span className="ta-pill">{label(g.registration_status)}</span> : '—'}</td><td>{g.reservations}</td><td>{g.visits}</td><td>{g.marketing_consent == null ? 'Not asked' : g.marketing_consent ? 'Yes' : 'No'}</td></tr>)}</tbody></table></div>))}
      {data && data.total > data.size && <div className="ta-tools"><button className="ta-btn ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {pages}</span><button className="ta-btn ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div>}
      {sel && (
        <aside className="ta-drawer" aria-label="Guest profile">
          <div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{d ? d.guest.full_name : 'Loading…'}</h2><button className="ta-btn ghost" onClick={() => { setSel(null); setD(null); }}>Close</button></div>
          {d && <>
            <div><div className="ta-row"><span>Email</span><span>{d.guest.email}</span></div><div className="ta-row"><span>Category</span><span>{label(d.guest.category)}</span></div><div className="ta-row"><span>Guest since</span><span>{fmtDate(d.guest.created_at)}</span></div>
              {d.registration && <div className="ta-row"><span>Registration</span><span>{d.registration.reference} · {label(d.registration.status)}</span></div>}
              {d.member_account && <div className="ta-row"><span>Website account</span><span>{!d.member_account.active ? 'Disabled' : d.member_account.verified ? 'Verified' : 'Needs verifying'}</span></div>}
              {d.membership && <div className="ta-row"><span>VIP membership</span><span>{d.membership.membership_no} · {label(d.membership.status)}</span></div>}</div>
            {edit && <form className="ta-formgrid" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); act(() => api(`/api/admin/guests/${sel}`, { method: 'PATCH', body: { full_name: f.get('full_name'), phone: f.get('phone'), city: f.get('city') } }), 'Guest updated'); }} key={d.guest.updated_at}>
              <label className="ta-field">Name<input className="ta-input" name="full_name" defaultValue={d.guest.full_name} required /></label>
              <label className="ta-field">Phone<input className="ta-input" name="phone" defaultValue={d.guest.phone || ''} /></label>
              <label className="ta-field">City<input className="ta-input" name="city" defaultValue={d.guest.city || ''} /></label>
              <div style={{ alignSelf: 'end' }}><button className="ta-btn ghost">Save details</button></div></form>}
            <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Consent (latest record)</h3>
              {d.consents.length === 0 ? <p className="ta-sub">No consent recorded.</p> : d.consents.map((c) => <div className="ta-row" key={c.kind}><span>{label(c.kind)}</span><span>{c.granted ? 'Granted' : 'Not granted'} · {fmtDate(c.at)}</span></div>)}</div>
            <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Reservations</h3>
              {d.reservations.length === 0 ? <p className="ta-sub">None.</p> : d.reservations.map((r) => <div className="ta-row" key={r.reference}><span>{r.service_date} · {minLabel(r.start_min)} · party {r.party_size}</span><span>{label(r.status)}{r.table_label ? ` · ${r.table_label}` : ''}</span></div>)}</div>
            {d.coins.length > 0 && <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Coins</h3>{d.coins.map((c) => <div className="ta-row" key={c.serial}><span>{c.serial}</span><span>{usd(c.balance_cents)} · {label(c.status)}</span></div>)}</div>}
            {d.waitlist.length > 0 && <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Waitlist</h3>{d.waitlist.map((w, i) => <div className="ta-row" key={i}><span>{fmtDate(w.created_at)}</span><span>{label(w.status)}</span></div>)}</div>}
            <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Internal notes</h3>
              {d.notes.length === 0 ? <p className="ta-sub">No notes yet.</p> : d.notes.map((n, i) => <div className="ta-row" key={i} style={{ display: 'block' }}><div>{n.body}</div><small style={{ color: 'var(--mute)' }}>{n.author || 'staff'} · {fmtDate(n.at)}</small></div>)}
              {edit && <form onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const body = new FormData(form).get('note'); act(async () => { await api(`/api/admin/guests/${sel}/notes`, { method: 'POST', body: { body } }); form.reset(); }, 'Note added'); }} style={{ display: 'grid', gap: 8, marginTop: 8 }}><textarea className="ta-input" name="note" rows={3} maxLength={2000} aria-label="New note" placeholder="Add a private note" required /><button className="ta-btn ghost">Add note</button></form>}</div>
          </>}
        </aside>)}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
