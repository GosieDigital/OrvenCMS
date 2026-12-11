import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/db/client.server';
import type { ServiceContext } from '../server/context.server';
import { createSqliteCmsRepository } from '../server/repositories/sqlite-cms-repository.server';
import { seedDatabase } from '../server/seed/seed.server';
import { createLocalDiskStorage } from '../server/storage/storage.server';

/** A fixed "now" so seeded relative dates and scheduling checks are stable. */
export const TEST_NOW = new Date('2026-06-01T12:00:00Z');

/**
 * A seeded, in-memory database and a service context for one workspace. The same adapters the
 * app uses: only the database file (`:memory:`) and the storage folder (a temp dir) differ.
 */
export function createTestServices(journalEntries = 120) {
  const storageRoot = mkdtempSync(join(tmpdir(), 'orven-test-'));
  const { db, sqlite } = openDatabase({ filename: ':memory:' });
  seedDatabase(db, { storageRoot, journalEntries, seed: 7, now: TEST_NOW });
  const repo = createSqliteCmsRepository(db);
  const storage = createLocalDiskStorage(storageRoot);
  const user = repo.users.get('usr_local');
  if (!user) throw new Error('Seed is missing the local user.');

  const contextFor = (workspaceId: string): ServiceContext => {
    const workspace = repo.workspaces.list().find((w) => w.id === workspaceId);
    if (!workspace) throw new Error(`No workspace ${workspaceId}`);
    return { repo, storage, workspace, user, now: () => TEST_NOW };
  };

  return {
    db,
    repo,
    journal: contextFor('ws_journal'),
    docs: contextFor('ws_docs'),
    cleanup: () => {
      sqlite.close();
      rmSync(storageRoot, { recursive: true, force: true });
    },
  };
}
