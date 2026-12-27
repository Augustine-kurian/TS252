import { clipFor } from '../../config/referenceClips.js';
import styles from './Journey.module.css';

// DEV PREVIEW ONLY. Reduced-motion still (poster frame) of a chapter's reference clip.
// Chapters without a clip, or without a poster, render `fallback` (the labelled placeholder).
export default function ChapterStill({ chapterId, fallback }) {
  const clip = clipFor(chapterId, 'landscape');
  if (!clip?.poster) return fallback;
  return (
    <figure className={styles.staticStill}>
      <img src={clip.poster} alt={clip.alt} />
    </figure>
  );
}
