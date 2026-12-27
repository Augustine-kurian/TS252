import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { request, CATEGORY_LABEL } from '../lib/customer.js';
import s from './Members.module.css';

export default function CardAccess() {
  const nav = useNavigate();
  const [code, setCode] = useState(''), [card, setCard] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [pending, setPending] = useState(false);
  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };

  const check = (e) => { e.preventDefault(); run(async () => setCard(await request('/api/public/members/card/check', { code }))); };
  const signIn = (e) => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    run(async () => { await request('/api/public/members/login', { email: f.get('email'), password: f.get('password') }); nav('/book'); });
  };
  const activate = (e) => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget));
    run(async () => { const r = await request('/api/public/members/card/activate', { ...f, code }); if (r.status === 'approved') nav('/book'); else setPending(true); });
  };
  const reset = () => { setCard(null); setErr(''); setPending(false); };

  return (
    <main className={s.page}>
      <div className={s.top}><span className="brand">TS252<i>.</i></span><Link to="/">Back</Link></div>
      <div className={s.narrow}>
        <h1>Members Login</h1>
        {!card && (
          <form className={s.form} onSubmit={check}>
            <label>Membership card code
              <input className={s.cardCode} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required minLength={2} maxLength={30} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
            </label>
            <p className={s.muted}>Enter the code printed on the card issued to you.</p>
            {err && <p role="alert" className={s.error}>{err}</p>}
            <button className="btn btn--red" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
          </form>
        )}

        {pending && (
          <div className={s.panel} role="status">
            <b>Activation sent for approval.</b>
            <p className={s.muted}>We will confirm your eligibility before member privileges apply. No email is sent automatically; sign in again to see your status.</p>
            <Link className="btn btn--red" to="/book">View my account</Link>
          </div>
        )}

        {card && !pending && card.state !== 'available' && (
          <>
            <p className={s.muted}>{card.state === 'pending' ? 'This card is waiting for approval. Sign in with the account that activated it.' : 'This card is activated. Sign in with the account it belongs to.'}</p>
            <form className={s.form} onSubmit={signIn}>
              <label>Email<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
              <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={128} /></label>
              {err && <p role="alert" className={s.error}>{err}</p>}
              <button className="btn btn--red" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
              <button type="button" className={s.link} onClick={reset}>Use a different card</button>
            </form>
          </>
        )}

        {card && !pending && card.state === 'available' && (
          <>
            <div className={s.org}>{card.organization?.logo && <img src={card.organization.logo} alt="" />}<div><b>{card.organization?.name || 'Individual membership'}</b><p className={s.muted}>{CATEGORY_LABEL[card.type]} · card {code}</p></div></div>
            <form className={s.form} onSubmit={activate}>
              <label>Full name<input name="full_name" autoComplete="name" required maxLength={120} /></label>
              <label>Email<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
              <label>Mobile number<input name="mobile" type="tel" autoComplete="tel" required maxLength={30} /></label>
              {card.organization && <label>Company or institution name<input name="company_name" autoComplete="organization" required maxLength={160} /></label>}
              {card.organization && <label>Employee ID (if you have one)<input name="employee_id" maxLength={40} autoComplete="off" /></label>}
              <label>Password (at least 10 characters)<input name="password" type="password" autoComplete="new-password" required maxLength={128} /></label>
              <p className={s.muted}>Already have a TS252 account with this email? Enter its password to link the card.</p>
              <p className={s.muted}>{card.verification === 'approved_list' ? 'Your details are checked against the approved list supplied by your organization.' : 'An administrator approves each activation before member privileges apply.'}</p>
              {err && <p role="alert" className={s.error}>{err}</p>}
              <button className="btn btn--red" disabled={busy}>{busy ? 'Activating…' : 'Activate card'}</button>
              <button type="button" className={s.link} onClick={reset}>Use a different card</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
