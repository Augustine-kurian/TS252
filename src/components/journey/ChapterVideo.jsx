import { useRef } from 'react';
import { clipFor } from '../../config/referenceClips.js';
import styles from './ChapterVideo.module.css';

// DEV PREVIEW ONLY. Muted AI-generated reference clip as a chapter background.
// Rendered via lazy import behind import.meta.env.DEV (JourneyHero). A chapter without a
// configured clip renders `fallback` (its normal placeholder), so this is safe for every chapter.
export default function ChapterVideo({ chapterId, orientation, fallback }) {
  const clip = clipFor(chapterId, orientation);
  const ref = useRef(null);
  if (!clip?.src) return fallback;

  const startAt = clip.startAt ?? 0;
  const restart = () => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = startAt;
    v.play().catch(() => {});
  };
  return (
    <div className={styles.wrap}>
      <video
        key={`${chapterId}-${orientation}`}
        ref={ref}
        className={styles.video}
        src={clip.src}
        poster={clip.poster}
        style={clip.position ? { objectPosition: clip.position } : undefined}
        muted
        playsInline
        autoPlay
        preload="auto"
        aria-label={clip.alt}
        onLoadedMetadata={(e) => { if (startAt) e.currentTarget.currentTime = startAt; }}
        onEnded={restart}
      />
    </div>
  );
}
