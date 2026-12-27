import { Link } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { journeyCopy } from '../../config/content/journey.js';
import { track } from '../../lib/track.js';
import styles from './Journey.module.css';

export default function JourneyEnd({ animate = false }) {
  const sectionRef = useRef(null);
  const [revealed, setRevealed] = useState(false);
  const canReveal = animate && typeof IntersectionObserver !== 'undefined';

  useEffect(() => {
    if (!canReveal || revealed) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setRevealed(true);
    });
    observer.observe(sectionRef.current);
    return () => observer.disconnect();
  }, [canReveal, revealed]);
  const revealState = revealed ? 'visible' : 'pending';
  const { end } = journeyCopy;
  return (
    <section ref={sectionRef} data-reveal={canReveal ? revealState : undefined} id="journey-end" className={styles.end} aria-labelledby="journey-end-title" tabIndex={-1}>
      <h2 id="journey-end-title" className={styles.endTitle}><span>NEW YORK.</span>{' '}<span>MEET KERALA.</span></h2>
      <div className={styles.ctas}>
        <Link className="btn btn--red" to="/register" onClick={() => track('hero_cta_click', { cta: 'launch_list' })}>{end.primaryCta.text}</Link>
        <a className="btn btn--ghost" href="#story" onClick={() => track('hero_cta_click', { cta: 'story' })}>{end.secondaryCta.text}</a>
      </div>
    </section>
  );
}
