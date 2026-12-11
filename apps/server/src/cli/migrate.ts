/**
 * Database migration CLI.
 *   pnpm db:migrate            apply pending migrations
 *   pnpm db:migrate down       revert the latest migration
 *   pnpm db:migrate status     list migrations and when they ran
 *
 * Migrations use the same lock and statement timeouts as the server (10 s and
 * 30 s by default). A migration that has to wait for locks on a busy table, or
 * runs longer, fails instead of blocking; raise the limits for that run with
 * ORVEN_DATABASE_LOCK_TIMEOUT_MS / ORVEN_DATABASE_STATEMENT_TIMEOUT_MS.
 */
import { createDatabase, migrateDown, migrateToLatest, migrationStatus } from '@orven/database';
import { createLogger } from '@orven/logger';
import { z } from 'zod';

const logger = createLogger({ bindings: { service: 'orvencms-migrate' } });
const command = z.enum(['up', 'down', 'status']).parse(process.argv[2] ?? 'up');
const url = z.string().min(1, 'DATABASE_URL is required').parse(process.env.DATABASE_URL);
const timeout = (max: number) => z.coerce.number().int().min(100).max(max).optional();
const timeouts = z
  .object({
    ORVEN_DATABASE_LOCK_TIMEOUT_MS: timeout(3_600_000),
    ORVEN_DATABASE_STATEMENT_TIMEOUT_MS: timeout(86_400_000),
  })
  .parse(process.env);
const database = createDatabase({
  connectionString: url,
  poolMax: 1,
  ...(timeouts.ORVEN_DATABASE_LOCK_TIMEOUT_MS === undefined
    ? {}
    : { lockTimeoutMs: timeouts.ORVEN_DATABASE_LOCK_TIMEOUT_MS }),
  ...(timeouts.ORVEN_DATABASE_STATEMENT_TIMEOUT_MS === undefined
    ? {}
    : { statementTimeoutMs: timeouts.ORVEN_DATABASE_STATEMENT_TIMEOUT_MS }),
});

try {
  if (command === 'status') {
    for (const migration of await migrationStatus(database.db)) {
      logger.info('migration', { name: migration.name, executedAt: migration.executedAt ?? null });
    }
  } else {
    const steps =
      command === 'up' ? await migrateToLatest(database.db) : await migrateDown(database.db);
    logger.info(steps.length === 0 ? 'Database is up to date' : 'Migrations executed', { steps });
  }
} catch (error) {
  logger.fatal('Migration failed', { err: error });
  process.exitCode = 1;
} finally {
  await database.destroy();
}
