import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';
import { seedDatabase } from '../seed/seed.server';
import { assertDemoMode } from '../config.server';

export type Db = BetterSQLite3Database<typeof schema>;

export interface OpenDatabaseOptions {
  /** File path, or ':memory:' for tests. */
  filename: string;
  migrationsFolder?: string;
}

export function resolveDatabasePath(): string {
  return resolve(process.env.ORVEN_SHOWCASE_DB ?? resolve(process.cwd(), 'data', 'orven.db'));
}

export function resolveMigrationsFolder(): string {
  return resolve(process.cwd(), 'drizzle');
}

/** Opens a connection and applies pending migrations. */
export function openDatabase({ filename, migrationsFolder }: OpenDatabaseOptions): {
  db: Db;
  sqlite: Database.Database;
} {
  if (filename !== ':memory:') {
    mkdirSync(dirname(filename), { recursive: true });
  }
  const sqlite = new Database(filename);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: migrationsFolder ?? resolveMigrationsFolder() });
  return { db, sqlite };
}

interface DatabaseHandle {
  db: Db;
  sqlite: Database.Database;
  path: string;
}

const globalForDb = globalThis as typeof globalThis & { __orvenDb?: DatabaseHandle };

/**
 * The process-wide connection. Kept on globalThis so Vite's server HMR does not open a new
 * connection on every edit. A fresh database is seeded on first use, so `pnpm dev` works from a
 * clean checkout; `pnpm db:seed --reset` rebuilds it on demand.
 */
export function getDatabase(): DatabaseHandle {
  // Connected mode never opens (or seeds) the local SQLite file.
  assertDemoMode();
  if (!globalForDb.__orvenDb) {
    const path = resolveDatabasePath();
    const isNew = !existsSync(path);
    const { db, sqlite } = openDatabase({ filename: path });
    globalForDb.__orvenDb = { db, sqlite, path };
    if (isNew) {
      console.info(`[orven] New database at ${path}; seeding demo data.`);
      seedDatabase(db, { storageRoot: resolveStorageRoot() });
    }
  }
  return globalForDb.__orvenDb;
}

export function resolveStorageRoot(): string {
  return resolve(process.env.ORVEN_SHOWCASE_STORAGE ?? resolve(process.cwd(), 'data', 'uploads'));
}
