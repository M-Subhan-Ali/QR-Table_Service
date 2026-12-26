// Run nightly on the server. Put BACKUP_DIR on another disk or machine.
//   npm run backup
import { backup } from '../src/backup.js';

const folder = await backup({
  databasePath: process.env.DATABASE_PATH ?? 'data/tableside.db',
  backupDir: process.env.BACKUP_DIR || 'data/backups',
});
console.log(`Backup written to ${folder}`);
