import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import styles from './Register.module.css';

// Opening the link only reads status. Accepting is an explicit button, so mail scanners cannot consume the invitation.
export default function Invite() {
  const token = useSearchParams()[0].get('token') || '';
  const [info, setInfo] = useState(null), [phase, setPhase] = useState('ask'), [err, setErr] = useState('');
  useEffect(() => { fetch(`/api/public/invitations/${encodeURIComponent(token)}`).then((r) => r.json()).then((j) => { setInfo(j); if (j.accepted) setPhase('done'); }).catch(() => setInfo({ valid: false, reason: 'We could not reach the server. Please try again shortly.' })); }, [token]);
  async function accept() {
    setPhase('working'); setErr('');
    try { const r = await fetch('/api/public/invitations/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); setPhase('done'); }
    catch (e) { setErr(e.message || 'Could not accept.'); setPhase('ask'); }
  }
  return (
    <main className={styles.page}><div className={styles.card}><p className={styles.brand}>TS252</p>
      {!info ? <p>Loading…</p>
        : !info.valid ? <><h1>This invitation can’t be used.</h1><p>{info.reason}</p></>
        : phase === 'done' ? <><h1>Invitation accepted.</h1><p>Thank you{info.guest_name ? `, ${info.guest_name}` : ''}. Accepting is not a booking: our team will confirm your table with you.</p></>
        : <><h1>You are invited{info.guest_name ? `, ${info.guest_name}` : ''}.</h1><p>This invitation is for up to {info.party_size} guests and is valid until {new Date(info.expires_at).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })} New York time.</p>
          {err && <p role="alert" className={styles.error}>{err}</p>}
          <button className="btn btn--red" onClick={accept} disabled={phase === 'working'}>{phase === 'working' ? 'Working…' : 'Accept invitation'}</button></>}
      <Link className="btn btn--ghost" to="/home">Back to TS252</Link></div></main>
  );
}
