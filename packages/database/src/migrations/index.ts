import type { Kysely } from 'kysely';
import {
  Migrator,
  type Migration,
  type MigrationProvider,
  type MigrationResultSet,
} from 'kysely/migration';
import * as m0001 from './0001_initial.js';

/**
 * Static migration registry. Migrations are imported explicitly (instead of
 * read from disk) so they work identically from sources, builds and bundles.
 * Names must sort in execution order and must never be renamed once released.
 */
export const migrations: Record<string, Migration> = {
  '0001_initial': m0001,
};

const provider: MigrationProvider = {
  getMigrations: () => Promise.resolve(migrations),
};

/** Migrations operate on raw SQL and are independent of the typed schema. */
type AnyKysely = Pick<Kysely<unknown>, 'schema'>;

export function createMigrator(db: AnyKysely): Migrator {
  return new Migrator({
    db: db as Kysely<unknown>,
    provider,
    migrationTableName: 'orven_migrations',
    migrationLockTableName: 'orven_migrations_lock',
  });
}

export class MigrationFailedError extends Error {
  readonly results: MigrationResultSet['results'];

  constructor(message: string, results: MigrationResultSet['results'], cause: unknown) {
    super(message, { cause });
    this.name = 'MigrationFailedError';
    this.results = results;
  }
}

function unwrap(resultSet: MigrationResultSet): string[] {
  const { error, results = [] } = resultSet;
  if (error !== undefined) {
    const failed = results.find((result) => result.status === 'Error');
    throw new MigrationFailedError(
      `Migration ${failed?.migrationName ?? '(unknown)'} failed`,
      results,
      error,
    );
  }
  return results.map((result) => `${result.direction} ${result.migrationName}`);
}

/** Applies all pending migrations. Returns a description of executed steps. */
export async function migrateToLatest(db: AnyKysely): Promise<string[]> {
  return unwrap(await createMigrator(db).migrateToLatest());
}

/** Reverts the most recent migration. */
export async function migrateDown(db: AnyKysely): Promise<string[]> {
  return unwrap(await createMigrator(db).migrateDown());
}

export async function migrationStatus(
  db: AnyKysely,
): Promise<{ name: string; executedAt: Date | undefined }[]> {
  const infos = await createMigrator(db).getMigrations();
  return infos.map((info) => ({ name: info.name, executedAt: info.executedAt }));
}
