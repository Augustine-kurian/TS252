import { useEffect, useState, useCallback } from 'react';
import { api, fmtDate, can } from '../api.js';

export default function Members({ user }) {
  const [rows, setRows] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => api('/api/admin/members').then((r) => setRows(r.rows)).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const edit = can(user, 'registrations.edit');
  const act = async (path, body) => { try { await api(path, { method: 'POST', body }); load(); } catch (e) { setErr(e.message); } };
  return (
    <div className="ta-page"><div><h1>Member accounts</h1><p className="ta-sub">People who created a login on the website. Verify someone only after you have confirmed who they are: until then they see no bookings or coin balances. Email verification and password reset need an email provider, which is not connected yet.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!rows && !err && <div className="ta-skel" />}
      {rows && (rows.length === 0 ? <div className="ta-card ta-empty">No member accounts yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Created</th><th>Last login</th><th>Status</th><th /></tr></thead><tbody>{rows.map((m) => (
        <tr key={m.id}><td>{m.name}</td><td>{m.email}</td><td>{fmtDate(m.created_at)}</td><td>{m.last_login_at ? fmtDate(m.last_login_at) : '—'}</td>
          <td>{!m.active ? 'Disabled' : m.verified ? 'Verified' : 'Needs verifying'}</td>
          <td>{edit && <span style={{ display: 'flex', gap: 8 }}>
            {!m.verified && m.active && <button className="ta-btn" onClick={() => act(`/api/admin/members/${m.id}/verify`, {})}>Verify</button>}
            <button className="ta-btn ghost" onClick={() => act(`/api/admin/members/${m.id}/active`, { active: !m.active })}>{m.active ? 'Disable' : 'Enable'}</button>
          </span>}</td></tr>))}</tbody></table></div>)}
    </div>
  );
}
