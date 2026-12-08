/**
 * Database migration CLI.
 *   pnpm db:migrate            apply pending migrations
 *   pnpm db:migrate down       revert the latest migration
 *   pnpm db:migrate status     list migrations and when they ran
 */
import { createDatabase, migrateDown, migrateToLatest, migrationStatus } from '@orven/database';
import { createLogger } from '@orven/logger';
import { z } from 'zod';

const logger = createLogger({ bindings: { service: 'orvencms-migrate' } });
const command = z.enum(['up', 'down', 'status']).parse(process.argv[2] ?? 'up');
const url = z.string().min(1, 'DATABASE_URL is required').parse(process.env.DATABASE_URL);
const database = createDatabase({ connectionString: url, poolMax: 1 });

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
