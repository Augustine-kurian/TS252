import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAttribution } from '../lib/attribution.js';
import { track } from '../lib/track.js';
import styles from './Register.module.css';

// Minimal registration form on the existing tokens. States are real: success shows only after the server saved the record.
export default function Register() {
  const [cfg, setCfg] = useState(null);
  const [state, setState] = useState({ phase: 'idle', error: '', reference: '' });
  useEffect(() => {
    fetch('/api/public/site-config').then((r) => r.json()).then(setCfg).catch(() => setCfg({ registration_open: false, unavailable: true }));
  }, []);

  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setState({ phase: 'sending', error: '', reference: '' });
    const a = getAttribution();
    try {
      const r = await fetch('/api/public/registrations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: f.get('name'), email: f.get('email'), city: f.get('city'), marketingConsent: f.get('consent') === 'on',
          attribution: { sessionId: a.id, source: a.landing.utm_source || (a.landing.referrer ? new URL(a.landing.referrer).hostname.replace(/^www\./, '') : 'direct'), medium: a.landing.utm_medium, campaign: a.landing.utm_campaign, qr: a.landing.qr },
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not register. Please try again.');
      track('registration_submitted');
      setState({ phase: 'done', error: '', reference: j.reference });
    } catch (err) {
      setState({ phase: 'idle', error: err.message || 'Could not register. Please try again.', reference: '' });
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <p className={styles.brand}>TS252</p>
        {state.phase === 'done' ? (
          <>
            <h1>You are on the list.</h1>
            <p>Your reference is <strong>{state.reference}</strong>. We will write when there is news.</p>
            <Link className="btn btn--ghost" to="/home">Back to the journey</Link>
          </>
        ) : !cfg ? (
          <p>Loading…</p>
        ) : !cfg.registration_open ? (
          <>
            <h1>Registration is not open yet.</h1>
            <p>{cfg.unavailable ? 'We could not reach the server. Please try again shortly.' : (cfg.closed_message || 'Please check back soon.')}</p>
            <Link className="btn btn--ghost" to="/home">Back</Link>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <h1>Join the launch list.</h1>
            <label>Name<input name="name" autoComplete="name" required maxLength={120} /></label>
            <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
            <label>City <span>(optional)</span><input name="city" autoComplete="address-level2" maxLength={80} /></label>
            <label className={styles.check}><input type="checkbox" name="consent" /> Email me about TS252 news and invitations.</label>
            {state.error && <p role="alert" className={styles.error}>{state.error}</p>}
            <button className="btn btn--red" disabled={state.phase === 'sending'}>{state.phase === 'sending' ? 'Sending…' : 'Join the list'}</button>
          </form>
        )}
      </div>
    </main>
  );
}
