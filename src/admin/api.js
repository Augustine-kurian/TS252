export async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  let j = {};
  try { j = await r.json(); } catch { /* none */ }
  if (!r.ok) { const e = new Error(j.error || `Request failed (${r.status})`); e.status = r.status; throw e; }
  return j;
}
export const nyTime = (d = new Date()) => d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
export const nyHour = () => Number(new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false })) % 24;
export const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
export const fmtDate = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const minLabel = (m) => { const h = Math.floor(m / 60) % 24, mm = String(m % 60).padStart(2, '0'); return `${((h + 11) % 12) + 1}:${mm} ${h < 12 ? 'AM' : 'PM'}`; };
export const minToInput = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const inputToMin = (v) => { const [h, m] = String(v).split(':').map(Number); return h * 60 + m; };
export const label = (s) => String(s).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const poolLabel = (p) => (p === 'public' ? 'Public' : 'VIP / Corporate');
export const todayNY = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
export const can = (user, p) => user.permissions.includes('*') || user.permissions.includes(p);
export const usd = (c) => (c == null ? '—' : (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
export const toCents = (v) => { const n = Math.round(Number(String(v).replace(/[$,\s]/g, '')) * 100); return Number.isFinite(n) ? n : NaN; };
