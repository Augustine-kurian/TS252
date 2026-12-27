import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import styles from './Register.module.css';

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let j = {}; try { j = await r.json(); } catch { /* none */ }
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}

function PasswordField({ name, label, autoComplete, hint }) {
  const [show, setShow] = useState(false);
  return (
    <label>{label}{hint && <span> ({hint})</span>}
      <span style={{ display: 'flex', gap: 8 }}>
        <input name={name} type={show ? 'text' : 'password'} autoComplete={autoComplete} required minLength={name === 'password' && autoComplete === 'new-password' ? 10 : undefined} maxLength={128} style={{ flex: 1 }} />
        <button type="button" className="btn btn--ghost" onClick={() => setShow(!show)} aria-pressed={show}>{show ? 'Hide' : 'Show'}</button>
      </span>
    </label>
  );
}

export function Signup() {
  const nav = useNavigate();
  const [state, setState] = useState({ busy: false, error: '' });
  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('password') !== f.get('confirm')) { setState({ busy: false, error: 'The two passwords do not match.' }); return; }
    setState({ busy: true, error: '' });
    try { await post('/api/public/members/signup', { name: f.get('name'), email: f.get('email'), phone: f.get('phone'), password: f.get('password') }); nav('/book'); }
    catch (x) { setState({ busy: false, error: x.message }); }
  }
  return (
    <main className={styles.page}><div className={styles.card}>
      <p className={styles.brand}>TS252</p>
      <form onSubmit={submit}>
        <h1>Create an account.</h1>
        <label>Full name<input name="name" autoComplete="name" required maxLength={120} /></label>
        <label>Email<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
        <label>Mobile number<input name="phone" type="tel" autoComplete="tel" required maxLength={30} /></label>
        <PasswordField name="password" label="Password" autoComplete="new-password" hint="at least 10 characters" />
        <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" required maxLength={128} /></label>
        {state.error && <p role="alert" className={styles.error}>{state.error}</p>}
        <button className="btn btn--red" disabled={state.busy}>{state.busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <p style={{ margin: 0, opacity: 0.75 }}>Already registered? <Link to="/login">Log in</Link></p>
      <p style={{ margin: 0, opacity: 0.6, fontSize: 13 }}><Link to="/">Back</Link></p>
    </div></main>
  );
}

