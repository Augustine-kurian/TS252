// Captures where a visit came from once per tab session (sessionStorage; no cookies).
const KEY = 'ts252.attr';
function read() {
  try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; }
}
export function getAttribution() {
  let a = read();
  if (!a) {
    const q = new URLSearchParams(location.search);
    a = {
      id: crypto.randomUUID(),
      landing: { path: location.pathname, referrer: document.referrer || '', utm_source: q.get('utm_source') || '', utm_medium: q.get('utm_medium') || '', utm_campaign: q.get('utm_campaign') || '', qr: q.get('qr') || '' },
    };
    try { sessionStorage.setItem(KEY, JSON.stringify(a)); } catch { /* private mode */ }
  }
  return a;
}
export const sessionId = () => getAttribution().id;
