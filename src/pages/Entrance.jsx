import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import BackdropVideo from '../components/intro/BackdropVideo.jsx';
import VoiceAccess from '../components/intro/VoiceAccess.jsx';
import styles from '../components/entrance/Entrance.module.css';

// Used when the settings cannot be loaded (for example on static hosting). Mirrors DEFAULT_INTRO on the server.
const FALLBACK = { enabled: true, desktop: '/media/loading-1080.mp4', mobile: '/media/loading-720.mp4', poster: '/media/loading-poster.jpg', frequency: 'every', skip: true, sound: false, transition_ms: 900,
  background: true, loop: true, position_desktop: '50% 50%', position_mobile: '42% 50%', overlay_desktop: 78, overlay_mobile: 88, voice: false };

// Order: supplied video → voice entry → the sign-in choices, all over the same video.
export default function Entrance() {
  const [step, setStep] = useState(null), [cfg, setCfg] = useState(null);
  useEffect(() => {
    let off = false;
    const get = (u) => fetch(u, { signal: AbortSignal.timeout(2500) }).then((r) => r.json());
    const start = (c, me) => {
      if (off) return;
      const seen = sessionStorage.getItem('ts252_intro') === '1', passed = sessionStorage.getItem('ts252_voice') === '1';
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const voice = c.voice && !passed && !me.user;             // signed-in members skip the public challenge
      setCfg({ ...c, voice });
      setStep(c.enabled && !reduced && !(c.frequency === 'session' && seen) ? 'video' : voice ? 'voice' : 'choices');
    };
    Promise.all([get('/api/public/intro'), get('/api/auth/me').catch(() => ({}))])
      .then(([c, me]) => { if (!c.desktop) throw new Error('none'); start({ ...FALLBACK, ...c }, me); })
      .catch(() => start(FALLBACK, {}));
    return () => { off = true; };
  }, []);

  if (!step) return <div style={{ position: 'fixed', inset: 0, background: '#000' }} />;
  const introEnd = () => { sessionStorage.setItem('ts252_intro', '1'); setStep((s) => (s === 'video' ? (cfg.voice ? 'voice' : 'choices') : s)); };
  const look = { '--pos-desktop': cfg.position_desktop, '--pos-mobile': cfg.position_mobile, '--shade-desktop': cfg.overlay_desktop / 100, '--shade-mobile': cfg.overlay_mobile / 100 };
  return (
    <div className={styles.root} style={look}>
      <BackdropVideo settings={cfg} step={step} onIntroEnd={introEnd} />
      {step === 'voice' && <VoiceAccess settings={cfg} onEnter={() => { sessionStorage.setItem('ts252_voice', '1'); setStep('choices'); }} />}
      {step === 'choices' && <Choices />}
    </div>
  );
}

const after = (ms, duration) => ({ animationDelay: `${ms}ms`, animationDuration: `${duration}ms` });

function Choices() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <span className="brand">TS252<i>.</i></span>
      </header>
      <main className={styles.main}>
        <div className={styles.ready}>
          <h1 className={`${styles.headline} ${styles.rise}`} style={after(0, 600)}>THE TODDY IS READY.</h1>
          <p className={`${styles.sub} ${styles.rise}`} style={after(100, 500)}>How would you like to come in?</p>
          <nav className={styles.choices} aria-label="Sign in options">
            <Link className={`btn btn--red ${styles.rise}`} style={after(200, 400)} to="/signup">Create Account</Link>
            <Link className={`btn ${styles.ghost} ${styles.rise}`} style={after(300, 400)} to="/login">Login</Link>
            <Link className={`btn ${styles.ghost} ${styles.rise}`} style={after(400, 400)} to="/members">Members Login</Link>
          </nav>
          <p className={`${styles.note} ${styles.rise}`} style={after(500, 400)}>New guests create an account. Membership card holders use Members Login.</p>
          <Link className={`${styles.explore} ${styles.rise}`} style={after(500, 400)} to="/home">Explore the experience <span aria-hidden="true">→</span></Link>
        </div>
      </main>
      <footer className={styles.footer}>New York City</footer>
    </div>
  );
}
