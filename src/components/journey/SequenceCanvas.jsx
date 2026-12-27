import { useEffect, useRef } from 'react';
import styles from './Journey.module.css';

const SERIF = "'Bodoni 72', Didot, 'Bodoni MT', 'Playfair Display', serif";
const SANS = "'Helvetica Neue', Inter, system-ui, sans-serif";

export const frameIndex = (progress, frameCount) =>
  Math.min(frameCount - 1, Math.max(0, Math.floor(progress * frameCount)));

const frameUrl = (pattern, i) => pattern.replace('{n}', String(i + 1).padStart(4, '0'));

const portraitLike = (w, h) => h > w;

// Black slate that moves with the chapter's motion so scrubbing can be judged
// before any real footage exists. Not footage; labelled as pending.
function drawSlate(ctx, w, h, chapter, seq, p, frame) {
  ctx.fillStyle = '#080808';
  ctx.fillRect(0, 0, w, h);
  const m = chapter.motion;
  ctx.save();
  if (m === 'push-in') { const s = 1 + 0.12 * p; ctx.translate(w / 2, h / 2); ctx.scale(s, s); ctx.translate(-w / 2, -h / 2); }
  if (m === 'rise') ctx.translate(0, h * 0.18 * (1 - p) - h * 0.09);
  if (m === 'pan') ctx.translate(-(w * 0.3) * p + w * 0.15, 0);

  // faint frame grid
  ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1;
  const step = Math.max(48, Math.round(Math.min(w, h) / 8));
  for (let x = -w; x < w * 2; x += step) { ctx.beginPath(); ctx.moveTo(x, -h); ctx.lineTo(x, h * 2); ctx.stroke(); }
  for (let y = -h; y < h * 2; y += step) { ctx.beginPath(); ctx.moveTo(-w, y); ctx.lineTo(w * 2, y); ctx.stroke(); }

  // motion cue per chapter
  ctx.fillStyle = '#c91d27'; ctx.strokeStyle = '#c91d27';
  if (m === 'drip') { ctx.fillRect(w / 2 - 1.5, h * 0.2, 3, h * 0.5 * p); ctx.beginPath(); ctx.arc(w / 2, h * 0.2 + h * 0.5 * p, 7, 0, Math.PI * 2); ctx.fill(); }
  if (m === 'pour') { const gx = w * (portraitLike(w, h) ? 0.82 : 0.12); ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(gx - 2, h * 0.1, 4, h * 0.45 * Math.min(p * 1.6, 1)); ctx.strokeStyle = '#fff'; ctx.strokeRect(gx - 34, h * 0.55, 68, h * 0.3); ctx.fillRect(gx - 32, h * 0.85 - h * 0.3 * p, 64, h * 0.3 * p); }
  if (m === 'door') { const dw = w * 0.22 * (0.3 + 0.7 * p); ctx.fillStyle = `rgba(255,255,255,${0.15 + 0.7 * p})`; ctx.fillRect(w / 2 - dw / 2, h * 0.28, dw, h * 0.5); }
  ctx.restore();

  // label block: sits on the side opposite the chapter's text safe zone
  const base = Math.min(w, h);
  const z = h > w ? ({ left: 'bottom', right: 'top' }[chapter.safeZone] ?? chapter.safeZone) : chapter.safeZone;
  // portrait pour: the glass drawing sits at the right edge, so shift the label left of it
  const cx = chapter.motion === 'pour' && h > w ? w * 0.4 : z === 'left' ? w * 0.68 : z === 'right' ? w * 0.32 : w / 2;
  const cy = z === 'bottom' ? h * 0.36 : z === 'top' ? h * 0.62 : h * 0.46;
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
  ctx.font = `${Math.round(base * 0.07)}px ${SERIF}`;
  ctx.fillText(`${chapter.n} · ${chapter.name}`, cx, cy);
  ctx.font = `600 ${Math.round(base * 0.026)}px ${SANS}`;
  ctx.fillStyle = '#c91d27';
  ctx.fillText(`SHOT ${seq.shot} · ${seq.orientation === 'portrait' ? '9:16' : '16:9'}`, cx, cy + base * 0.07);
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText('ORIGINAL FOOTAGE PENDING', cx, cy + base * 0.115);
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillText(`FRAME ${frame + 1} / ${seq.frameCount}`, cx, cy + base * 0.16);
}

const cache = new Map();
function getImage(url) {
  let entry = cache.get(url);
  if (!entry) {
    const img = new Image(); img.decoding = 'async'; img.src = url;
    entry = { img, ok: false }; img.onload = () => { entry.ok = true; };
    cache.set(url, entry);
  }
  return entry;
}

export default function SequenceCanvas({ chapter, progress, orientation, treatment = 'mono' }) {
  const ref = useRef(null);
  const seq = chapter.sequences[orientation];
  const frame = frameIndex(progress, seq.frameCount);

  useEffect(() => {
    const canvas = ref.current; if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { clientWidth: cw, clientHeight: ch } = canvas;
    if (canvas.width !== Math.round(cw * dpr)) { canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (seq.status === 'placeholder') { drawSlate(ctx, cw, ch, chapter, seq, progress, frame); return; }
    // real / reference frames: draw the nearest loaded frame; preload neighbours
    const url = frameUrl(seq.pathPattern, frame);
    getImage(frameUrl(seq.pathPattern, Math.min(frame + 1, seq.frameCount - 1)));
    const { img, ok } = getImage(url);
    if (ok) {
      const s = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
      ctx.drawImage(img, (cw - img.naturalWidth * s) / 2, (ch - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    }
  }, [chapter, seq, progress, frame]);

  const grade = treatment === 'mono' ? styles.mono : '';
  return (
    <>
      <canvas ref={ref} className={`${styles.canvas} ${grade}`} role="img" aria-label={seq.alt} />
      {seq.status === 'reference' && <p className={styles.tag}>Reference only — not TS252 footage</p>}
    </>
  );
}
