import styles from './Journey.module.css';

// One chapter's words, safe zone + scrim, and its sense label.
// Always in the DOM (headings read in order); visibility is opacity only.
export default function JourneyChapter({ chapter, opacity, shift }) {
  return (
    <div className={styles.chapter} data-zone={chapter.safeZone} style={{ opacity }}>
      <div className={styles.scrim} />
      <div className={styles.words} style={{ transform: `translateY(${shift}px)` }}>
        <span className={styles.kicker}>{String(chapter.n).padStart(2, '0')} / 06 · {chapter.name}</span>
        <h2 className={styles.line}>{chapter.copy}</h2>
      </div>
    </div>
  );
}
