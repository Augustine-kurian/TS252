import { lazy, Suspense } from 'react';
import { chapters } from '../../config/journeyConfig.js';
import JourneyEnd from './JourneyEnd.jsx';
import styles from './Journey.module.css';

// Dev-only (stripped from production): poster still of a chapter's reference clip.
const ChapterStill = (import.meta.env.DEV || import.meta.env.MODE === 'review') ? lazy(() => import('./ChapterStill.jsx')) : null;

// Reduced-motion / low-power version: same words, same CTAs, normal scroll.
export default function JourneyStatic() {
  return (
    <div className={styles.staticWrap}>
      {chapters.map((c) => {
        const seq = c.sequences.landscape;
        return (
          <article key={c.id} className={styles.staticChapter}>
            {(() => {
              const slate = (
                <div className={styles.staticSlate} role="img" aria-label={seq.alt}>
                  <strong>{c.n} · {c.name}</strong>
                  <span>SHOT {c.shot}</span>
                  <span>ORIGINAL FOOTAGE PENDING</span>
                </div>
              );
              return ChapterStill
                ? <Suspense fallback={slate}><ChapterStill chapterId={c.id} fallback={slate} /></Suspense>
                : slate;
            })()}
            <div className={styles.staticText}>
              <span className={styles.kicker}>{c.sense ?? 'Doorway'}</span>
              <h2 className={styles.line}>{c.copy}</h2>
            </div>
          </article>
        );
      })}
      <JourneyEnd />
    </div>
  );
}
