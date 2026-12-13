/**
 * D10 against real servers and PostgreSQL: the sign-in limits are counted in
 * the database, so two server instances (separate pools, ports and processes'
 * worth of state) enforce one budget, a restart keeps it, concurrent attempts
 * cannot exceed it, and a store that cannot count fails closed (503), never
 * open. Lockout and known-device semantics are unchanged.
 *
 * Requires ORVEN_TEST_DATABASE_URL (see .env.example).
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ADMIN_PASSWORD,
  completeSetup,
  randomIp,
  request,
  sessionFrom,
  startInstance,
  startTestServer,
  type TestInstance,
  type TestServer,
} from './support/server.js';

const LOGIN_IP_LIMIT = 10;
const OWNER = 'owner@shared-limit.test';
const WRONG = 'wrong password!!';

let primary: TestServer;
let replica: TestInstance;

beforeAll(async () => {
  primary = await startTestServer();
  // The replica waits at most 300 ms for a table lock, so a blocked store fails fast.
  replica = await startInstance(primary, { ORVEN_DATABASE_LOCK_TIMEOUT_MS: '300' });
  await completeSetup(primary, OWNER);
});

afterAll(async () => {
  await replica.close();
  await primary.close();
});

type Target = Pick<TestServer, 'baseUrl'>;

async function login(target: Target, email: string, password: string, ip: string, cookie?: string) {
  const response = await request(target, 'POST', '/v1/auth/login', {
    ip,
    body: { email, password },
    ...(cookie && { headers: { cookie } }),
  });
  return response;
}

async function status(response: Response): Promise<number> {
  await response.body?.cancel();
  return response.status;
}

/** A failed sign-in for an unknown address: only the per-IP limit applies. */
const fail = async (target: Target, ip: string, index: number) =>
  status(await login(target, `nobody-${String(index)}@shared-limit.test`, WRONG, ip));

describe('shared sign-in limits across instances (D10)', () => {
  it('counts failures from both instances against one per-IP budget', async () => {
    const ip = randomIp();
    for (let index = 0; index < LOGIN_IP_LIMIT; index += 1) {
      expect(await fail(index % 2 === 0 ? primary : replica, ip, index)).toBe(401);
    }
    expect(await fail(primary, ip, 100)).toBe(429);
    const limited = await login(replica, 'nobody@shared-limit.test', WRONG, ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    await limited.body?.cancel();
  });

  it('lets no more than the limit through in a concurrent burst over both instances', async () => {
    const ip = randomIp();
    const statuses = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        fail(index % 2 === 0 ? primary : replica, ip, index),
      ),
    );
    expect(statuses.filter((code) => code === 401)).toHaveLength(LOGIN_IP_LIMIT);
    expect(statuses.filter((code) => code === 429)).toHaveLength(30 - LOGIN_IP_LIMIT);
  });

  it('keeps the budget across a restart of an instance', async () => {
    const ip = randomIp();
    for (let index = 0; index < LOGIN_IP_LIMIT; index += 1) {
      expect(await fail(replica, ip, index)).toBe(401);
    }
    const restarted = await startInstance(primary);
    try {
      expect(await fail(restarted, ip, 100)).toBe(429);
    } finally {
      await restarted.close();
    }
  });

  it('stores no client IP in clear text', async () => {
    const ip = '198.18.200.200';
    await fail(primary, ip, 0);
    const rows = await primary.database.db.selectFrom('rateLimitCounters').select('key').execute();
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(ip);
  });

  it('fails closed with 503 when the store cannot count, even for the right password', async () => {
    const ip = randomIp();
    // Holding an exclusive lock blocks every counter write until lock_timeout,
    // while accounts and sessions stay reachable (partial failure / timeout).
    await primary.database.db.transaction().execute(async (trx) => {
      await sql`LOCK TABLE rate_limit_counters IN ACCESS EXCLUSIVE MODE`.execute(trx);
      const wrong = await login(replica, OWNER, WRONG, ip);
      expect(wrong.status).toBe(503);
      expect(wrong.headers.get('retry-after')).toBe('5');
      await wrong.body?.cancel();
      const right = await login(replica, OWNER, ADMIN_PASSWORD, ip);
      expect(right.status).toBe(503);
      expect(right.headers.getSetCookie()).toEqual([]);
      await right.body?.cancel();
    });
    // Recovery: once the store answers again, sign-in works.
    await sessionFrom(await login(replica, OWNER, ADMIN_PASSWORD, ip), 200);
  });
});

describe('lockout semantics are unchanged with the shared store (regression)', () => {
  const EMAIL = 'locked@shared-limit.test';

  it('locks an account for failures spread over both instances and IPs', async () => {
    const server = await startTestServer();
    const other = await startInstance(server);
    try {
      await completeSetup(server, EMAIL);
      for (let index = 0; index < 10; index += 1) {
        // A new address each time: only the account lock applies.
        expect(
          await status(await login(index % 2 ? server : other, EMAIL, WRONG, randomIp())),
        ).toBe(401);
      }
      expect(await status(await login(other, EMAIL, ADMIN_PASSWORD, randomIp()))).toBe(401);
    } finally {
      await other.close();
      await server.close();
    }
  });

  it('keeps a known device signed in on another instance while its IP is limited', async () => {
    const server = await startTestServer();
    const other = await startInstance(server);
    try {
      await completeSetup(server, EMAIL);
      const ip = randomIp();
      const first = await login(server, EMAIL, ADMIN_PASSWORD, ip);
      const device = first.headers
        .getSetCookie()
        .map((header) => header.split(';')[0] ?? '')
        .find((pair) => pair.startsWith('orven_device='));
      await sessionFrom(first, 200);
      expect(device).toBeDefined();
      for (let index = 0; index < LOGIN_IP_LIMIT; index += 1) {
        expect(await fail(server, ip, index)).toBe(401);
      }
      expect(await fail(other, ip, 100)).toBe(429);
      // The owner's browser is exempt from the per-IP limit, on any instance.
      await sessionFrom(await login(other, EMAIL, ADMIN_PASSWORD, ip, device), 200);
    } finally {
      await other.close();
      await server.close();
    }
  });
});
