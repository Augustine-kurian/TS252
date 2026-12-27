import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import styles from './Register.module.css';

// Public one-time VIP activation. Success is shown only after the server accepted the token.
export default function VipActivate() {
  const [params] = useSearchParams();
  const [state, setState] = useState({ phase: 'working' });
  const sent = useRef(false); // the token is single-use: never send it twice (StrictMode re-runs effects in dev)
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    const token = params.get('token');
    if (!token) { setState({ phase: 'error', error: 'This activation link is incomplete.' }); return; }
    fetch('/api/public/vip/activate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not activate.'); setState({ phase: 'done', no: j.membership_no }); })
      .catch((e) => setState({ phase: 'error', error: e.message }));
  }, [params]);
  return (
    <main className={styles.page}><div className={styles.card}><p className={styles.brand}>TS252</p>
      {state.phase === 'working' && <p>Activating your membership…</p>}
      {state.phase === 'done' && <><h1>Welcome to TS252.</h1><p>Your membership <strong>{state.no}</strong> is now active. Your relationship manager will be in touch.</p></>}
      {state.phase === 'error' && <><h1>We could not activate this link.</h1><p role="alert" className={styles.error}>{state.error}</p></>}
      <Link className="btn btn--ghost" to="/">Back to TS252</Link></div></main>
  );
}
