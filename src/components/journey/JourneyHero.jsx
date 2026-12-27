import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { chapters, chapterAt, localProgress, wrapperHeightVh } from '../../config/journeyConfig.js';
import { journeyCopy } from '../../config/content/journey.js';
import { useScrollProgress } from '../../hooks/useScrollProgress.js';
import { track } from '../../lib/track.js';
import SequenceCanvas from './SequenceCanvas.jsx';
import JourneyChapter from './JourneyChapter.jsx';
import JourneyEnd from './JourneyEnd.jsx';
import { siteConfig } from '../../config/siteConfig.js';
import styles from './Journey.module.css';

// Dev + `review` mode only. In a normal production build both are false, so this chunk
// (and the clips) never ship. `npm run build:review` turns them on for private review deploys.
const ChapterVideo = (import.meta.env.DEV || import.meta.env.MODE === 'review') ? lazy(() => import('./ChapterVideo.jsx')) : null;

function useIsPortrait() {
  const q = '(max-width: 768px), (orientation: portrait)';
  const [v, setV] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setV(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return v;
}

// Fade in over the first part of a chapter, out over the last part.
const textOpacity = (lp, first) => Math.min(first ? 1 : lp / 0.22, (1 - lp) / 0.18);

export default function JourneyHero() {
  const wrapperRef = useRef(null);
  const progress = useScrollProgress(wrapperRef);
  const portrait = useIsPortrait();
  const orientation = portrait ? 'portrait' : 'landscape';
  const active = chapterAt(progress);
  const lp = localProgress(active, progress);
  const [skipped, setSkipped] = useState(false);
  const seenRef = useRef(new Set());

  useEffect(() => {
    track('journey_view');
  }, []);
  useEffect(() => {
    if (!seenRef.current.has(active.id)) {
      seenRef.current.add(active.id);
      track('journey_chapter_view', { chapter: active.id });
      if (active.id === 'doorway') track('journey_complete');
    }
  }, [active.id]);

  const skip = (e) => {
    e.preventDefault();
    track('journey_skip');
    setSkipped(true);
    const end = document.getElementById('journey-end');
    end?.scrollIntoView({ behavior: 'auto', block: 'start' });
    end?.focus({ preventScroll: true });
  };

  // Image fades through black at chapter edges (opacity only).
  const edgeIn = active.n === 1 ? 1 : lp / 0.08;
  const edgeOut = active.id === 'doorway' ? 1 : (1 - lp) / 0.08;
  const edge = Math.min(1, edgeIn, edgeOut);
  const heightVh = portrait ? wrapperHeightVh.mobile : wrapperHeightVh.desktop;

  return (
    <>
      <a className={styles.skip} href="#journey-end" onClick={skip}>{journeyCopy.skipLink.text}</a>
      <section ref={wrapperRef} className={styles.wrapper} style={{ height: `${heightVh}vh` }}
               aria-label={journeyCopy.pageTitle.text}>
        <div className={styles.stage}>
          <div className={styles.media} style={{ opacity: progress === 1 ? 0 : 0.2 + 0.8 * Math.max(edge, 0) }}>
            {(() => {
              const canvas = <SequenceCanvas chapter={active} progress={lp} orientation={orientation} treatment={siteConfig.photoTreatment} />;
              const showDoorwayStill = import.meta.env.DEV && active.id === 'doorway'
                && active.sequences[orientation].status === 'placeholder' && lp >= 0.8;
              const fallback = showDoorwayStill ? (
                <img className={styles.doorwayStill} src="/reference/doorway-reveal.jpg"
                  alt="A New York street at night seen through an open door." />
              ) : canvas;
              return ChapterVideo
                ? <Suspense fallback={canvas}><ChapterVideo chapterId={active.id} orientation={orientation} fallback={fallback} /></Suspense>
                : canvas;
            })()}
          </div>
          {chapters.map((c) => {
            const isActive = c.id === active.id;
            return (
              <JourneyChapter key={c.id} chapter={c}
                opacity={isActive ? Math.max(0, textOpacity(lp, c.n === 1)) : 0}
                shift={isActive ? (1 - Math.min(1, lp / 0.22)) * 14 : 14} />
            );
          })}
          <div className={styles.hud} aria-hidden="true">
            <span className={styles.sense}>{active.sense ?? ''}</span>
            <span className={styles.ticks}>
              {chapters.map((c) => <i key={c.id} data-on={c.n <= active.n} />)}
            </span>
          </div>
          <p className={styles.cue} aria-hidden="true" style={{ opacity: progress < 0.03 ? 1 : 0 }}>Scroll</p>
        </div>
      </section>
      <JourneyEnd animate={!skipped} />
    </>
  );
}
