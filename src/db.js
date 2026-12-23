import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';

const migrationsDir = join(import.meta.dirname, '..', 'migrations');

export function openDb(path = process.env.DATABASE_PATH ?? 'data/tableside.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

// Runs each numbered SQL file once. PRAGMA user_version records how far we got.
function migrate(db) {
  const applied = db.pragma('user_version', { simple: true });
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    const version = Number.parseInt(file, 10);
    if (version <= applied) continue;
    db.transaction(() => {
      db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
      db.pragma(`user_version = ${version}`);
    })();
  }
}
