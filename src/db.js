import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const IGNORED = 'state.db*\nlogs/\nworktrees/\ntmp/\n';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS requirements(id TEXT PRIMARY KEY, doc TEXT, title TEXT NOT NULL,
  waived_reason TEXT, stale INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
  acceptance TEXT NOT NULL, paths TEXT NOT NULL, acceptance_tests INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, note TEXT,
  needs_you TEXT, risk_approved INTEGER NOT NULL DEFAULT 0, triage INTEGER NOT NULL DEFAULT 0,
  pid INTEGER, protected_files TEXT, reason TEXT, key TEXT, doc TEXT, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS task_requirements(task_id TEXT, requirement_id TEXT, PRIMARY KEY(task_id, requirement_id));
CREATE TABLE IF NOT EXISTS task_deps(task_id TEXT, depends_on TEXT, PRIMARY KEY(task_id, depends_on));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, task_id TEXT, at TEXT NOT NULL,
  kind TEXT NOT NULL, detail TEXT, log_path TEXT);
CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, role TEXT NOT NULL, model TEXT,
  started_at TEXT NOT NULL, ended_at TEXT, outcome TEXT, activity TEXT, tools TEXT NOT NULL DEFAULT '{}',
  skills TEXT NOT NULL DEFAULT '{}', mcp TEXT NOT NULL DEFAULT '{}', input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL, turns INTEGER);
CREATE TABLE IF NOT EXISTS actions(id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL, at TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS docs(path TEXT PRIMARY KEY, approved_at TEXT);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
`;

export function openDb(projectDir) {
  const stateDir = join(projectDir, '.ggwp');
  mkdirSync(stateDir, { recursive: true });
  const ignore = join(stateDir, '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, IGNORED);
  const db = new DatabaseSync(join(stateDir, 'state.db'));
  // busy_timeout first, so switching to WAL also waits for other processes.
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
  db.exec(SCHEMA);
  return db;
}

/** Runs a synchronous fn inside a write transaction. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    // SQLite may already have rolled back by itself (disk full, I/O error).
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}
