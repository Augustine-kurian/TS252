import { useEffect, useState } from 'react';

// 0–1 progress through a tall wrapper: one passive scroll listener + rAF.
export function progressFor(rect, viewportHeight) {
  const scrollable = rect.height - viewportHeight;
  if (scrollable <= 0) return 0;
  return Math.min(Math.max(-rect.top / scrollable, 0), 1);
}

export function useScrollProgress(ref, enabled = true) {
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      setProgress(progressFor(el.getBoundingClientRect(), window.innerHeight));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref, enabled]);
  return progress;
}
