import { useEffect, useState, useCallback } from 'react';
import { api, fmtDate, label, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const Pill = ({ s }) => <span className={`ta-pill ta-st-${s}`}>{label(s)}</span>;
const H = ({ children }) => <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase', margin: '8px 0' }}>{children}</h3>;
const REG = ['new', 'verified', 'interested', 'waitlisted', 'pending_approval', 'invited', 'accepted', 'reserved', 'visited', 'repeat_guest'];
const Frame = ({ html }) => <iframe title="Email preview" sandbox="" srcDoc={html} style={{ width: '100%', height: 340, border: '1px solid var(--bd)', borderRadius: 10, background: '#050505' }} />;
const summ = (a) => [a.statuses?.length ? `status: ${a.statuses.map(label).join(', ')}` : '', a.sources?.length ? `source: ${a.sources.join(', ')}` : ''].filter(Boolean).join(' · ') || 'All registrations';

function NewCampaign({ templates, onDone, onClose }) {
  const [err, setErr] = useState(''), [prev, setPrev] = useState(null), [tid, setTid] = useState(templates[0]?.id || '');
  const [statuses, setStatuses] = useState([]), [sources, setSources] = useState('');
  const aud = () => ({ statuses, sources: sources.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) });
  const t = templates.find((x) => x.id === tid);
  useEffect(() => { if (t) api('/api/admin/comms/audience-preview', { method: 'POST', body: { audience: aud(), subject: t.subject, body: t.body } }).then(setPrev).catch(() => setPrev(null)); }, [tid, statuses, sources]); // eslint-disable-line react-hooks/exhaustive-deps
  async function go(e) { e.preventDefault(); const name = new FormData(e.currentTarget).get('name'); try { await api('/api/admin/comms/campaigns', { method: 'POST', body: { name, template_id: tid, audience: aud() } }); onDone(); } catch (x) { setErr(x.message); } }
  return (
    <aside className="ta-drawer" aria-label="New campaign"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">New campaign</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      {templates.length === 0 ? <p className="ta-sub">Create a marketing template first.</p> : (
        <form onSubmit={go} style={{ display: 'grid', gap: 12 }}>
          <label className="ta-field">Name<input className="ta-input" name="name" required maxLength={100} /></label>
          <label className="ta-field">Template<select className="ta-input" value={tid} onChange={(e) => setTid(e.target.value)}>{templates.map((x) => <option key={x.id} value={x.id}>{x.name}{x.approved ? '' : ' (not approved)'}</option>)}</select></label>
          <H>Audience — registrations with</H>
          <div className="ta-flags">{REG.map((s) => <label key={s}><input type="checkbox" checked={statuses.includes(s)} onChange={(e) => setStatuses(e.target.checked ? [...statuses, s] : statuses.filter((x) => x !== s))} /> {label(s)}</label>)}</div>
          <label className="ta-field">Source (comma separated, optional)<input className="ta-input" value={sources} onChange={(e) => setSources(e.target.value)} placeholder="instagram, direct" /></label>
          {prev && <div className="ta-note" role="status"><b>{prev.eligible}</b> of {prev.total} would be recorded. {prev.skipped > 0 && <>Skipped: {Object.entries(prev.reasons).map(([k, v]) => `${v} — ${k}`).join('; ')}.</>}</div>}
          {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}<button className="ta-btn">Create draft</button></form>)}
    </aside>);
}

function Campaign({ id, user, onClose, onChange, show, openLogs }) {
  const [d, setD] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => api(`/api/admin/comms/campaigns/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <aside className="ta-drawer">{err || 'Loading…'}</aside>;
  const c = d.campaign, ct = d.counts;
  const run = async (p, body, msg) => { setErr(''); try { const r = await api(`/api/admin/comms/campaigns/${id}/${p}`, { method: 'POST', body: body || {} }); show(msg || (r.recorded != null ? `Recorded ${r.recorded}, skipped ${r.skipped} (test mode — nothing delivered)` : 'Done')); await load(); onChange(); } catch (e) { setErr(e.message); } };
  return (
    <aside className="ta-drawer" aria-label="Campaign"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{c.name}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <div><Pill s={c.status} /> <span style={{ color: 'var(--mute)', marginLeft: 8 }}>{summ(c.audience)}</span></div>
      {c.scheduled_at && c.status !== 'sent' && <p className="ta-sub">Scheduled for {fmtDate(c.scheduled_at)}</p>}
      <div className="ta-card" style={{ padding: 14 }}><b>{c.subject}</b><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', color: 'var(--tx2)', margin: '8px 0 0' }}>{c.body}</pre></div>
      {d.template && !d.template.approved && <div className="ta-note">This template is not approved. It must be approved in Templates before the campaign can be approved.</div>}
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      <div className="ta-actions">
        {c.status === 'draft' && can(user, 'comms.edit') && <button className="ta-btn" onClick={() => run('submit', null, 'Submitted for approval')}>Submit for approval</button>}
        {c.status === 'pending_approval' && can(user, 'comms.approve') && <button className="ta-btn" onClick={() => run('approve', null, 'Approved')}>Approve</button>}
        {['approved', 'scheduled'].includes(c.status) && can(user, 'comms.send') && <button className="ta-btn" onClick={() => confirm('Run this campaign now? In test mode it records the messages; nothing is delivered.') && run('send')}>Send now</button>}
        {c.status === 'scheduled' && can(user, 'comms.send') && <button className="ta-btn ghost" onClick={() => run('pause', null, 'Paused')}>Pause</button>}
        {!['sent', 'cancelled'].includes(c.status) && can(user, 'comms.edit') && <button className="ta-btn ghost" onClick={() => confirm('Cancel this campaign?') && run('cancel', null, 'Cancelled')}>Cancel</button>}</div>
      {['approved', 'scheduled', 'paused'].includes(c.status) && can(user, 'comms.send') && <form className="ta-actions" onSubmit={(e) => { e.preventDefault(); run('schedule', { scheduled_at: new Date(new FormData(e.currentTarget).get('at')).toISOString() }, 'Scheduled'); }}><input className="ta-input" style={{ width: 220 }} type="datetime-local" name="at" required /><button className="ta-btn ghost">Schedule</button></form>}
      {c.status === 'sent' && <><H>Results</H><div className="ta-row"><span>Recorded by test provider</span><b>{ct.test_logged || 0}</b></div><div className="ta-row"><span>Sent / delivered</span><b>{(ct.sent || 0) + (ct.delivered || 0)}</b></div><div className="ta-row"><span>Bounced</span><b>{ct.bounced || 0}</b></div><div className="ta-row"><span>Skipped</span><b>{ct.skipped || 0}</b></div><button className="ta-btn ghost" onClick={() => openLogs(id)}>View delivery log</button></>}
    </aside>);
}

function Templates({ user, show }) {
  const [rows, setRows] = useState(null), [vars, setVars] = useState([]), [sel, setSel] = useState(null), [prev, setPrev] = useState(null), [err, setErr] = useState(''), [creating, setCreating] = useState(false);
  const load = useCallback(() => api('/api/admin/comms/templates').then((d) => { setRows(d.rows); setVars(d.variables); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const t = rows?.find((r) => r.id === sel);
  const [draft, setDraft] = useState(null);
  useEffect(() => { setDraft(t ? { name: t.name, subject: t.subject, body: t.body, category: t.category } : creating ? { key: '', name: '', subject: '', body: '', category: 'marketing' } : null); setErr(''); }, [sel, creating, t?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!draft) return setPrev(null); const h = setTimeout(() => api('/api/admin/comms/preview', { method: 'POST', body: draft }).then(setPrev).catch((e) => setPrev({ error: e.message })), 250); return () => clearTimeout(h); }, [draft]);
  const run = async (fn, msg) => { setErr(''); try { await fn(); show(msg); await load(); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="ta-tools" style={{ justifyContent: 'space-between' }}><p className="ta-sub">Seeded templates are draft copy and must be approved before use.</p>{can(user, 'comms.edit') && <button className="ta-btn" onClick={() => { setSel(null); setCreating(true); }}>New template</button>}</div>
    {!rows ? <div className="ta-skel" /> : <div className="ta-tablewrap"><table><thead><tr><th>Template</th><th>Type</th><th>Subject</th><th>Approval</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => { setCreating(false); setSel(r.id); }} onKeyDown={(e) => e.key === 'Enter' && setSel(r.id)}><td>{r.name}</td><td>{label(r.category)}</td><td>{r.subject}</td><td><span className={`ta-pill ta-st-${r.approved ? 'active' : 'draft'}`}>{r.approved ? 'Approved' : 'Draft'}</span></td></tr>)}</tbody></table></div>}
    {draft && <aside className="ta-drawer" style={{ width: 'min(100%,560px)' }} aria-label="Template editor"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{creating ? 'New template' : t?.name}</h2><button className="ta-btn ghost" onClick={() => { setSel(null); setCreating(false); }}>Close</button></div>
      {creating && <label className="ta-field">Key (letters, digits, underscores)<input className="ta-input" value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value })} /></label>}
      <label className="ta-field">Name<input className="ta-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
      <label className="ta-field">Type<select className="ta-input" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}><option value="marketing">Marketing (needs consent, adds unsubscribe)</option><option value="transactional">Transactional</option></select></label>
      <label className="ta-field">Subject<input className="ta-input" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></label>
      <label className="ta-field">Body<textarea className="ta-input" rows="8" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></label>
      <small style={{ color: 'var(--mute)' }}>Variables: {vars.map((v) => `{{${v}}}`).join('  ')}</small>
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      <div className="ta-actions">{can(user, 'comms.edit') && <button className="ta-btn" onClick={() => run(async () => { if (creating) { await api('/api/admin/comms/templates', { method: 'POST', body: draft }); setCreating(false); } else { const r = await api(`/api/admin/comms/templates/${sel}`, { method: 'PATCH', body: draft }); if (r.approval_reset) show('Edited — approval was reset'); } }, 'Saved')}>Save</button>}
        {t && !t.approved && can(user, 'comms.approve') && <button className="ta-btn" onClick={() => run(() => api(`/api/admin/comms/templates/${sel}/approve`, { method: 'POST', body: {} }), 'Approved')}>Approve</button>}
        {t && can(user, 'comms.edit') && <button className="ta-btn ghost" onClick={() => run(async () => { const r = await api(`/api/admin/comms/templates/${sel}/test`, { method: 'POST', body: {} }); show(r.message); }, 'Test recorded')}>Send test</button>}</div>
      <H>Preview (sample data)</H>{prev?.error ? <p role="alert" style={{ color: 'var(--err)' }}>{prev.error}</p> : prev && <Frame html={prev.html} />}
    </aside>}
  </>);
}

function Logs({ user, campaignId, clearCampaign, show }) {
  const [rows, setRows] = useState(null), [status, setStatus] = useState(''), [q, setQ] = useState(''), [sel, setSel] = useState(null);
  const load = useCallback(() => api(`/api/admin/comms/logs?${new URLSearchParams({ status, q, ...(campaignId ? { campaign_id: campaignId } : {}) })}`).then((d) => setRows(d.rows)).catch(() => setRows([])), [status, q, campaignId]);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load]);
  const open = async (id) => setSel(await api(`/api/admin/comms/logs/${id}`));
  return (<>
    <div className="ta-tools"><select className="ta-input" style={{ maxWidth: 190 }} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{['test_logged', 'sent', 'delivered', 'bounced', 'failed', 'skipped'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select><input className="ta-input" style={{ maxWidth: 260 }} placeholder="Search address or subject" value={q} onChange={(e) => setQ(e.target.value)} />{campaignId && <button className="ta-btn ghost" onClick={clearCampaign}>Showing one campaign — clear</button>}</div>
    {!rows ? <div className="ta-skel" /> : rows.length === 0 ? <div className="ta-card ta-empty">Nothing in the delivery log yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Status</th><th>Detail</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => open(r.id)} onKeyDown={(e) => e.key === 'Enter' && open(r.id)}><td>{fmtDate(r.at)}</td><td>{r.to_address}</td><td>{r.subject}</td><td><span className={`ta-pill ta-st-${r.status === 'bounced' || r.status === 'failed' ? 'blocked' : r.status === 'skipped' ? 'draft' : 'active'}`}>{label(r.status)}</span></td><td>{r.reason || (r.kind === 'test' ? 'Template test' : r.provider)}</td></tr>)}</tbody></table></div>}
    {sel && <aside className="ta-drawer" style={{ width: 'min(100%,560px)' }}><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">Message</h2><button className="ta-btn ghost" onClick={() => setSel(null)}>Close</button></div>
      <div><div className="ta-row"><span>To</span><span>{sel.log.to_address}</span></div><div className="ta-row"><span>Status</span><span>{label(sel.log.status)}{sel.log.provider === 'test_log' ? ' — test provider, not delivered' : ''}</span></div>{sel.log.reason && <div className="ta-row"><span>Reason</span><span>{sel.log.reason}</span></div>}</div>
      {sel.html ? <Frame html={sel.html} /> : <p className="ta-sub">No message body (skipped).</p>}
      {can(user, 'comms.suppress') && ['test_logged', 'sent', 'delivered'].includes(sel.log.status) && sel.log.to_address && <button className="ta-btn ghost" onClick={async () => { if (!confirm('Mark as bounced and suppress this address?')) return; try { await api(`/api/admin/comms/logs/${sel.log.id}/bounce`, { method: 'POST', body: {} }); show('Marked bounced; address suppressed'); setSel(null); load(); } catch (e) { show(e.message); } }}>Mark bounced (manual)</button>}</aside>}
  </>);
}

function Consent({ user, show }) {
  const [d, setD] = useState(null);
  const load = useCallback(() => api('/api/admin/comms/suppressions').then(setD).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);
  const add = async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); try { await api('/api/admin/comms/suppressions', { method: 'POST', body: { address: f.get('address'), reason: f.get('reason') } }); e.target.reset(); show('Address suppressed'); load(); } catch (x) { show(x.message); } };
  if (!d) return <div className="ta-skel" />;
  return (<div className="ta-grid g2">
    <div className="ta-card"><h3>Unsubscribed / consent withdrawn ({d.unsubscribed.length})</h3>{d.unsubscribed.length === 0 ? <div className="ta-empty">Nobody has withdrawn consent.</div> : d.unsubscribed.map((g) => <div className="ta-row" key={g.id}><span>{g.full_name}<small style={{ display: 'block', color: 'var(--mute)' }}>{g.email}</small></span><span style={{ color: 'var(--tx2)' }}>{label(g.source || '')} · {fmtDate(g.at)}</span></div>)}</div>
    <div className="ta-card"><h3>Suppressed addresses ({d.suppressions.length})</h3>
      {can(user, 'comms.suppress') && <form className="ta-actions" onSubmit={add} style={{ marginBottom: 10 }}><input className="ta-input" style={{ width: 200 }} name="address" type="email" placeholder="email@example.com" required /><input className="ta-input" style={{ width: 130 }} name="reason" placeholder="Reason" /><button className="ta-btn ghost">Suppress</button></form>}
      {d.suppressions.length === 0 ? <div className="ta-empty">None.</div> : d.suppressions.map((s) => <div className="ta-row" key={s.id}><span>{s.address}<small style={{ display: 'block', color: 'var(--mute)' }}>{s.reason} · {fmtDate(s.at)}</small></span>{can(user, 'comms.suppress') && <button className="ta-btn ghost" onClick={async () => { if (confirm(`Allow emails to ${s.address} again?`)) { await api(`/api/admin/comms/suppressions/${s.id}/remove`, { method: 'POST', body: {} }); load(); } }}>Remove</button>}</div>)}</div>
  </div>);
}

export default function Communications({ user }) {
  const [tab, setTab] = useState('campaigns'), [ov, setOv] = useState(null), [camps, setCamps] = useState(null), [templates, setTemplates] = useState([]), [err, setErr] = useState('');
  const [sel, setSel] = useState(null), [creating, setCreating] = useState(false), [logCampaign, setLogCampaign] = useState(null);
  const [toast, show] = useToast();
  const load = useCallback(() => {
    api('/api/admin/comms/overview').then(setOv).catch((e) => setErr(e.message));
    api('/api/admin/comms/campaigns').then((d) => setCamps(d.rows)).catch(() => {});
    api('/api/admin/comms/templates').then((d) => setTemplates(d.rows.filter((t) => t.category === 'marketing'))).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);
  const tabs = [['campaigns', 'Campaigns'], ['templates', 'Templates'], ['logs', 'Delivery log'], ['consent', 'Consent & suppressions']];
  return (
    <div className="ta-page">
      <div><h1>Communications</h1><p className="ta-sub">Email campaigns, templates, delivery history and consent.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {ov && <div className="ta-grid g4">{ov.channels.map((c) => <div className="ta-card" key={c.channel}><h3>{label(c.channel)}</h3><div style={{ fontWeight: 700 }}><span className={`ta-pill ta-st-${c.live ? 'active' : 'draft'}`}>{c.state}</span></div><p className="ta-sub" style={{ fontSize: 12, marginTop: 8 }}>{c.note}</p></div>)}</div>}
      <div className="ta-note"><b>Test mode.</b> No email provider is connected. Campaign sends are recorded in the delivery log with the test provider — nothing is delivered to guests.</div>
      <div className="ta-seg" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'campaigns' && <>
        <div className="ta-tools" style={{ justifyContent: 'space-between' }}><p className="ta-sub">Draft → submit → approve → send or schedule. Guests without marketing consent, unsubscribed or suppressed are skipped automatically.</p>{can(user, 'comms.edit') && <button className="ta-btn" onClick={() => setCreating(true)}>New campaign</button>}</div>
        {!camps ? <div className="ta-skel" /> : camps.length === 0 ? <div className="ta-card ta-empty">No campaigns yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>Campaign</th><th>Status</th><th>Audience</th><th>Recorded</th><th>Skipped</th><th>Scheduled</th></tr></thead><tbody>{camps.map((c) => <tr key={c.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setSel(c.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(c.id)}><td>{c.name}</td><td><Pill s={c.status} /></td><td>{summ(c.audience)}</td><td>{c.counts.test_logged || 0}</td><td>{c.counts.skipped || 0}</td><td>{c.scheduled_at ? fmtDate(c.scheduled_at) : '—'}</td></tr>)}</tbody></table></div>}</>}
      {tab === 'templates' && <Templates user={user} show={show} />}
      {tab === 'logs' && <Logs user={user} campaignId={logCampaign} clearCampaign={() => setLogCampaign(null)} show={show} />}
      {tab === 'consent' && <Consent user={user} show={show} />}
      {creating && <NewCampaign templates={templates} onClose={() => setCreating(false)} onDone={() => { setCreating(false); show('Draft created'); load(); }} />}
      {sel && !creating && <Campaign id={sel} user={user} onClose={() => setSel(null)} onChange={load} show={show} openLogs={(id) => { setLogCampaign(id); setTab('logs'); setSel(null); }} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
