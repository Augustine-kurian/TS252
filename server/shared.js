// Small helpers shared by the portal, service and business modules.
import { uuid, nowIso } from './security.js';
import { ConflictError } from './core.js';

export const notify = (db, recipient, title, body = '') => recipient && db.prepare('INSERT INTO inbox VALUES (?,?,?,?,?,NULL)').run(uuid(), recipient, title, body, nowIso());
export const staffNote = (db, kind, title, body) => db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?,NULL)').run(uuid(), kind, title, body, nowIso());
// Never in production, whatever else is set.
export const isDemo = () => process.env.TS252_DEMO === '1' && process.env.NODE_ENV !== 'production';
export const sum = (db, sql, ...a) => db.prepare(sql).get(...a).n || 0;
export const list = (db, sql, ...a) => db.prepare(sql).all(...a);
export const one = (db, sql, ...a) => db.prepare(sql).get(...a);
export const monthStart = () => new Date().toISOString().slice(0, 7);
export const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The only place coin balances change. Caller must hold a write transaction.
export function applyLedger(db, coin, userId, kind, amount, { reservationId, key, note } = {}) {
  const after = coin.balance_cents + amount;
  if (after < 0) throw new ConflictError('Insufficient coin balance.', { balance: coin.balance_cents });
  db.prepare('UPDATE coins SET balance_cents=?, updated_at=? WHERE id=?').run(after, nowIso(), coin.id);
  db.prepare('INSERT INTO coin_transactions VALUES (?,?,?,?,?,?,?,?,?,?)').run(uuid(), coin.id, nowIso(), kind, amount, after, reservationId ?? null, userId ?? null, key ?? null, note ?? null);
  return after;
}
export const coinEvent = (db, coinId, userId, kind, note) => db.prepare('INSERT INTO coin_events VALUES (?,?,?,?,?,?)').run(uuid(), coinId, nowIso(), kind, userId ?? null, note ?? null);
export const nextNo = (db, table, column, prefix, width = 4) => {
  for (let i = db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n + 1; ; i++) {
    const code = `${prefix}${String(i).padStart(width, '0')}`;
    if (!db.prepare(`SELECT 1 FROM ${table} WHERE ${column}=?`).get(code)) return code;
  }
};
