import JourneyHero from '../components/journey/JourneyHero.jsx';
import JourneyStatic from '../components/journey/JourneyStatic.jsx';
import { useLowPowerMode } from '../hooks/useLowPowerMode.js';
import { journeyCopy } from '../config/content/journey.js';
import { track } from '../lib/track.js';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';

export default function Home() {
  const staticReason = useLowPowerMode();
  useEffect(() => { if (staticReason) track('journey_static_mode', { reason: staticReason }); }, [staticReason]);

  return (
    <>
      <header style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 20, padding: '18px var(--gutter)', pointerEvents: 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="brand" style={{ pointerEvents: 'auto' }}>TS252<i>.</i></span>
        <Link to="/login" aria-label="Log in" style={{ pointerEvents: 'auto', color: '#fff', fontSize: '0.75rem', letterSpacing: '0.18em', textTransform: 'uppercase', textDecoration: 'none', border: '1px solid rgba(255,255,255,0.35)', padding: '8px 14px', background: 'rgba(0,0,0,0.35)' }}>Log in</Link>
      </header>
      <main>
        <h1 className="sr-only">TS252.NYC — {journeyCopy.pageTitle.text}</h1>
        {staticReason ? <JourneyStatic /> : <JourneyHero />}
      </main>
    </>
  );
}
