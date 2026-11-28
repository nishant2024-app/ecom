import { createInterface } from 'node:readline/promises';
import { createDb } from '@dairy/db';
import { loadConfig } from '../config';
import { restoreBackup, RestoreError } from '../services/restore';
import { createStorage } from '../services/storage';

// pnpm --filter @dairy/api restore-backup <backup.zip> [--replace] [--yes]
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const replace = args.includes('--replace');
if (!file) {
  console.error('Usage: restore-backup <backup.zip> [--replace] [--yes]\n  --replace  erase the current data first (asks you to type YES)\n  --yes      do not ask');
  process.exit(2);
}

const url = process.env.DATABASE_MIGRATOR_URL;
if (!url) {
  console.error('DATABASE_MIGRATOR_URL is not set. Restoring needs the owner (migrator) database login, not the app login.');
  process.exit(2);
}
const config = loadConfig(process.env);
const handle = createDb(url, { max: 2, appName: 'restore' });
try {
  if (replace && !args.includes('--yes')) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question('This ERASES all current shop data and replaces it with the backup. Type YES to continue: ');
    rl.close();
    if (answer.trim() !== 'YES') {
      console.log('Cancelled. Nothing was changed.');
      process.exit(1);
    }
  }
  await restoreBackup({ file, sql: handle.sql, storage: createStorage(config), replace, log: (l) => console.log(l) });
  console.log('Done. Restart the API and worker, and ask everyone to sign in again.');
} catch (e) {
  console.error(e instanceof RestoreError ? `\n${e.message}` : e);
  process.exitCode = 1;
} finally {
  await handle.close();
}
