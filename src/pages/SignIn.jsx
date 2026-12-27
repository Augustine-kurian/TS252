import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import '../admin/admin.css';
import { api } from '../admin/api.js';

const Frame = ({ title, children }) => <div className="ta ta-login"><div style={{ width: 'min(100%,380px)' }}><div className="t" style={{ textAlign: 'center' }}><Link to="/"><b style={{ font: '700 40px Georgia,serif', letterSpacing: '.1em' }}>TS252</b></Link><p style={{ color: 'var(--tx2)', margin: '4px 0 20px' }}>{title}</p></div>{children}</div></div>;

export function SignIn() {
  const [q] = useSearchParams(); const nav = useNavigate();
  const [err, setErr] = useState(''), [info, setInfo] = useState(''), [busy, setBusy] = useState(false), [mfa, setMfa] = useState(false), [forgot, setForgot] = useState(false);
  const [email, setEmail] = useState(q.get('email') || '');
  useEffect(() => { if (!q.get('email')) api('/api/auth/me').then((r) => r.user && nav(r.user.home, { replace: true })).catch(() => {}); }, [q, nav]);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr(''); setInfo('');
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (forgot) { setInfo((await api('/api/auth/forgot', { method: 'POST', body: f })).message); return; }
      const r = await api('/api/auth/login', { method: 'POST', body: { ...f, remember: f.remember === 'on' } });
      if (r.mfa_required) { setMfa(true); return; }
      const next = q.get('next');
      // Only return to a page inside your own area (or the booking page).
      nav(next && (next === '/book' || next.split('/')[1] === r.home.split('/')[1]) ? next : r.home, { replace: true });
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <Frame title={forgot ? 'Reset your password' : 'Sign in'}>
      <form onSubmit={submit} style={{ width: '100%' }}>
        <label>Email<input className="ta-input" name="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        {!forgot && <label>Password<input className="ta-input" name="password" type="password" autoComplete="current-password" required autoFocus={Boolean(q.get('email'))} /></label>}
        {mfa && !forgot && <label>Verification code<input className="ta-input" name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus /></label>}
        {!forgot && <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" name="remember" /> Keep me signed in (staff, 30 days)</label>}
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}{info && <p role="status">{info}</p>}
        <button className="ta-btn" disabled={busy}>{forgot ? 'Request reset link' : busy ? 'Signing in…' : 'Sign in'}</button>
        <button type="button" className="ta-btn ghost" onClick={() => { setForgot(!forgot); setErr(''); setInfo(''); }}>{forgot ? 'Back to sign in' : 'Forgot password?'}</button>
      </form>
      <p style={{ textAlign: 'center', marginTop: 20, color: 'var(--tx2)' }}><Link to="/signup" style={{ textDecoration: 'underline' }}>Create an account</Link> · <Link to="/members" style={{ textDecoration: 'underline' }}>Members Login (card)</Link></p>
    </Frame>
  );
}

export function ResetPassword() {
  const [q] = useSearchParams(); const [err, setErr] = useState(''), [done, setDone] = useState(null);
  return (
    <Frame title="Set your password">
      {done ? <p style={{ textAlign: 'center' }}>Password saved. <Link to={`/login?email=${encodeURIComponent(done)}`} style={{ textDecoration: 'underline' }}>Sign in</Link></p> : (
        <form onSubmit={async (e) => { e.preventDefault(); setErr(''); const f = Object.fromEntries(new FormData(e.currentTarget)); if (f.password !== f.again) return setErr('The two passwords do not match.'); try { setDone((await api('/api/auth/reset', { method: 'POST', body: { token: q.get('token'), password: f.password } })).email); } catch (x) { setErr(x.message); } }}>
          <label>New password (10+ characters)<input className="ta-input" name="password" type="password" autoComplete="new-password" minLength="10" required /></label>
          <label>Repeat it<input className="ta-input" name="again" type="password" autoComplete="new-password" required /></label>
          {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
          <button className="ta-btn">Save password</button>
        </form>)}
    </Frame>
  );
}
