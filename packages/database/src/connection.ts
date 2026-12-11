import type { OrvenModule } from '@orven/core';
import { CamelCasePlugin, Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { OrvenDatabase } from './schema.js';

export type OrvenKysely = Kysely<OrvenDatabase>;

export interface DatabaseOptions {
  /** PostgreSQL connection string, e.g. postgres://user:pass@host:5432/db */
  connectionString: string;
  /** Maximum number of pooled connections. */
  poolMax?: number;
  /** Abort statements running longer than this (milliseconds). */
  statementTimeoutMs?: number;
  applicationName?: string;
}

export interface DatabaseHandle {
  db: OrvenKysely;
  /** Verifies connectivity; throws if the database is unreachable. */
  ping(): Promise<void>;
  destroy(): Promise<void>;
}

export function createDatabase(options: DatabaseOptions): DatabaseHandle {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.poolMax ?? 10,
    application_name: options.applicationName ?? 'orvencms',
    statement_timeout: options.statementTimeoutMs ?? 30_000,
  });
  const db = new Kysely<OrvenDatabase>({
    dialect: new PostgresDialect({ pool }),
    // Column names are mapped, but keys inside JSONB values are user data and
    // must be returned exactly as stored (e.g. `{ "image_url": … }`).
    plugins: [new CamelCasePlugin({ maintainNestedObjectKeys: true })],
  });
  let destroyed = false;
  return {
    db,
    async ping() {
      await sql`select 1`.execute(db);
    },
    async destroy() {
      if (destroyed) return;
      destroyed = true;
      await db.destroy();
    },
  };
}

/** Runtime module that verifies the connection on start and closes the pool on stop. */
export function createDatabaseModule(handle: DatabaseHandle): OrvenModule {
  return {
    name: 'database',
    async start(context) {
      await handle.ping();
      context.logger.info('Database connection established');
    },
    async stop() {
      await handle.destroy();
    },
  };
}
