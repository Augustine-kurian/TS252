// Anonymous, cookieless analytics → /api/public/events. No names, emails or IPs are sent or stored:
// only a random per-tab session id, landing path, referrer host, UTM/QR params and event names.
// (Legal sign-off on this approach is still pending — see README "Open decisions".)
import { getAttribution, sessionId } from './attribution.js';

let queue = [];
let timer = null;
let consent = true;
export const setAnalyticsConsent = (v) => { consent = Boolean(v); };

async function flush() {
  timer = null;
  if (!queue.length) return;
  const events = queue.splice(0, 20);
  const a = getAttribution();
  try {
    await fetch('/api/public/events', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ sessionId: sessionId(), landing: a.landing, events }),
    });
  } catch { /* analytics must never break the site */ }
}

export function track(event, props = {}) {
  if (!consent) return;
  if (import.meta.env?.DEV) console.debug('[track]', event, props);
  queue.push({ name: event, path: location.pathname, props });
  if (!timer) timer = setTimeout(flush, 800);
}
if (typeof addEventListener === 'function') addEventListener('pagehide', () => { if (queue.length) flush(); });
