import { useEffect, useState, useCallback } from 'react';
import { api, fmtDate } from '../api.js';
import { useToast } from '../AdminApp.jsx';

export function MyAccount({ user, onChanged }) {
  const [err, setErr] = useState(''), [done, setDone] = useState(false);
  async function submit(e) {
    e.preventDefault(); setErr(''); setDone(false);
    const f = new FormData(e.currentTarget);
    if (f.get('next') !== f.get('again')) return setErr('The two new passwords do not match.');
    try { await api('/api/admin/password', { method: 'POST', body: { current: f.get('current'), next: f.get('next') } }); setDone(true); e.currentTarget.reset(); onChanged?.(); } catch (x) { setErr(x.message); }
  }
  return (
    <div className="ta-page"><div><h1>My account</h1><p className="ta-sub">{user.name} · {user.email} · {user.roleLabel}</p></div>
      {user.must_change && <div className="ta-banner" role="status">Your password was set by an administrator. Please choose your own now.</div>}
      <form className="ta-card" onSubmit={submit} style={{ display: 'grid', gap: 12, maxWidth: 420 }}>
        <h3>Change password</h3>
        <label className="ta-field">Current password<input className="ta-input" name="current" type="password" autoComplete="current-password" required /></label>
        <label className="ta-field">New password <small>(at least 12 characters)</small><input className="ta-input" name="next" type="password" autoComplete="new-password" minLength={12} required /></label>
        <label className="ta-field">New password again<input className="ta-input" name="again" type="password" autoComplete="new-password" minLength={12} required /></label>
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
        {done && <p role="status" style={{ color: 'var(--ok)' }}>Password changed. Your other sessions were signed out.</p>}
        <button className="ta-btn">Change password</button>
      </form>
    </div>
  );
}

export default function Staff({ user }) {
  const [d, setD] = useState(null), [err, setErr] = useState(''), [secret, setSecret] = useState(null);
  const [toast, show] = useToast();
  const load = useCallback(() => api('/api/admin/staff').then(setD).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const run = async (fn, msg) => { try { const r = await fn(); if (msg) show(msg); load(); return r; } catch (e) { show(e.message); } };
  async function add(e) {
    e.preventDefault(); const form = e.currentTarget; const f = new FormData(form);
    const r = await run(() => api('/api/admin/staff', { method: 'POST', body: { name: f.get('name'), email: f.get('email'), role: f.get('role') } }));
    if (r) { setSecret({ who: f.get('email'), pw: r.temp_password }); form.reset(); }
  }
  return (
    <div className="ta-page"><div><h1>Staff</h1><p className="ta-sub">Who can sign in to this dashboard, and what each person can do. Roles are enforced on the server.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {secret && <div className="ta-code" role="status"><b>Temporary password for {secret.who}</b><code style={{ fontSize: 18 }}>{secret.pw}</code><small style={{ color: 'var(--tx2)' }}>Shown once. Send it to them privately: they must choose a new password at first sign-in. No email is sent by this system.</small><button className="ta-btn ghost" onClick={() => setSecret(null)}>I have copied it</button></div>}
      {!d && !err && <div className="ta-skel" />}
      {d && <div className="ta-tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Added</th><th /></tr></thead><tbody>{d.rows.map((s) => (
        <tr key={s.id}><td>{s.name}</td><td>{s.email}</td>
          <td><select className="ta-input" style={{ minWidth: 190 }} aria-label={`Role for ${s.name}`} value={s.role_id} disabled={s.id === user.id} onChange={(e) => run(() => api(`/api/admin/staff/${s.id}`, { method: 'PATCH', body: { role: e.target.value } }), 'Role updated')}>{d.roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></td>
          <td>{!s.active ? 'Disabled' : s.must_change ? 'Must change password' : 'Active'}</td><td>{fmtDate(s.created_at)}</td>
          <td><span className="ta-actions">
            <button className="ta-btn ghost" onClick={async () => { const r = await run(() => api(`/api/admin/staff/${s.id}/reset-password`, { method: 'POST', body: {} })); if (r) setSecret({ who: s.email, pw: r.temp_password }); }}>Reset password</button>
            {s.id !== user.id && <button className="ta-btn ghost" onClick={() => run(() => api(`/api/admin/staff/${s.id}`, { method: 'PATCH', body: { active: !s.active } }), s.active ? 'Disabled' : 'Enabled')}>{s.active ? 'Disable' : 'Enable'}</button>}
          </span></td></tr>))}</tbody></table></div>}
      {d && <form className="ta-card" onSubmit={add} style={{ display: 'grid', gap: 12, maxWidth: 640 }}><h3>Add a staff member</h3>
        <div className="ta-formgrid"><label className="ta-field">Name<input className="ta-input" name="name" required /></label><label className="ta-field">Email<input className="ta-input" name="email" type="email" required /></label></div>
        <label className="ta-field">Role<select className="ta-input" name="role" defaultValue="concierge">{d.roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
        <button className="ta-btn">Create account</button></form>}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
