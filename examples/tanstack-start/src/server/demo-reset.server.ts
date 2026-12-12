import { rm } from 'node:fs/promises';
import { assertDemoMode } from './config.server';
import { getDatabase, resolveStorageRoot } from './db/client.server';
import { seedDatabase } from './seed/seed.server';

/**
 * Rebuilds the demo workspace: deletes the uploaded files, then reseeds the database.
 *
 * The mode check comes first, before anything touches the disk. Connected mode has no local
 * data, and a request there must not delete `ORVEN_SHOWCASE_STORAGE` (the CSRF check only proves
 * the request is same-origin, not that anyone signed in).
 */
export async function resetDemoData(): Promise<ReturnType<typeof seedDatabase>> {
  assertDemoMode();
  const storageRoot = resolveStorageRoot();
  // Remove uploaded files too, so the library and the database agree after the reset.
  await rm(storageRoot, { recursive: true, force: true });
  return seedDatabase(getDatabase().db, { storageRoot });
}
