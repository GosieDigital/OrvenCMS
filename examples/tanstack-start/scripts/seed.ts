import { rmSync } from 'node:fs';
import {
  openDatabase,
  resolveDatabasePath,
  resolveStorageRoot,
} from '../src/server/db/client.server';
import { seedDatabase } from '../src/server/seed/seed.server';

const reset = process.argv.includes('--reset');
const path = resolveDatabasePath();
const storageRoot = resolveStorageRoot();

if (reset) {
  for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
  rmSync(storageRoot, { recursive: true, force: true });
}

const started = performance.now();
const { db, sqlite } = openDatabase({ filename: path });
const summary = seedDatabase(db, { storageRoot });
sqlite.close();

console.info(
  `Seeded ${path} in ${Math.round(performance.now() - started)} ms: ` +
    `${summary.workspaces} workspaces, ${summary.entries} entries, ${summary.media} media files, ` +
    `${summary.activity} activity records.`,
);
