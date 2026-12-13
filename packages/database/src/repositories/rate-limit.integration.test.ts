import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createPostgresRateLimitStore, storedRateLimitKey } from '../index.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.dispose();
});

beforeEach(async () => {
  await database.db.deleteFrom('rateLimitCounters').execute();
});

const KEY = new Uint8Array(32).fill(7);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('PostgreSQL rate-limit store (D10)', () => {
  it('counts hits of one window and reports when it ends', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    const first = await store.increment('login-ip:203.0.113.7', 60_000);
    const second = await store.increment('login-ip:203.0.113.7', 60_000);
    expect(first.count).toBe(1);
    expect(second.count).toBe(2);
    expect(second.resetInMs).toBeGreaterThan(55_000);
    expect(second.resetInMs).toBeLessThanOrEqual(60_000);
  });

  it('never stores client IPs or user ids in clear text', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    await store.increment('login-ip:203.0.113.7', 60_000);
    const rows = await database.db.selectFrom('rateLimitCounters').selectAll().execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.key).toBe(storedRateLimitKey('login-ip:203.0.113.7', KEY));
    expect(rows[0]?.key.startsWith('login-ip:')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('203.0.113.7');
    // Keyed: the plain SHA-256 a dump could be checked against is not what is stored.
    const plain = createHash('sha256').update('login-ip:203.0.113.7').digest('base64url');
    expect(rows[0]?.key).not.toContain(plain);
    expect(storedRateLimitKey('login-ip:203.0.113.7', new Uint8Array(32).fill(8))).not.toBe(
      rows[0]?.key,
    );
  });

  it('refuses a short key secret', () => {
    expect(() =>
      createPostgresRateLimitStore(database.db, { keySecret: new Uint8Array(16) }),
    ).toThrow(RangeError);
  });

  it('keeps a window that an increment restarts while prune runs', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    await store.increment('login-ip:race', 100);
    await sleep(200);
    const other = createDatabase({ connectionString: database.connectionString, poolMax: 2 });
    try {
      const pruner = createPostgresRateLimitStore(other.db, { keySecret: KEY });
      let pruned: Promise<number> | undefined;
      await database.db.transaction().execute(async (trx) => {
        // Restart the ended window inside an open transaction: the row is locked.
        const stored = storedRateLimitKey('login-ip:race', KEY);
        await sql`UPDATE rate_limit_counters SET hits = 4, window_ends_at = now() + interval '1 minute'
          WHERE key = ${stored}`.execute(trx);
        // Prune selects the row as ended and waits for the lock.
        pruned = pruner.prune({ graceMs: 0 });
        await sleep(300);
      });
      expect(await pruned).toBe(0);
    } finally {
      await other.destroy();
    }
    const rows = await database.db.selectFrom('rateLimitCounters').select('hits').execute();
    expect(rows).toEqual([{ hits: 4 }]);
  });

  it('prunes a backlog larger than one batch', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    await Promise.all(
      Array.from({ length: 25 }, (_, index) =>
        store.increment(`login-ip:old-${String(index)}`, 100),
      ),
    );
    await sleep(200);
    expect(await store.prune({ graceMs: 0, batchSize: 10 })).toBe(25);
    expect(await store.prune({ graceMs: 0, batchSize: 10, maxBatches: 1 })).toBe(0);
  });

  it('loses no hit under concurrency (atomic counters)', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    const results = await Promise.all(
      Array.from({ length: 40 }, () => store.increment('login-ip:burst', 60_000)),
    );
    expect(results.map((result) => result.count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 40 }, (_, index) => index + 1),
    );
  });

  it('shares counts across instances with separate connection pools', async () => {
    // Two "servers": each has its own pool and store, sharing only PostgreSQL.
    const other = createDatabase({ connectionString: database.connectionString, poolMax: 5 });
    try {
      const first = createPostgresRateLimitStore(database.db, { keySecret: KEY });
      const second = createPostgresRateLimitStore(other.db, { keySecret: KEY });
      const results = await Promise.all(
        Array.from({ length: 30 }, (_, index) =>
          (index % 2 === 0 ? first : second).increment('login-ip:198.51.100.1', 60_000),
        ),
      );
      const counts = results.map((result) => result.count).sort((a, b) => a - b);
      expect(counts).toEqual(Array.from({ length: 30 }, (_, index) => index + 1));
    } finally {
      await other.destroy();
    }
  });

  it('keeps a fixed window: later hits do not move its end', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    const stored = storedRateLimitKey('login-ip:fixed', KEY);
    const windowEnd = async () =>
      (
        await database.db
          .selectFrom('rateLimitCounters')
          .select('windowEndsAt')
          .where('key', '=', stored)
          .executeTakeFirstOrThrow()
      ).windowEndsAt.getTime();
    const first = await store.increment('login-ip:fixed', 2_000);
    const end = await windowEnd();
    await sleep(600);
    const second = await store.increment('login-ip:fixed', 2_000);
    expect(second.count).toBe(2);
    // The window still ends one window after the first hit, and the reported wait shrank.
    expect(await windowEnd()).toBe(end);
    expect(second.resetInMs).toBeLessThanOrEqual(first.resetInMs - 500);
  });

  it('starts a new window after the old one ended (TTL)', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    expect((await store.increment('login-ip:ttl', 400)).count).toBe(1);
    expect((await store.increment('login-ip:ttl', 400)).count).toBe(2);
    await sleep(500);
    const fresh = await store.increment('login-ip:ttl', 400);
    expect(fresh.count).toBe(1);
    expect(fresh.resetInMs).toBeGreaterThan(300);
  });

  it('refunds only inside the current window and never below zero', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    await store.decrement('login-ip:none');
    expect(await database.db.selectFrom('rateLimitCounters').selectAll().execute()).toEqual([]);
    await store.increment('login-ip:a', 60_000);
    await store.decrement('login-ip:a');
    await store.decrement('login-ip:a');
    expect((await store.increment('login-ip:a', 60_000)).count).toBe(1);
    // An ended window is not refunded into a new one.
    await store.increment('login-ip:b', 200);
    await sleep(300);
    await store.decrement('login-ip:b');
    expect((await store.increment('login-ip:b', 60_000)).count).toBe(1);
  });

  it('survives a restart: a new store on the same database sees the old count', async () => {
    await createPostgresRateLimitStore(database.db, { keySecret: KEY }).increment(
      'password:user-1',
      60_000,
    );
    await createPostgresRateLimitStore(database.db, { keySecret: KEY }).increment(
      'password:user-1',
      60_000,
    );
    const after = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    expect((await after.increment('password:user-1', 60_000)).count).toBe(3);
  });

  it('prunes ended windows only', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    await store.increment('login-ip:old', 100);
    await store.increment('login-ip:current', 60_000);
    await sleep(200);
    expect(await store.prune({ graceMs: 0 })).toBe(1);
    const keys = (await database.db.selectFrom('rateLimitCounters').select('key').execute()).map(
      (row) => row.key,
    );
    expect(keys).toEqual([storedRateLimitKey('login-ip:current', KEY)]);
  });

  it('rejects while the database is unreachable and counts again afterwards', async () => {
    // A pool pointing at a closed port: every query fails like an outage.
    const url = new URL(database.connectionString);
    url.port = '1';
    const unreachable = createDatabase({
      connectionString: url.toString(),
      connectionTimeoutMs: 500,
    });
    try {
      const down = createPostgresRateLimitStore(unreachable.db, { keySecret: KEY });
      await expect(down.increment('login-ip:outage', 60_000)).rejects.toThrow();
      await expect(down.decrement('login-ip:outage')).rejects.toThrow();
    } finally {
      await unreachable.destroy();
    }
    const up = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    expect((await up.increment('login-ip:outage', 60_000)).count).toBe(1);
  });

  it('rejects invalid windows instead of storing them', async () => {
    const store = createPostgresRateLimitStore(database.db, { keySecret: KEY });
    await expect(store.increment('login-ip:a', 0)).rejects.toThrow(RangeError);
    await expect(store.increment('login-ip:a', 1.5)).rejects.toThrow(RangeError);
    expect(await sql`SELECT 1 FROM rate_limit_counters`.execute(database.db)).toMatchObject({
      rows: [],
    });
  });
});
