import { useEffect, useState } from 'react';
import { api, fmtDate } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const MODES = [['teaser', 'Teaser', 'Pouring animation and secret phrase only. Registration closed.'], ['pre_launch', 'Pre-launch', 'Storytelling and registration. No bookings.'], ['invitation_only', 'Invitation only', 'Invitation requests, VIP and corporate access.'], ['soft_launch', 'Soft launch', 'Selected dates, limited capacity.'], ['live', 'Live', 'Public reservations open.'], ['closed', 'Temporarily closed', 'Pause new bookings; show a message.']];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export default function SiteControl({ user }) {
  const [d, setD] = useState(null), [draft, setDraft] = useState(null), [err, setErr] = useState('');
  const [toast, show] = useToast();
  const can = (p) => user.permissions.includes('*') || user.permissions.includes(p);
  const load = () => api('/api/admin/site-control').then((r) => { setD(r); setDraft(r.draft); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (err) return <div className="ta-page"><div className="ta-card ta-err">{err}</div></div>;
  if (!d) return <div className="ta-page"><div className="ta-skel" /></div>;
  const dirty = !same(draft, d.draft), unpublished = !same(d.draft, d.published);
  const act = async (fn, msg) => { try { await fn(); show(msg); await load(); } catch (e) { show(e.message); } };
  return (
    <div className="ta-page">
      <div><h1>Website control</h1><p className="ta-sub">Published changes reach the public website immediately. Nothing goes live until you publish.</p></div>
      <div className="ta-grid g3">
        {MODES.map(([id, name, desc]) => (
          <label key={id} className="ta-card" style={{ cursor: can('site.configure') ? 'pointer' : 'default', borderColor: draft.mode === id ? 'var(--red)' : undefined }}>
            <input type="radio" name="mode" checked={draft.mode === id} disabled={!can('site.configure')} onChange={() => setDraft({ ...draft, mode: id })} /> <b>{name}</b>{d.published.mode === id && <span className="ta-pill" style={{ marginLeft: 8 }}>Live</span>}
            <p className="ta-sub" style={{ marginTop: 6 }}>{desc}</p>
          </label>))}
      </div>
      <div className="ta-card"><h3>Feature switches</h3>
        <div className="ta-flags">{d.flagKeys.map((k) => <label key={k}><input type="checkbox" checked={Boolean(draft.flags[k])} disabled={!can('site.configure')} onChange={(e) => setDraft({ ...draft, flags: { ...draft.flags, [k]: e.target.checked } })} /> {k.replace(/_/g, ' ')}</label>)}</div>
        <p className="ta-sub" style={{ fontSize: 12, marginTop: 12 }}>Only <b>registration</b> and <b>maintenance</b> change public behaviour today. The other switches are saved and published, ready for when those features are built.</p>
        <label style={{ display: 'grid', gap: 6, marginTop: 16 }}>Closed message<input className="ta-input" value={draft.closed_message || ''} maxLength={300} disabled={!can('site.configure')} onChange={(e) => setDraft({ ...draft, closed_message: e.target.value })} /></label>
      </div>
      <div className="ta-tools">
        {can('site.configure') && <button className="ta-btn ghost" disabled={!dirty} onClick={() => act(() => api('/api/admin/site-control/draft', { method: 'PUT', body: draft }), 'Draft saved')}>Save draft</button>}
        {can('site.publish') && <button className="ta-btn" disabled={dirty || !unpublished} onClick={() => confirm('Publish to the live website?') && act(() => api('/api/admin/site-control/publish', { method: 'POST', body: {} }), 'Published')}>Publish</button>}
        {dirty ? <span className="ta-sub">Save the draft before publishing.</span> : unpublished ? <span className="ta-sub">Draft differs from what is live.</span> : <span className="ta-sub">Draft matches what is live.</span>}
      </div>
      <div className="ta-card"><h3>Change history</h3>
        {d.history.length === 0 ? <div className="ta-empty">No published changes yet. The default is Pre-launch.</div> : d.history.map((h) => (
          <div className="ta-row" key={h.id}><span>{fmtDate(h.at)} · {h.config.mode.replace(/_/g, ' ')} {h.note && <em style={{ color: 'var(--mute)' }}>({h.note})</em>} <span style={{ color: 'var(--mute)' }}>by {h.by_name || 'system'}</span></span>
            {can('site.publish') && <button className="ta-btn ghost" onClick={() => confirm('Roll the live website back to this version?') && act(() => api('/api/admin/site-control/publish', { method: 'POST', body: { rollbackTo: h.id } }), 'Rolled back')}>Roll back</button>}</div>))}
      </div>
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
