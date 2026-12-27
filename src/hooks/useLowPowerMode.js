import { useEffect, useState } from 'react';

// Returns null (animated journey) or a reason string for the static version.
export function detectStaticReason(env = {}) {
  const { reducedMotion, saveData, deviceMemory, forced } = env;
  if (forced) return 'forced';
  if (reducedMotion) return 'reduced_motion';
  if (saveData) return 'save_data';
  if (typeof deviceMemory === 'number' && deviceMemory < 4) return 'low_memory';
  return null;
}

export function useLowPowerMode() {
  const read = () => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    return detectStaticReason({
      forced: new URLSearchParams(window.location.search).get('static') === '1',
      reducedMotion: mq.matches,
      saveData: navigator.connection?.saveData === true,
      deviceMemory: navigator.deviceMemory,
    });
  };
  const [reason, setReason] = useState(read);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReason(read());
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reason;
}
