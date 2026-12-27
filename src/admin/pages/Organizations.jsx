import { useCallback, useEffect, useState } from 'react';
import { api, label, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';
import { Logo } from './Board.jsx';

const readDataUrl = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });

function OrgDrawer({ org, segments, user, onClose, onSaved, show }) {
  const [emps, setEmps] = useState(null);
  const loadEmps = useCallback(() => { if (org.id && can(user, 'cards.view')) api(`/api/admin/organizations/${org.id}/employees`).then((r) => setEmps(r.rows)).catch(() => {}); }, [org.id, user]);
  useEffect(() => { loadEmps(); }, [loadEmps]);
  const submit = async (e) => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    const body = Object.fromEntries(['name', 'org_code', 'org_type', 'contact_name', 'contact_email', 'contact_phone', 'booking_priority', 'max_seats_per_slot', 'valid_from', 'valid_until', 'verification', 'status'].map((k) => [k, f.get(k)]));
    body.segment_ids = f.getAll('segment_ids');
    const file = f.get('logo');
    try {
      if (file?.size) { if (file.size > 300 * 1024) throw new Error('Logo must be under 300 KB.'); body.logo = await readDataUrl(file); }
      else if (f.get('remove_logo') === 'on') body.logo = null;
      await api(org.id ? `/api/admin/organizations/${org.id}` : '/api/admin/organizations', { method: org.id ? 'PATCH' : 'POST', body });
      show('Organization saved'); onSaved();
    } catch (x) { show(x.message); }
  };
  const addEmps = async (e) => {
    e.preventDefault(); const form = e.currentTarget;
    try { const r = await api(`/api/admin/organizations/${org.id}/employees`, { method: 'POST', body: { lines: new FormData(form).get('lines') } }); show(`${r.added} added${r.failed.length ? `, ${r.failed.length} skipped` : ''}`); form.reset(); loadEmps(); } catch (x) { show(x.message); }
  };
  const inp = (name, text, v, extra) => <label className="ta-field">{text}<input className="ta-input" name={name} defaultValue={v ?? ''} {...extra} /></label>;
  const may = can(user, 'corporate.edit');
  return (
    <aside className="ta-drawer" aria-label="Organization">
      <div className="ta-row"><b>{org.id ? org.name : 'New organization'}</b><button className="ta-btn ghost" onClick={onClose}>Close</button></div>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
        {inp('name', 'Organization name', org.name, { required: true })}
        <div className="ta-formgrid">
          {inp('org_code', 'Unique code (2–10 letters)', org.org_code, { required: true, maxLength: 10, pattern: '[A-Za-z0-9]{2,10}' })}
          <label className="ta-field">Type<select className="ta-input" name="org_type" defaultValue={org.org_type || 'corporate'}><option value="corporate">Corporate</option><option value="institutional">Institutional</option></select></label>
          {inp('contact_name', 'Contact person', org.contact_name)}
          {inp('contact_email', 'Contact email', org.contact_email, { type: 'email' })}
          {inp('contact_phone', 'Contact number', org.contact_phone)}
          {inp('booking_priority', 'Booking priority (0–100)', org.booking_priority ?? 0, { type: 'number', min: 0, max: 100 })}
          {inp('max_seats_per_slot', 'Seats per time (blank = no limit)', org.max_seats_per_slot, { type: 'number', min: 1 })}
          {inp('valid_from', 'Membership valid from', org.valid_from, { type: 'date' })}
          {inp('valid_until', 'Membership valid until', org.valid_until, { type: 'date' })}
          <label className="ta-field">Status<select className="ta-input" name="status" defaultValue={org.status || 'active'}>{['active', 'suspended', 'closed'].map((x) => <option key={x} value={x}>{label(x)}</option>)}</select></label>
        </div>
        <label className="ta-field">How activations are verified<select className="ta-input" name="verification" defaultValue={org.verification || 'admin_approval'}><option value="admin_approval">Administrator approves each one</option><option value="approved_list">Must match the approved employee list</option></select><small>Corporate email verification needs an email service, which is not connected.</small></label>
        <fieldset className="ta-field"><legend>Allocated booking segments (none ticked = all for its category)</legend>{segments.length === 0 ? <small>No segments yet.</small> : segments.map((x) => <label key={x.id}><input type="checkbox" name="segment_ids" value={x.id} defaultChecked={org.segment_ids?.includes(x.id)} /> {x.name}</label>)}</fieldset>
        <label className="ta-field">Logo (PNG, JPEG or WebP, under 300 KB)<input className="ta-input" type="file" name="logo" accept="image/png,image/jpeg,image/webp" /></label>
        {org.logo && <label><Logo src={org.logo} name={org.name} /> <input type="checkbox" name="remove_logo" /> Remove logo</label>}
        {may && <button className="ta-btn">Save</button>}
      </form>
      {org.id && emps && (
        <div style={{ display: 'grid', gap: 10 }}>
          <b>Approved employee list ({emps.length})</b>
          {emps.slice(0, 200).map((e) => <div key={e.id} className="ta-row"><span>{e.full_name || e.email}<small style={{ display: 'block', color: 'var(--mute)' }}>{e.email}{e.employee_id ? ` · ${e.employee_id}` : ''}</small></span>{can(user, 'cards.manage') && <button className="ta-btn ghost" onClick={() => api(`/api/admin/employees/${e.id}`, { method: 'DELETE' }).then(loadEmps).catch((x) => show(x.message))}>Remove</button>}</div>)}
          {can(user, 'cards.manage') && <form onSubmit={addEmps} style={{ display: 'grid', gap: 8 }}><label className="ta-field">Add people: one per line — email, name, employee ID<textarea className="ta-input" name="lines" rows={4} required /></label><button className="ta-btn ghost">Add to list</button></form>}
        </div>
      )}
    </aside>
  );
}

export default function Organizations({ user }) {
  const [d, setD] = useState(null), [err, setErr] = useState(''), [open, setOpen] = useState(null);
  const [toast, show] = useToast();
  const load = useCallback(() => api('/api/admin/organizations').then(setD).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="ta-page">
      <div className="ta-tools" style={{ justifyContent: 'space-between' }}><div><h1>Organizations</h1><p className="ta-sub">Corporate and institutional profiles and their card totals.</p></div>{can(user, 'corporate.edit') && <button className="ta-btn" onClick={() => setOpen({})}>New organization</button>}</div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!d && !err && <div className="ta-skel" />}
      {d && (d.rows.length === 0 ? <div className="ta-card ta-empty">No organizations yet.</div> : (
        <div className="ta-tablewrap"><table><thead><tr><th>Logo</th><th>Name</th><th>Code</th><th>Type</th><th>Contact</th><th>Cards</th><th>Activated</th><th>Unactivated</th><th>Blocked</th><th>Priority</th><th>Valid until</th><th>Status</th><th></th></tr></thead>
          <tbody>{d.rows.map((o) => <tr key={o.id}><td><Logo src={o.logo} name={o.name} /></td><td>{o.name}</td><td>{o.org_code || <span style={{ color: 'var(--warn)' }}>Needs a code</span>}</td><td>{label(o.org_type)}</td><td>{o.contact_name || '—'}<small style={{ display: 'block', color: 'var(--mute)' }}>{[o.contact_email, o.contact_phone].filter(Boolean).join(' · ')}</small></td><td>{o.cards.total}</td><td>{o.cards.activated}</td><td>{o.cards.unactivated}{o.cards.pending ? ` (${o.cards.pending} pending)` : ''}</td><td>{o.cards.blocked}</td><td>{o.booking_priority}</td><td>{o.valid_until || '—'}</td><td><span className={`ta-pill ta-st-${o.status}`}>{label(o.status)}</span></td><td><button className="ta-btn ghost" onClick={() => setOpen(o)}>Open</button></td></tr>)}</tbody></table></div>
      ))}
      {open && <OrgDrawer key={open.id || 'new'} org={open} segments={d?.segments || []} user={user} show={show} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); }} />}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
