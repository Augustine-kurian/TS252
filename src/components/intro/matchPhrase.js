// Speech engines spell Malayalam and Latin transliterations many ways, so matching is deliberately forgiving.
const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z\u0d00-\u0d7f]/g, '');
export function similarity(a, b) {
  if (!a || !b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) { const tmp = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = tmp; }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
}
export const matchPhrase = (heard, targets) => heard.some((h) => targets.some((t) => clean(t) && similarity(clean(h), clean(t)) >= 0.6));
