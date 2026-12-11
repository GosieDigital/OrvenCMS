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
  /** Abort statements running longer than this (milliseconds). Default 30 s. */
  statementTimeoutMs?: number;
  /** Give up waiting for a lock after this long (milliseconds). Default 10 s. */
  lockTimeoutMs?: number;
  /** End sessions that sit idle inside a transaction this long (milliseconds). Default 60 s. */
  idleInTransactionTimeoutMs?: number;
  /**
   * Fail to obtain a connection (new or from the pool) after this long, instead
   * of waiting forever while the database is unreachable. Default 5 s.
   */
  connectionTimeoutMs?: number;
  /** Close connections that have been idle this long (milliseconds). Default 30 s. */
  idleTimeoutMs?: number;
  /** Replace connections after this many seconds, so stale ones do not live forever. Default 30 min. */
  maxLifetimeSeconds?: number;
  applicationName?: string;
  /**
   * Receives errors of pooled connections that are not tied to a query (the
   * server terminated an idle connection, the network dropped). Such
   * connections are discarded and replaced on demand; without a listener
   * Node.js would treat the error as unhandled and end the process.
   */
  onConnectionError?: (error: Error) => void;
}

export interface DatabasePoolStats {
  total: number;
  idle: number;
  waiting: number;
  /** Background connection errors since start (terminated or broken connections). */
  connectionErrors: number;
}

export interface DatabaseHandle {
  db: OrvenKysely;
  /** Verifies connectivity; throws if the database is unreachable. */
  ping(): Promise<void>;
  stats(): DatabasePoolStats;
  destroy(): Promise<void>;
}

export const DATABASE_DEFAULTS = {
  poolMax: 10,
  statementTimeoutMs: 30_000,
  lockTimeoutMs: 10_000,
  idleInTransactionTimeoutMs: 60_000,
  connectionTimeoutMs: 5_000,
  idleTimeoutMs: 30_000,
  maxLifetimeSeconds: 30 * 60,
} as const;

export function createDatabase(options: DatabaseOptions): DatabaseHandle {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.poolMax ?? DATABASE_DEFAULTS.poolMax,
    application_name: options.applicationName ?? 'orvencms',
    statement_timeout: options.statementTimeoutMs ?? DATABASE_DEFAULTS.statementTimeoutMs,
    lock_timeout: options.lockTimeoutMs ?? DATABASE_DEFAULTS.lockTimeoutMs,
    idle_in_transaction_session_timeout:
      options.idleInTransactionTimeoutMs ?? DATABASE_DEFAULTS.idleInTransactionTimeoutMs,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? DATABASE_DEFAULTS.connectionTimeoutMs,
    idleTimeoutMillis: options.idleTimeoutMs ?? DATABASE_DEFAULTS.idleTimeoutMs,
    maxLifetimeSeconds: options.maxLifetimeSeconds ?? DATABASE_DEFAULTS.maxLifetimeSeconds,
    // Detect half-open TCP connections (e.g. after a failover) at the OS level.
    keepAlive: true,
  });

  let connectionErrors = 0;
  const report = (error: Error) => {
    connectionErrors += 1;
    options.onConnectionError?.(error);
  };
  // Idle connections: pg-pool removes the broken client and emits 'error' on
  // the pool, which must have a listener.
  pool.on('error', report);
  // Checked-out connections: pg-pool detaches its own listener while a client
  // is in use, so an error between two queries (e.g. inside a transaction)
  // would be unhandled. The client is no longer queryable afterwards and is
  // discarded when released; the pending or next query fails normally.
  pool.on('connect', (client) => {
    client.on('error', (error) => {
      if (client.listenerCount('error') === 1) report(error);
    });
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
    stats() {
      return {
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
        connectionErrors,
      };
    },
    async destroy() {
      if (destroyed) return;
      destroyed = true;
      await db.destroy();
    },
  };
}

const UNAVAILABLE_NODE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/** SQLSTATEs that mean "the database is not available right now". */
const UNAVAILABLE_SQLSTATES = new Set([
  '57P01', // admin_shutdown (terminated by an administrator or a restart)
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (starting up, recovery)
  '53300', // too_many_connections
]);

const UNAVAILABLE_MESSAGES = [
  'Connection terminated',
  'timeout exceeded when trying to connect',
  'Client has encountered a connection error and is not queryable',
  'Connection ended unexpectedly',
];

/**
 * True when `error` (or one of its causes) means the database could not be
 * reached or dropped the connection, as opposed to a failing statement.
 * Used to answer with 503 instead of 500, and by the startup retry.
 */
export function isDatabaseUnavailableError(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 5; depth += 1) {
    if (typeof current !== 'object') return false;
    const { code, message, cause } = current as {
      code?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (typeof code === 'string') {
      if (UNAVAILABLE_NODE_CODES.has(code) || UNAVAILABLE_SQLSTATES.has(code)) return true;
      if (/^08[0-9A-Z]{3}$/.test(code)) return true; // connection_exception class
    }
    if (typeof message === 'string' && UNAVAILABLE_MESSAGES.some((m) => message.includes(m))) {
      return true;
    }
    if (current instanceof AggregateError && current.errors.some(isDatabaseUnavailableError)) {
      return true;
    }
    current = cause;
  }
  return false;
}

export interface StartupRetryOptions {
  /** Total connection attempts before giving up (at least 1). Default 5. */
  attempts?: number;
  /** Delay before the second attempt; doubles each time. Default 500 ms. */
  initialDelayMs?: number;
  /** Upper bound of a single delay. Default 8 s. */
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Pings the database with bounded exponential backoff, for start-up only
 * (e.g. the container starts while PostgreSQL is still booting). Only
 * "unavailable" errors are retried; after the last attempt the error is
 * rethrown, so a database that stays down still fails the start.
 */
export async function pingWithRetry(
  handle: Pick<DatabaseHandle, 'ping'>,
  options: StartupRetryOptions & {
    onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
  } = {},
): Promise<void> {
  const attempts = Math.max(1, options.attempts ?? 5);
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let delay = options.initialDelayMs ?? 500;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await handle.ping();
      return;
    } catch (error) {
      if (attempt >= attempts || !isDatabaseUnavailableError(error)) throw error;
      const wait = Math.min(delay, options.maxDelayMs ?? 8_000);
      options.onRetry?.(error, attempt, wait);
      await sleep(wait);
      delay *= 2;
    }
  }
}

/** Runtime module that verifies the connection on start and closes the pool on stop. */
export function createDatabaseModule(
  handle: DatabaseHandle,
  options: { startupRetry?: StartupRetryOptions } = {},
): OrvenModule {
  return {
    name: 'database',
    async start(context) {
      await pingWithRetry(handle, {
        ...options.startupRetry,
        onRetry: (error, attempt, delayMs) => {
          context.logger.warn('Database not reachable yet, retrying', {
            err: error,
            attempt,
            retryInMs: delayMs,
          });
        },
      });
      context.logger.info('Database connection established');
    },
    async stop() {
      await handle.destroy();
    },
  };
}
