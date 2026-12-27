import { useEffect, useState } from 'react';
import { api, fmtDate } from '../api.js';

export default function Activity() {
  const [rows, setRows] = useState(null), [err, setErr] = useState('');
  useEffect(() => { api('/api/admin/audit').then((r) => setRows(r.rows)).catch((e) => setErr(e.message)); }, []);
  return (
    <div className="ta-page"><div><h1>Activity logs</h1><p className="ta-sub">Every sensitive action, including denied attempts. Passwords are never logged.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!rows && !err && <div className="ta-skel" />}
      {rows && (rows.length === 0 ? <div className="ta-card ta-empty">No activity yet.</div> : <div className="ta-tablewrap"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th><th>Outcome</th></tr></thead><tbody>{rows.map((r, i) => <tr key={i}><td>{fmtDate(r.at)}</td><td>{r.user_email || 'system'}</td><td>{r.action}</td><td>{r.entity || '—'}</td><td>{r.outcome}</td></tr>)}</tbody></table></div>)}
    </div>
  );
}
