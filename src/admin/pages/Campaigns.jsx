import { useEffect, useState, useCallback } from 'react';
import { api, fmt, fmtDate, label, can, usd, toCents } from '../api.js';
import { useToast } from '../AdminApp.jsx';

const Pill = ({ s }) => <span className={`ta-pill ta-st-${s === 'draft' ? 'draft' : s === 'active' ? 'active' : s === 'ended' || s === 'retired' ? 'blocked' : 'draft'}`}>{label(s)}</span>;
const H = ({ children }) => <h3 style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--mute)', textTransform: 'uppercase', margin: '8px 0' }}>{children}</h3>;
const CHANNELS = ['instagram', 'print', 'partner', 'press', 'email', 'event', 'influencer', 'other'];
const DESTS = [['/home', 'Kerala journey (/home)'], ['/', 'Toddy pour entrance (/)'], ['/register', 'Join the launch list'], ['/request-invitation', 'Request an invitation']];
const FUNNEL = [['scans', 'QR / link scans'], ['sessions', 'Website visits'], ['registrations', 'Registered'], ['requests', 'Invitation requests'], ['invitations', 'Invitations issued'], ['accepted', 'Accepted'], ['reservations', 'Reservations'], ['arrived', 'Arrived']];

function Bars({ data }) {
  if (!data.length) return <p className="ta-sub">No scans in the last 30 days.</p>;
  const max = Math.max(...data.map((d) => d.n));
  return <div role="img" aria-label="Scans per day" style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 70 }}>{data.map((d) => <div key={d.day} title={`${d.day}: ${d.n}`} style={{ flex: 1, minWidth: 4, height: `${Math.max(6, (d.n / max) * 100)}%`, background: 'var(--red)', borderRadius: 2 }} />)}</div>;
}

function NewCampaign({ onDone, onClose }) {
  const [err, setErr] = useState('');
  async function go(e) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    try { const r = await api('/api/admin/marketing/campaigns', { method: 'POST', body: { name: f.get('name'), channel: f.get('channel'), objective: f.get('objective'), starts_on: f.get('starts_on') || null, ends_on: f.get('ends_on') || null, budget_cents: String(f.get('budget')).trim() ? toCents(f.get('budget')) : null } }); onDone(r.id); } catch (x) { setErr(x.message); }
  }
  return (
    <aside className="ta-drawer" aria-label="New campaign"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">New campaign</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <form onSubmit={go} style={{ display: 'grid', gap: 12 }}>
        <label className="ta-field">Name<input className="ta-input" name="name" required maxLength={100} /></label>
        <label className="ta-field">Channel<select className="ta-input" name="channel">{CHANNELS.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></label>
        <label className="ta-field">Objective (optional)<input className="ta-input" name="objective" maxLength={300} /></label>
        <label className="ta-field">Starts (optional)<input className="ta-input" type="date" name="starts_on" /></label>
        <label className="ta-field">Ends (optional)<input className="ta-input" type="date" name="ends_on" /></label>
        <label className="ta-field">Planned budget, USD (optional)<input className="ta-input" name="budget" inputMode="decimal" /></label>
        <p className="ta-sub" style={{ fontSize: 12 }}>It starts as a draft. Nothing tracks until you set it to Active.</p>
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}<button className="ta-btn">Create draft</button></form>
    </aside>
  );
}

function AddLink({ campaignId, onDone, onClose }) {
  const [err, setErr] = useState('');
  async function go(e) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    try { await api('/api/admin/marketing/links', { method: 'POST', body: { campaign_id: campaignId || null, kind: f.get('kind'), label: f.get('label'), location: f.get('location'), destination: f.get('destination'), utm_source: f.get('source') } }); onDone(); } catch (x) { setErr(x.message); }
  }
  return (
    <aside className="ta-drawer" style={{ zIndex: 60 }} aria-label="New link"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">New QR / link</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <form onSubmit={go} style={{ display: 'grid', gap: 12 }}>
        <label className="ta-field">Type<select className="ta-input" name="kind"><option value="qr">QR code (printed / on screen)</option><option value="link">Short link (social bio, email)</option></select></label>
        <label className="ta-field">Label<input className="ta-input" name="label" required maxLength={100} placeholder="Poster — Lower East Side" /></label>
        <label className="ta-field">Where it is placed (optional)<input className="ta-input" name="location" maxLength={120} /></label>
        <label className="ta-field">Leads to<select className="ta-input" name="destination">{DESTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="ta-field">Source name (optional, defaults to the label)<input className="ta-input" name="source" maxLength={60} /></label>
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}<button className="ta-btn">Create</button></form>
    </aside>
  );
}

function LinkCard({ l, user, onChange, show }) {
  const edit = can(user, 'marketing.edit');
  const set = async (body, msg) => { try { await api(`/api/admin/marketing/links/${l.id}`, { method: 'PATCH', body }); show(msg); onChange(); } catch (x) { show(x.message); } };
  return (
    <div className="ta-card" style={{ padding: 14, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
        {l.kind === 'qr' && <img src={`/api/admin/marketing/links/${l.id}/qr.svg`} alt={`QR code for ${l.label}`} width="112" height="112" style={{ background: '#fff', borderRadius: 6, flex: 'none' }} />}
        <div style={{ minWidth: 0, flex: 1 }}>
          <b>{l.label}</b> <Pill s={l.status} />
          <div style={{ color: 'var(--mute)', fontSize: 12, wordBreak: 'break-all' }}>{l.short_url}</div>
          <div style={{ color: 'var(--tx2)', fontSize: 12, marginTop: 4 }}>{label(l.kind)} · leads to {l.destination} · source “{l.utm_source}”{l.location ? ` · ${l.location}` : ''}</div>
          <div style={{ marginTop: 6 }}><b>{fmt(l.scans)}</b> scans · {fmt(l.registrations)} registered · {fmt(l.reservations)} reservations</div>
        </div>
      </div>
      <div className="ta-actions">
        <button className="ta-btn ghost" onClick={() => navigator.clipboard?.writeText(l.short_url).then(() => show('Link copied'))}>Copy link</button>
        {l.kind === 'qr' && <a className="ta-btn ghost" href={`/api/admin/marketing/links/${l.id}/qr.svg`} download={`${l.code}.svg`}>Download SVG</a>}
        {edit && l.status === 'active' && <button className="ta-btn ghost" onClick={() => set({ status: 'paused' }, 'Paused')}>Pause</button>}
        {edit && l.status === 'paused' && <button className="ta-btn ghost" onClick={() => set({ status: 'active' }, 'Resumed')}>Resume</button>}
        {edit && l.status !== 'retired' && <select className="ta-input" style={{ width: 'auto' }} aria-label="Change destination" value={l.destination} onChange={(e) => set({ destination: e.target.value }, 'Destination changed — the printed code stays the same')}>{DESTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}
        {edit && l.status !== 'retired' && <button className="ta-btn ghost" onClick={() => confirm('Retire this code permanently? Anyone scanning it will land on the normal site, untracked. This cannot be undone.') && set({ status: 'retired' }, 'Retired')}>Retire</button>}
      </div>
    </div>
  );
}

function Detail({ id, user, onClose, onChange, show }) {
  const [d, setD] = useState(null), [err, setErr] = useState(''), [adding, setAdding] = useState(false);
  const load = useCallback(() => api(`/api/admin/marketing/campaigns/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <aside className="ta-drawer">{err || 'Loading…'}</aside>;
  const c = d.campaign, m = d.metrics, edit = can(user, 'marketing.edit');
  const status = async (s) => { try { await api(`/api/admin/marketing/campaigns/${id}`, { method: 'PATCH', body: { status: s } }); show(`Campaign ${s}`); load(); onChange(); } catch (x) { setErr(x.message); } };
  const reload = () => { load(); onChange(); };
  return (
    <aside className="ta-drawer" style={{ width: 'min(100%,680px)' }} aria-label="Campaign"><div className="ta-tools" style={{ justifyContent: 'space-between' }}><h2 className="serif">{c.name}</h2><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <div><Pill s={c.status} /> <span style={{ color: 'var(--mute)', marginLeft: 8 }}>{label(c.channel)} · key “{c.slug}”{c.starts_on || c.ends_on ? ` · ${c.starts_on || '…'} → ${c.ends_on || '…'}` : ''}</span></div>
      {c.objective && <p className="ta-sub">{c.objective}</p>}
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      {edit && <div className="ta-actions">
        {['draft', 'paused'].includes(c.status) && <button className="ta-btn" onClick={() => status('active')}>{c.status === 'draft' ? 'Activate' : 'Resume'}</button>}
        {c.status === 'active' && <button className="ta-btn ghost" onClick={() => status('paused')}>Pause</button>}
        {c.status !== 'ended' && <button className="ta-btn ghost" onClick={() => confirm('End this campaign? It cannot be restarted and its codes stop tracking.') && status('ended')}>End</button>}
      </div>}
      {c.status !== 'active' && <div className="ta-note">{c.status === 'draft' ? 'Draft: its QR codes are not live yet. Scans land on the normal site and are not attributed.' : `${label(c.status)}: scans land on the normal site and are not attributed.`}</div>}
      <H>Results — first-touch attribution</H>
      <div>{FUNNEL.map(([k, t], i) => { const prev = i ? m[FUNNEL[i - 1][0]] : null; return <div className="ta-row" key={k}><span>{t}</span><span><b>{fmt(m[k])}</b>{prev ? <small style={{ color: 'var(--mute)', marginLeft: 8 }}>{prev ? `${Math.round((m[k] / prev) * 100)}% of previous` : ''}</small> : null}</span></div>; })}
        <div className="ta-row"><span>Unique scanners (daily, approximate)</span><b>{fmt(m.unique_visitors)}</b></div>
        <div className="ta-row"><span>Bot / preview fetches (excluded)</span><b>{fmt(m.bot_scans)}</b></div>
        <div className="ta-row"><span>Scans while paused / outside dates</span><b>{fmt(m.inactive_scans)}</b></div>
        {c.budget_cents != null && <div className="ta-row"><span>Planned budget</span><b>{usd(c.budget_cents)}</b></div>}
        {m.cost_per_registration != null && <div className="ta-row"><span>Budget ÷ registrations</span><b>{usd(m.cost_per_registration)}</b></div>}</div>
      <p className="ta-sub" style={{ fontSize: 12 }}>{d.attribution_note} Budget is a plan, not recorded spend.</p>
      <H>Scans, last 30 days</H><Bars data={d.daily} />
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><H>QR codes &amp; links ({d.links.length})</H>{edit && c.status !== 'ended' && <button className="ta-btn" onClick={() => setAdding(true)}>Add QR / link</button>}</div>
      {d.links.length === 0 ? <div className="ta-card ta-empty">No codes yet.</div> : d.links.map((l) => <LinkCard key={l.id} l={l} user={user} onChange={reload} show={show} />)}
      {adding && <AddLink campaignId={id} onClose={() => setAdding(false)} onDone={() => { setAdding(false); show('Created'); reload(); }} />}
    </aside>
  );
}

function BaseUrl({ o, user, onSaved }) {
  const [v, setV] = useState(o.base_url_set ? o.base_url : ''), [err, setErr] = useState('');
  const edit = can(user, 'marketing.edit');
  async function save(e) { e.preventDefault(); setErr(''); try { await api('/api/admin/marketing/settings', { method: 'PUT', body: { public_base_url: v } }); onSaved(); } catch (x) { setErr(x.message); } }
  return (
    <form className="ta-card" onSubmit={save} style={{ display: 'grid', gap: 8 }}>
      <h3>Public website address</h3>
      <p className="ta-sub" style={{ fontSize: 12 }}>QR codes and short links are built from this address. Currently <b>{o.base_url}</b>{o.base_url_set ? '' : ' (taken from this server — not a saved setting)'}.</p>
      {o.base_warning && <div className="ta-note" role="alert">{o.base_warning}</div>}
      {edit && <div className="ta-actions"><input className="ta-input" style={{ maxWidth: 320 }} aria-label="Public website address" placeholder="https://your-domain.com" value={v} onChange={(e) => setV(e.target.value)} /><button className="ta-btn ghost">Save address</button></div>}
      {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      <p className="ta-sub" style={{ fontSize: 12 }}>Printed codes keep working only if this address's /q/ path reaches the TS252 server. Do not print until the live domain is decided.</p>
    </form>
  );
}

function AllLinks({ user, show, open }) {
  const [rows, setRows] = useState(null), [adding, setAdding] = useState(false);
  const load = useCallback(() => api('/api/admin/marketing/links').then((d) => setRows(d.rows)), []);
  useEffect(() => { load(); }, [load]);
  return (<>
    <div className="ta-tools" style={{ justifyContent: 'space-between' }}><p className="ta-sub">Every code and short link, including ones not attached to a campaign.</p>{can(user, 'marketing.edit') && <button className="ta-btn" onClick={() => setAdding(true)}>New QR / link</button>}</div>
    {!rows ? <div className="ta-skel" /> : rows.length === 0 ? <div className="ta-card ta-empty">No codes yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>Label</th><th>Campaign</th><th>Type</th><th>Status</th><th>Code</th><th>Scans</th></tr></thead><tbody>{rows.map((l) => <tr key={l.id} tabIndex={0} style={{ cursor: l.campaign_id ? 'pointer' : 'default' }} onClick={() => l.campaign_id && open(l.campaign_id)}><td>{l.label}</td><td>{l.campaign_name || '— none —'}</td><td>{label(l.kind)}</td><td><Pill s={l.status} /></td><td>{l.code}</td><td>{fmt(l.scans)}</td></tr>)}</tbody></table></div>}
    {adding && <AddLink onClose={() => setAdding(false)} onDone={() => { setAdding(false); show('Created'); load(); }} />}
  </>);
}

export default function Campaigns({ user }) {
  const [tab, setTab] = useState('campaigns'), [o, setO] = useState(null), [err, setErr] = useState(''), [sel, setSel] = useState(null), [creating, setCreating] = useState(false);
  const [toast, show] = useToast();
  const load = useCallback(() => api('/api/admin/marketing/overview').then(setO).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="ta-page">
      <div><h1>Campaigns &amp; QR</h1><p className="ta-sub">Track where guests come from: QR codes, short links and campaign results.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {o && <BaseUrl key={o.base_url} o={o} user={user} onSaved={load} />}
      <div className="ta-seg" role="tablist">{[['campaigns', 'Campaigns'], ['links', 'All codes & links']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'campaigns' && <>
        <div className="ta-tools" style={{ justifyContent: 'space-between' }}><p className="ta-sub">{o ? `${fmt(o.scans_30d)} scans in the last 30 days.` : ''}</p>{can(user, 'marketing.edit') && <button className="ta-btn" onClick={() => setCreating(true)}>New campaign</button>}</div>
        {!o ? <div className="ta-skel" /> : o.campaigns.length === 0 ? <div className="ta-card ta-empty">No campaigns yet. Create one, add a QR code, then activate it.</div> : <div className="ta-tablewrap"><table><thead><tr><th>Campaign</th><th>Status</th><th>Channel</th><th>Codes</th><th>Scans</th><th>Registered</th><th>Reservations</th></tr></thead><tbody>{o.campaigns.map((c) => <tr key={c.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setSel(c.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(c.id)}><td>{c.name}</td><td><Pill s={c.status} /></td><td>{label(c.channel)}</td><td>{c.links}</td><td>{fmt(c.scans)}</td><td>{fmt(c.registrations)}</td><td>{fmt(c.reservations)}</td></tr>)}</tbody></table></div>}</>}
      {tab === 'links' && <AllLinks user={user} show={show} open={(id) => { setTab('campaigns'); setSel(id); }} />}
      {creating && <NewCampaign onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); load(); setSel(id); }} />}
      {sel && !creating && <Detail id={sel} user={user} show={show} onClose={() => setSel(null)} onChange={load} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
