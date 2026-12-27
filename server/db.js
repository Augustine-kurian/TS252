import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROLES, ALL_PERMS, nowIso } from './security.js';

const MIG_DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'migrations');

export function openDb(file = process.env.TS252_DB || 'data/ts252.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  migrate(db);
  seedRoles(db);
  return db;
}

// Versioned migrations: server/migrations/NNN_name.sql, applied once, in order.
export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  for (const f of fs.readdirSync(MIG_DIR).filter((n) => n.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    db.exec('BEGIN');
    try {
      db.exec(fs.readFileSync(path.join(MIG_DIR, f), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(f, nowIso());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
}

function seedRoles(db) {
  for (const [id, r] of Object.entries(ROLES)) db.prepare('INSERT OR REPLACE INTO roles VALUES (?,?)').run(id, r.label);
  for (const p of ALL_PERMS) db.prepare('INSERT OR IGNORE INTO permissions VALUES (?)').run(p);
  db.prepare('DELETE FROM role_permissions').run();
  for (const [id, r] of Object.entries(ROLES)) {
    const perms = r.perms.includes('*') ? ALL_PERMS : r.perms;
    for (const p of perms) db.prepare('INSERT OR IGNORE INTO role_permissions VALUES (?,?)').run(id, p);
  }
}

export const tx = (db, fn) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
