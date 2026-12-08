/**
 * Test infrastructure for code that needs a real PostgreSQL database.
 *
 * `createTestDatabase()` creates a uniquely named, freshly migrated database
 * on the server given by ORVEN_TEST_DATABASE_URL and drops it on dispose, so
 * test files never share state and can run against any PostgreSQL 15+ server.
 */
import { randomBytes } from 'node:crypto';
import { ConfigurationError } from '@orven/core';
import pg from 'pg';
import { createDatabase, type DatabaseHandle } from '../connection.js';
import { migrateToLatest } from '../migrations/index.js';

export const TEST_DATABASE_URL_ENV = 'ORVEN_TEST_DATABASE_URL';

export interface TestDatabase extends DatabaseHandle {
  /** Connection string of the isolated test database. */
  connectionString: string;
  /** Closes connections and drops the database. */
  dispose(): Promise<void>;
}

export function getTestDatabaseUrl(): string {
  const url = process.env[TEST_DATABASE_URL_ENV];
  if (url === undefined || url === '') {
    throw new ConfigurationError(
      `${TEST_DATABASE_URL_ENV} is not set. Start PostgreSQL (pnpm infra:up) and export ` +
        `${TEST_DATABASE_URL_ENV}=postgres://orven:orven@localhost:5432/orven`,
    );
  }
  return url;
}

async function withAdminClient<T>(
  adminUrl: string,
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export async function createTestDatabase(
  options: { adminUrl?: string; migrate?: boolean } = {},
): Promise<TestDatabase> {
  const adminUrl = options.adminUrl ?? getTestDatabaseUrl();
  const name = `orven_test_${randomBytes(6).toString('hex')}`;
  await withAdminClient(adminUrl, (client) => client.query(`CREATE DATABASE "${name}"`));

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const connectionString = url.toString();
  const handle = createDatabase({ connectionString, poolMax: 5, applicationName: 'orven-tests' });

  const dispose = async (): Promise<void> => {
    await handle.destroy();
    await withAdminClient(adminUrl, (client) =>
      client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
    );
  };

  try {
    if (options.migrate !== false) await migrateToLatest(handle.db);
  } catch (error) {
    await dispose();
    throw error;
  }
  return { ...handle, connectionString, dispose };
}
