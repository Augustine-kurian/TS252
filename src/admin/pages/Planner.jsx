import { useEffect, useState, useCallback } from 'react';
import { api, can, label } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const ST = ['todo', 'doing', 'blocked', 'done'];
const daysTo = (d) => Math.ceil((Date.parse(`${d}T12:00:00Z`) - Date.now()) / 86400_000);

export default function Planner({ user }) {
  const [d, setD] = useState(null), [err, setErr] = useState('');
  const [toast, show] = useToast();
  const edit = can(user, 'planner.edit');
  const load = useCallback(() => api('/api/admin/launch').then(setD).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const run = async (fn, msg) => { try { await fn(); if (msg) show(msg); load(); } catch (e) { show(e.message); } };
  const ready = d ? d.readiness.filter((r) => r.ok).length : 0;
  return (
    <div className="ta-page"><div><h1>Launch planner</h1><p className="ta-sub">Readiness checks come from the live system. Tasks are yours to track.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!d && !err && <div className="ta-skel" />}
      {d && <>
        <div className="ta-card"><h3>Readiness · {ready} of {d.readiness.length} ready{d.launch_date ? ` · launch ${d.launch_date}${daysTo(d.launch_date) >= 0 ? ` (in ${daysTo(d.launch_date)} days)` : ' (date has passed)'}` : ''}</h3>
          {d.readiness.map((r) => <div className="ta-row" key={r.key} style={{ alignItems: 'flex-start' }}><span><b aria-hidden="true" style={{ color: r.ok ? 'var(--ok)' : 'var(--warn)' }}>{r.ok ? '✓' : '○'}</b> {r.label}<small style={{ display: 'block', color: 'var(--mute)' }}>{r.detail}</small></span><span className="ta-pill">{r.ok ? 'Ready' : 'Not ready'}</span></div>)}</div>
        <div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">Tasks</h2>
          {edit && <button className="ta-btn ghost" onClick={() => run(async () => { const r = await api('/api/admin/launch/starter', { method: 'POST', body: {} }); show(r.added ? `${r.added} starter tasks added` : 'Starter tasks are already there'); })}>Add suggested starter tasks</button>}</div>
        {edit && <form className="ta-card" style={{ display: 'grid', gap: 12 }} onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const f = new FormData(form); run(async () => { await api('/api/admin/launch/tasks', { method: 'POST', body: { title: f.get('title'), owner: f.get('owner'), due_date: f.get('due') } }); form.reset(); }, 'Task added'); }}>
          <div className="ta-formgrid" style={{ gridTemplateColumns: '2fr 1fr 1fr' }}><label className="ta-field">Task<input className="ta-input" name="title" required minLength={3} /></label><label className="ta-field">Owner<input className="ta-input" name="owner" /></label><label className="ta-field">Due<input className="ta-input" type="date" name="due" /></label></div><div><button className="ta-btn">Add task</button></div></form>}
        {d.tasks.length === 0 ? <div className="ta-card ta-empty">No tasks yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>Task</th><th>Owner</th><th>Due</th><th>Status</th><th /></tr></thead><tbody>{d.tasks.map((t) => (
          <tr key={t.id} style={{ opacity: t.status === 'done' ? 0.6 : 1 }}><td>{t.title}</td><td>{t.owner || '—'}</td><td style={{ color: t.due_date && t.status !== 'done' && daysTo(t.due_date) < 0 ? 'var(--err)' : undefined }}>{t.due_date || '—'}</td>
            <td><select className="ta-input" aria-label={`Status of ${t.title}`} value={t.status} disabled={!edit} onChange={(e) => run(() => api(`/api/admin/launch/tasks/${t.id}`, { method: 'PATCH', body: { status: e.target.value } }))}>{ST.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></td>
            <td>{edit && <button className="ta-btn ghost" onClick={() => run(() => api(`/api/admin/launch/tasks/${t.id}`, { method: 'DELETE' }), 'Task removed')}>Remove</button>}</td></tr>))}</tbody></table></div>}
      </>}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
