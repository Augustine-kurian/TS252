import { useEffect, useState } from 'react';
import { api, fmt, fmtDate } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const STATUSES = ['new', 'verified', 'interested', 'waitlisted', 'pending_approval', 'invited', 'accepted', 'reserved', 'visited', 'repeat_guest', 'unsubscribed', 'archived'];
const label = (s) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export default function Registrations({ user }) {
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [page, setPage] = useState(1);
  const [sort, setSort] = useState('created'), [dir, setDir] = useState('desc');
  const [data, setData] = useState(null), [err, setErr] = useState(''), [sel, setSel] = useState(null), [notes, setNotes] = useState([]);
  const [toast, show] = useToast();
  const can = (p) => user.permissions.includes('*') || user.permissions.includes(p);
  const qs = () => new URLSearchParams({ q, status, page, sort, dir, size: 25 }).toString();
  const load = () => { setErr(''); api(`/api/admin/registrations?${qs()}`).then(setData).catch((e) => setErr(e.message)); };
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [q, status, page, sort, dir]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (sel) api(`/api/admin/registrations/${sel.id}/notes`).then((r) => setNotes(r.notes)).catch(() => setNotes([])); }, [sel]);

  const th = (key, text) => <th className="s" onClick={() => { if (sort === key) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(key); setDir('asc'); } setPage(1); }} aria-sort={sort === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>{text}{sort === key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>;
  async function setRegStatus(row, s) {
    try { await api(`/api/admin/registrations/${row.id}`, { method: 'PATCH', body: { status: s } }); show('Status updated'); setSel({ ...row, status: s }); load(); } catch (e) { show(e.message); }
  }
  async function addNote(e) {
    e.preventDefault(); const body = new FormData(e.currentTarget).get('note'); const form = e.currentTarget;
    try { await api(`/api/admin/registrations/${sel.id}/notes`, { method: 'POST', body: { body } }); form.reset(); show('Note added'); const r = await api(`/api/admin/registrations/${sel.id}/notes`); setNotes(r.notes); } catch (x) { show(x.message); }
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}>
        <div><h1>Registrations</h1><p className="ta-sub">{data ? `${fmt(data.total)} registered` : 'Loading…'}</p></div>
        {can('registrations.export') && <a className="ta-btn ghost" href={`/api/admin/registrations/export.csv?${new URLSearchParams({ q, status }).toString()}`}>Export CSV</a>}
      </div>
      <div className="ta-tools">
        <input className="ta-input" style={{ maxWidth: 320 }} placeholder="Search name, email or reference" aria-label="Search registrations" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="ta-input" style={{ maxWidth: 200 }} aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
        </select>
      </div>
      {err && <div className="ta-card ta-err">{err} <button className="ta-btn ghost" onClick={load}>Retry</button></div>}
      {!data && !err && <div className="ta-skel" />}
      {data && (data.rows.length === 0 ? <div className="ta-card ta-empty">{q || status ? 'No registrations match these filters.' : 'No registrations yet. They will appear here as guests join from /register.'}</div> : (
        <div className="ta-tablewrap"><table>
          <thead><tr>{th('name', 'Name')}<th>Email</th>{th('status', 'Status')}{th('source', 'Source')}<th>Reference</th><th>Consent</th>{th('created', 'Registered')}</tr></thead>
          <tbody>{data.rows.map((r) => (
            <tr key={r.id} onClick={() => setSel(r)} style={{ cursor: 'pointer' }} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(r)}>
              <td>{r.name}</td><td>{r.email}</td><td><span className="ta-pill">{label(r.status)}</span></td><td>{r.source}{r.qr_ref ? ` · ${r.qr_ref}` : ''}</td><td>{r.reference}</td><td>{r.marketing_consent ? 'Yes' : 'No'}</td><td>{fmtDate(r.created_at)}</td>
            </tr>))}</tbody>
        </table></div>
      ))}
      {data && data.total > data.size && (
        <div className="ta-tools"><button className="ta-btn ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {pages}</span><button className="ta-btn ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div>
      )}
      {sel && (
        <aside className="ta-drawer" aria-label="Registration details">
          <div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{sel.name}</h2><button className="ta-btn ghost" onClick={() => setSel(null)}>Close</button></div>
          <div><div className="ta-row"><span>Email</span><span>{sel.email}</span></div><div className="ta-row"><span>Reference</span><span>{sel.reference}</span></div><div className="ta-row"><span>City</span><span>{sel.city || '—'}</span></div><div className="ta-row"><span>Source</span><span>{sel.source}</span></div></div>
          <label>Status<select className="ta-input" value={sel.status} disabled={!can('registrations.edit')} onChange={(e) => setRegStatus(sel, e.target.value)}>{STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
          <div><h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase' }}>Internal notes</h3>
            {notes.length === 0 ? <p className="ta-sub">No notes yet.</p> : notes.map((n, i) => <div className="ta-row" key={i} style={{ display: 'block' }}><div>{n.body}</div><small style={{ color: 'var(--mute)' }}>{n.author || 'staff'} · {fmtDate(n.at)}</small></div>)}
            {can('registrations.edit') && <form onSubmit={addNote} style={{ display: 'grid', gap: 8, marginTop: 12 }}><input className="ta-input" name="note" placeholder="Add a note" required maxLength={2000} /><button className="ta-btn">Add note</button></form>}
          </div>
        </aside>
      )}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
