import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import styles from './Register.module.css';

// Opening the link changes nothing (mail scanners prefetch links); the guest confirms with a button.
export default function Unsubscribe() {
  const [params] = useSearchParams();
  const [state, setState] = useState({ phase: 'ask', error: '' });
  async function confirmIt() {
    setState({ phase: 'working', error: '' });
    try {
      const r = await fetch('/api/public/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: params.get('token') }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not unsubscribe.');
      setState({ phase: 'done', error: '' });
    } catch (e) { setState({ phase: 'ask', error: e.message }); }
  }
  return (
    <main className={styles.page}><div className={styles.card}><p className={styles.brand}>TS252</p>
      {state.phase === 'done' ? <><h1>You are unsubscribed.</h1><p>You will no longer receive marketing email from TS252.</p></> : <><h1>Unsubscribe from TS252 emails?</h1><p>You will stop receiving marketing email. This cannot be undone from this page.</p>
        {state.error && <p role="alert" className={styles.error}>{state.error}</p>}
        <button className="btn btn--red" onClick={confirmIt} disabled={state.phase === 'working'}>{state.phase === 'working' ? 'Working…' : 'Yes, unsubscribe me'}</button></>}
      <Link className="btn btn--ghost" to="/">Back to TS252</Link></div></main>
  );
}
