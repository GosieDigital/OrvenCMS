/**
 * DB-02 regression suite: the server survives database outages and recovers.
 *
 * Before the fix a pooled connection terminated by PostgreSQL (restart,
 * failover, `pg_terminate_backend`) emitted an unhandled 'error' event and
 * ended the process, and requests waited forever for a connection while the
 * database was unreachable.
 *
 * The server talks to PostgreSQL through an in-process TCP proxy so the tests
 * can take the database away (refuse and cut connections) and bring it back
 * on the same address, like a restart, without touching the PostgreSQL
 * service that other suites use.
 */
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@orven/database/testing';
import { createNoopLogger } from '@orven/logger';
import { createOrvenApplication, loadConfig, type OrvenApplication } from '@orven/server';
import { sql } from 'kysely';
import { PREVIEW_SECRET, completeSetup, request, type SetupSession } from './support/server.js';

/** A TCP proxy to PostgreSQL that can be stopped (outage) and restarted. */
class DatabaseProxy {
  private server: Server | undefined;
  private readonly sockets = new Set<Socket>();
  port = 0;

  constructor(
    private readonly targetHost: string,
    private readonly targetPort: number,
  ) {}

  async start(): Promise<void> {
    const server = createServer((client) => {
      const upstream = connect(this.targetPort, this.targetHost);
      for (const socket of [client, upstream]) {
        this.sockets.add(socket);
        socket.on('close', () => this.sockets.delete(socket));
        socket.on('error', () => socket.destroy());
      }
      client.pipe(upstream).pipe(client);
      client.on('close', () => upstream.destroy());
      upstream.on('close', () => client.destroy());
    });
    server.listen(this.port, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('No proxy address');
    this.port = address.port;
    this.server = server;
  }

  /** Refuses new connections and cuts every open one (abrupt outage). */
  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    for (const socket of this.sockets) socket.destroy();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

let database: TestDatabase;
let proxy: DatabaseProxy;
let application: OrvenApplication;
let baseUrl: string;
let mediaDir: string;
let admin: SetupSession;
const server = {
  get baseUrl() {
    return baseUrl;
  },
};

function configFor(env: Record<string, string> = {}) {
  const viaProxy = new URL(database.connectionString);
  viaProxy.hostname = '127.0.0.1';
  viaProxy.port = String(proxy.port);
  return loadConfig({
    NODE_ENV: 'test',
    ORVEN_DEPLOYMENT_MODE: 'self-hosted',
    ORVEN_PREVIEW_SECRET: PREVIEW_SECRET,
    ORVEN_MEDIA_DIR: mediaDir,
    DATABASE_URL: viaProxy.toString(),
    ORVEN_PORT: '0',
    ORVEN_AUTO_MIGRATE: 'true',
    ORVEN_AUTH_MODE: 'none',
    ORVEN_COOKIE_SECURE: 'false',
    ORVEN_TRUSTED_PROXIES: '127.0.0.1,::1',
    ORVEN_DATABASE_CONNECT_TIMEOUT_MS: '1000',
    ...env,
  });
}

/** Terminates the server's PostgreSQL sessions (as a restart or an operator would). */
async function terminateServerConnections(): Promise<number> {
  const result = await sql<{ terminated: boolean }>`
    SELECT pg_terminate_backend(pid) AS terminated
      FROM pg_stat_activity
     WHERE datname = current_database()
       AND application_name = 'orvencms'
       AND pid <> pg_backend_pid()`.execute(database.db);
  return result.rows.filter((row) => row.terminated).length;
}

const ready = async () => (await fetch(`${baseUrl}/health/ready`)).status;
const organizationsStatus = async () =>
  (await request(server, 'GET', '/v1/organizations', { session: admin })).status;

async function until(check: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Condition not reached in time');
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false });
  const target = new URL(database.connectionString);
  proxy = new DatabaseProxy(target.hostname, Number(target.port || 5432));
  await proxy.start();
  mediaDir = await mkdtemp(join(tmpdir(), 'orven-media-'));
  application = createOrvenApplication(configFor(), { logger: createNoopLogger() });
  await application.runtime.start();
  const address = application.address();
  if (!address) throw new Error('Server did not start listening');
  baseUrl = `http://127.0.0.1:${String(address.port)}`;
  admin = await completeSetup(server, 'admin@resilience.test');
});

afterAll(async () => {
  if (application.runtime.state === 'running') await application.runtime.stop();
  await proxy.stop();
  await database.dispose();
  await rm(mediaDir, { recursive: true, force: true });
});

describe('DB-02: database outages do not crash the server', () => {
  it('survives terminated idle connections and keeps serving', async () => {
    // Warm the pool, then kill every server connection while idle.
    await Promise.all([1, 2, 3].map(() => organizationsStatus()));
    expect(await terminateServerConnections()).toBeGreaterThan(0);
    // Give the 'error' events time to fire (they used to end the process).
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(application.runtime.state).toBe('running');
    await until(async () => (await organizationsStatus()) === 200);
    expect(await ready()).toBe(200);
  });

  it('survives a connection terminated in the middle of a transaction', async () => {
    const handle = application.database;
    const errors: unknown[] = [];
    const transaction = handle.db.transaction().execute(async (trx) => {
      await sql`select 1`.execute(trx);
      // The session is killed while the transaction is open and no query runs.
      await terminateServerConnections();
      await new Promise((resolve) => setTimeout(resolve, 300));
      await sql`select 1`.execute(trx);
    });
    await transaction.catch((error: unknown) => errors.push(error));
    expect(errors).toHaveLength(1);
    expect(application.runtime.state).toBe('running');
    await until(async () => (await organizationsStatus()) === 200);
  });

  it('answers 503 while the database is down and recovers when it returns', async () => {
    for (let cycle = 1; cycle <= 3; cycle += 1) {
      await proxy.stop();
      const started = Date.now();
      const response = await request(server, 'GET', '/v1/organizations', { session: admin });
      // Bounded by the connect timeout instead of waiting forever.
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(response.status, `cycle ${String(cycle)}`).toBe(503);
      expect(response.headers.get('retry-after')).toBe('5');
      const problem = (await response.json()) as { code: string; detail: string };
      expect(problem.code).toBe('unavailable');
      expect(problem.detail).not.toMatch(/ECONN|127\.0\.0\.1|password/);
      expect(await ready()).toBe(503);
      expect(application.runtime.state).toBe('running');

      await proxy.start();
      await until(async () => (await ready()) === 200);
      expect(await organizationsStatus()).toBe(200);
    }
    expect(application.database.stats().connectionErrors).toBeGreaterThan(0);
  });

  it('keeps answering under concurrent requests during an outage', async () => {
    await proxy.stop();
    const statuses = await Promise.all(Array.from({ length: 15 }, () => organizationsStatus()));
    expect(new Set(statuses)).toEqual(new Set([503]));
    await proxy.start();
    await until(async () => (await organizationsStatus()) === 200);
  });

  it('shuts down gracefully while the database is unreachable', async () => {
    const second = createOrvenApplication(configFor(), { logger: createNoopLogger() });
    await second.runtime.start();
    await proxy.stop();
    const started = Date.now();
    await second.runtime.stop();
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(second.runtime.state).not.toBe('running');
    await proxy.start();
  });
});

describe('DB-02: start-up with bounded retries', () => {
  it('waits for a database that comes up during the retry window', async () => {
    await proxy.stop();
    const late = createOrvenApplication(configFor({ ORVEN_DATABASE_STARTUP_ATTEMPTS: '6' }), {
      logger: createNoopLogger(),
    });
    const starting = late.runtime.start();
    setTimeout(() => void proxy.start(), 1_200);
    await starting;
    expect(late.runtime.state).toBe('running');
    await late.runtime.stop();
  });

  it('fails the start after the last attempt instead of retrying forever', async () => {
    await proxy.stop();
    const doomed = createOrvenApplication(configFor({ ORVEN_DATABASE_STARTUP_ATTEMPTS: '2' }), {
      logger: createNoopLogger(),
    });
    await expect(doomed.runtime.start()).rejects.toThrow();
    expect(doomed.runtime.state).not.toBe('running');
    await doomed.database.destroy();
    await proxy.start();
    await until(async () => (await ready()) === 200);
  });
});
