-- Staff password flags, launch planner and seating tables.
ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0;
CREATE TABLE launch_tasks (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, owner TEXT, due_date TEXT, status TEXT NOT NULL DEFAULT 'todo',
  notes TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, done_at TEXT);
CREATE TABLE seating_tables (
  id TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE, seats INTEGER NOT NULL CHECK (seats BETWEEN 1 AND 50),
  zone TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
