import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAttribution } from '../lib/attribution.js';
import { track } from '../lib/track.js';
import styles from './Register.module.css';

// Real request form: success only after the server records it. Same reply whether or not the email is already listed.
export default function RequestInvitation() {
  const [cfg, setCfg] = useState(null);
  const [state, setState] = useState({ phase: 'idle', error: '', reference: '' });
  useEffect(() => { fetch('/api/public/site-config').then((r) => r.json()).then(setCfg).catch(() => setCfg({ unavailable: true })); }, []);
  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), a = getAttribution();
    setState({ phase: 'sending', error: '', reference: '' });
    try {
      const r = await fetch('/api/public/invitation-requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: f.get('name'), email: f.get('email'), party_size: Number(f.get('size')), message: f.get('message'), marketingConsent: f.get('consent') === 'on',
          attribution: { source: a.landing.utm_source || (a.landing.referrer ? new URL(a.landing.referrer).hostname.replace(/^www\./, '') : 'direct'), medium: a.landing.utm_medium, campaign: a.landing.utm_campaign, qr: a.landing.qr } }),
      });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not send your request.');
      track('invitation_requested'); setState({ phase: 'done', error: '', reference: j.reference });
    } catch (err) { setState({ phase: 'idle', error: err.message, reference: '' }); }
  }
  return (
    <main className={styles.page}><div className={styles.card}><p className={styles.brand}>TS252</p>
      {state.phase === 'done' ? <><h1>Request received.</h1><p>Your reference is <strong>{state.reference}</strong>. A request is not a booking: we will write to you if an invitation is offered.</p><Link className="btn btn--ghost" to="/home">Back to the journey</Link></>
        : !cfg ? <p>Loading…</p>
        : !cfg.invitation_request_open ? <><h1>Invitation requests are not open yet.</h1><p>{cfg.unavailable ? 'We could not reach the server. Please try again shortly.' : 'Please check back soon.'}</p><Link className="btn btn--ghost" to="/home">Back</Link></>
        : <form onSubmit={submit} noValidate><h1>Request an invitation.</h1>
          <label>Name<input name="name" autoComplete="name" required maxLength={120} /></label>
          <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
          <label>Guests<input name="size" type="number" min="1" max="8" defaultValue="2" /></label>
          <label>Anything we should know <span>(optional)</span><input name="message" maxLength={500} /></label>
          <label className={styles.check}><input type="checkbox" name="consent" /> Email me about TS252 news.</label>
          {state.error && <p role="alert" className={styles.error}>{state.error}</p>}
          <button className="btn btn--red" disabled={state.phase === 'sending'}>{state.phase === 'sending' ? 'Sending…' : 'Request invitation'}</button></form>}
    </div></main>
  );
}
