// One video element for the whole entry journey: plays the loading clip, then keeps looping behind
// the voice and sign-in screens without being remounted or reloaded.
import { useEffect, useRef, useState } from 'react';
import styles from './Intro.module.css';

export default function BackdropVideo({ settings, step, onIntroEnd }) {
  const video = useRef(null), still = useRef(null);
  const intro = step === 'video';
  const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [paused, setPaused] = useState(reduced);
  const [muted, setMuted] = useState(true);
  const [ended, setEnded] = useState(false);
  const [src] = useState(() => (window.matchMedia('(max-width: 800px)').matches ? settings.mobile : settings.desktop));
  const [load, setLoad] = useState(() => !reduced && (intro || settings.background));   // otherwise the poster is enough
  const wanted = !paused && (intro || settings.background) && !ended;

  useEffect(() => { if (intro) setLoad((l) => l || !reduced); else setMuted(true); }, [intro, reduced]);

  useEffect(() => {
    const v = video.current;
    const sync = () => {
      if (wanted && !document.hidden) v.play().catch((e) => {
        if (e.name === 'AbortError') return;
        setPaused(true);                                   // autoplay refused: poster stays, Play is offered
        if (intro) setTimeout(onIntroEnd, 2500);
      });
      else v.pause();
    };
    v.muted = muted;
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [wanted, muted, load]); // eslint-disable-line react-hooks/exhaustive-deps

  // A slow or broken network must never trap the visitor on the intro.
  useEffect(() => {
    if (!intro) return;
    let last = Date.now();
    const v = video.current, tick = () => { last = Date.now(); };
    v.addEventListener('timeupdate', tick);
    const watchdog = setInterval(() => { if (!document.hidden && Date.now() - last > 8000) onIntroEnd(); }, 1000);
    return () => { clearInterval(watchdog); v.removeEventListener('timeupdate', tick); };
  }, [intro]); // eslint-disable-line react-hooks/exhaustive-deps

  // Loop with a short dissolve from the last frame, so the restart is not a hard cut.
  function handleEnded() {
    if (intro) onIntroEnd();
    if (!settings.background || !settings.loop) { setEnded(true); return; }
    const v = video.current, c = still.current;
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    c.style.transition = 'none'; c.style.opacity = '1';
    v.addEventListener('playing', () => requestAnimationFrame(() => { c.style.transition = 'opacity 900ms ease'; c.style.opacity = '0'; }), { once: true });
    v.currentTime = 0;
    v.play().catch(() => setPaused(true));
  }
  const toggle = () => {
    if (ended) { setEnded(false); video.current.currentTime = 0; setPaused(false); return; }
    setLoad(true); setPaused(!paused);
  };
  const stopped = paused || ended;

  return (
    <div className={styles.backdrop}>
      <video ref={video} className={styles.media} src={load ? src : undefined} poster={settings.poster} muted playsInline autoPlay={load && !reduced} preload={load ? 'auto' : 'none'} disablePictureInPicture onEnded={handleEnded} onError={() => { if (intro) onIntroEnd(); }} aria-label="Toddy being poured into a glass" />
      <canvas ref={still} className={`${styles.media} ${styles.still}`} aria-hidden="true" />
      <div className={`${styles.shade} ${intro ? '' : step === 'voice' ? styles.shadeVoice : styles.shadeChoices}`} style={{ transitionDuration: `${settings.transition_ms}ms` }} />
      <div className={styles.controls}>
        {intro && settings.sound && <button type="button" onClick={() => setMuted(!muted)} aria-pressed={!muted}>{muted ? 'Sound on' : 'Sound off'}</button>}
        {intro && settings.skip && <button type="button" onClick={onIntroEnd}>Skip intro</button>}
        {(intro || settings.background) && <button type="button" className={styles.playPause} onClick={toggle} aria-label={stopped ? 'Play background video' : 'Pause background video'}>{stopped ? '▶' : '❚❚'}</button>}
      </div>
    </div>
  );
}
