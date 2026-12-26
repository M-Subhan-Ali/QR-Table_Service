// Copies the database and the uploaded menus into a dated folder.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';

const FOLDER = /^\d{4}-\d{2}-\d{2}T\d{6}Z$/;

export async function backup({ databasePath, backupDir, keep = 14, now = new Date() }) {
  if (!existsSync(databasePath)) throw new Error(`No database at ${databasePath}`);
  const folder = join(backupDir, now.toISOString().replace(/\.\d+Z$/, 'Z').replaceAll(':', ''));
  mkdirSync(folder, { recursive: true });
  const copy = join(folder, 'tableside.db');

  // SQLite's online backup is safe while the server is writing.
  const source = new Database(databasePath, { readonly: true });
  try {
    await source.backup(copy);
  } finally {
    source.close();
  }
  check(copy);

  const uploads = join(dirname(databasePath), 'uploads');
  if (existsSync(uploads)) cpSync(uploads, join(folder, 'uploads'), { recursive: true });

  // Only folders this script made are ever deleted.
  const old = readdirSync(backupDir).filter((name) => FOLDER.test(name)).sort().slice(0, -keep);
  for (const name of old) rmSync(join(backupDir, name), { recursive: true, force: true });
  return folder;
}

function check(path) {
  const db = new Database(path);
  try {
    const result = db.pragma('integrity_check', { simple: true });
    if (result !== 'ok') throw new Error(`The backup is damaged: ${result}`);
  } finally {
    db.close();
  }
}
