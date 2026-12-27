// Development only: this file is not included in production builds (see App.jsx). No passwords are sent to the browser.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import '../admin/admin.css';
import { api } from '../admin/api.js';

export default function Demo() {
  const [roles, setRoles] = useState(null), [user, setUser] = useState(null);
  useEffect(() => { api('/api/demo/roles').then((r) => setRoles(r.roles)).catch(() => setRoles([])); api('/api/auth/me').then((r) => setUser(r.user)).catch(() => {}); }, []);
  return (
    <div className="ta" style={{ padding: '32px 20px' }}>
      <div style={{ maxWidth: 1100, margin: '0 auto', display: 'grid', gap: 20 }}>
        <div><h1 style={{ font: '700 40px Georgia,serif', letterSpacing: '.08em' }}>TS252</h1><p style={{ color: 'var(--tx2)' }}>Explore the Control Room · DEMO data only · passwords are in TS252-DEMO-LOGINS.txt</p></div>
        {user && <div className="ta-banner">Signed in as {user.name} ({user.roleLabel}). <button className="ta-btn ghost" onClick={() => api('/api/auth/logout', { method: 'POST', body: {} }).then(() => setUser(null))}>Sign out</button></div>}
        {roles?.length === 0 && <div className="ta-banner">Demo mode is off. Stop the server and run <code>./start-demo.sh</code>.</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: 14 }}>
          {roles?.map((r) => <article key={r.email} className="ta-card" style={{ display: 'grid', gap: 8 }}>
            <span aria-hidden="true" style={{ width: 40, height: 40, borderRadius: 10, border: '1px solid var(--redbd)', background: 'var(--redsurf)', display: 'grid', placeItems: 'center', font: '600 15px Georgia,serif' }}>{r.label.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
            <b>{r.label}</b><span style={{ color: 'var(--tx2)' }}>{r.about}</span><small style={{ color: 'var(--mute)' }}>{r.email}</small>
            <Link className="ta-btn" style={{ textAlign: 'center' }} to={`/login?email=${encodeURIComponent(r.email)}`} onClick={() => api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {})}>Open login</Link>
          </article>)}
        </div>
      </div>
    </div>
  );
}
