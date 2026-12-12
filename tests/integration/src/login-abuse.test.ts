/**
 * P3-09 (SEC-05, SEC-10) against the real server and PostgreSQL: someone
 * failing on purpose locks the account for every client except the owner's
 * known browser; known devices are stored hashed, revoked after repeated
 * failures (also under concurrency) and on password reset.
 *
 * Requires ORVEN_TEST_DATABASE_URL (see .env.example).
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ADMIN_PASSWORD,
  completeSetup,
  request,
  sessionFrom,
  startTestServer,
  type TestServer,
} from './support/server.js';

const DEVICE_COOKIE = 'orven_device';
const EMAIL = 'owner@example.test';
const WRONG = 'wrong password!!';

function deviceCookieOf(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .map((header) => header.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${DEVICE_COOKIE}=`));
}

describe('known devices keep the owner signed in during a guessing attack (P3-09)', () => {
  let server: TestServer;
  let userId: string;

  const attempt = (password: string, options: { device?: string; ip?: string } = {}) =>
    request(server, 'POST', '/v1/auth/login', {
      body: { email: EMAIL, password },
      ...(options.ip && { ip: options.ip }),
      ...(options.device && { headers: { cookie: options.device } }),
    });

  async function signInForDevice(): Promise<string> {
    const response = await attempt(ADMIN_PASSWORD);
    const device = deviceCookieOf(response);
    await sessionFrom(response, 200);
    if (!device) throw new Error('No device cookie was set');
    return device;
  }

  async function lockAccount() {
    // Each guess comes from a new address, so only the account lock applies.
    for (let index = 0; index < 10; index += 1) {
      const response = await attempt(WRONG);
      expect(response.status).toBe(401);
      await response.body?.cancel();
    }
  }

  const devices = () =>
    server.database.db
      .selectFrom('knownDevices')
      .selectAll()
      .where('userId', '=', userId)
      .execute();

  beforeAll(async () => {
    server = await startTestServer();
    userId = (await completeSetup(server, EMAIL)).userId;
  });

  afterAll(async () => {
    await server.close();
  });

  it('stores only the hash of the device token', async () => {
    const device = await signInForDevice();
    const token = decodeURIComponent(device.slice(DEVICE_COOKIE.length + 1));
    const rows = await devices();
    const hash = createHash('sha256').update(token).digest('base64url');
    expect(rows.filter((row) => row.tokenHash === hash)).toHaveLength(1);
    expect(rows.some((row) => JSON.stringify(row).includes(token))).toBe(false);
  });

  it('locks untrusted clients but lets the known browser in from any address', async () => {
    const device = await signInForDevice();
    await lockAccount();
    const locked = await attempt(ADMIN_PASSWORD);
    expect(locked.status).toBe(401);
    await locked.body?.cancel();
    const owner = await attempt(ADMIN_PASSWORD, { device });
    const session = await sessionFrom(owner, 200);
    expect(session.userId).toBe(userId);
    // The owner's sign-in does not lift the lock for anyone else (review M1).
    const after = await attempt(ADMIN_PASSWORD);
    expect(after.status).toBe(401);
    await after.body?.cancel();
    // Lift the lock for the next tests (an operator reset clears it).
    await server.application.accounts.recovery.resetPassword(EMAIL, ADMIN_PASSWORD);
  });

  it('exempts the known browser from the per-address limit, which counts failures only', async () => {
    const device = await signInForDevice();
    const ip = '198.51.100.77';
    for (let index = 0; index < 3; index += 1) {
      const ok = await attempt(ADMIN_PASSWORD, { ip });
      expect(ok.status).toBe(200);
      await ok.body?.cancel();
    }
    for (let index = 0; index < 10; index += 1) {
      const response = await request(server, 'POST', '/v1/auth/login', {
        ip,
        body: { email: `guess${String(index)}@example.test`, password: WRONG },
      });
      expect(response.status).toBe(401);
      await response.body?.cancel();
    }
    const limited = await attempt(ADMIN_PASSWORD, { ip });
    expect(limited.status).toBe(429);
    await limited.body?.cancel();
    const owner = await attempt(ADMIN_PASSWORD, { ip, device });
    expect(owner.status).toBe(200);
    await owner.body?.cancel();
  });

  it('revokes a device after five concurrent wrong passwords from it', async () => {
    const device = await signInForDevice();
    const before = (await devices()).length;
    const responses = await Promise.all([0, 1, 2, 3, 4].map(() => attempt(WRONG, { device })));
    for (const response of responses) {
      expect(response.status).toBe(401);
      await response.body?.cancel();
    }
    expect((await devices()).length).toBe(before - 1);
    // Reset the account failures the guesses also counted.
    const ok = await attempt(ADMIN_PASSWORD);
    expect(ok.status).toBe(200);
    expect(deviceCookieOf(ok)).not.toBe(device);
    await ok.body?.cancel();
  });

  it('lets at most 10 of a concurrent burst reach the password check (SEC-05)', async () => {
    const device = await signInForDevice();
    // 30 simultaneous guesses, each from a new address (no per-address limit applies).
    const responses = await Promise.all(Array.from({ length: 30 }, () => attempt(WRONG)));
    for (const response of responses) {
      expect(response.status).toBe(401);
      await response.body?.cancel();
    }
    const account = await server.database.db
      .selectFrom('localAccounts')
      .select(['failedLoginCount', 'lockedUntil'])
      .where('userId', '=', userId)
      .executeTakeFirstOrThrow();
    // Each attempt was counted before its password check, so the lock stopped the rest.
    expect(account.failedLoginCount).toBe(10);
    expect(account.lockedUntil).not.toBeNull();
    const locked = await attempt(ADMIN_PASSWORD);
    expect(locked.status).toBe(401);
    await locked.body?.cancel();
    const owner = await attempt(ADMIN_PASSWORD, { device });
    expect(owner.status).toBe(200);
    await owner.body?.cancel();
    const stillLocked = await server.database.db
      .selectFrom('localAccounts')
      .select(['failedLoginCount', 'lockedUntil'])
      .where('userId', '=', userId)
      .executeTakeFirstOrThrow();
    expect(stillLocked).toEqual(account);
    await server.application.accounts.recovery.resetPassword(EMAIL, ADMIN_PASSWORD);
  });

  it('gives a burst through one device only its 5 attempts, then treats it as unknown', async () => {
    const device = await signInForDevice();
    const ip = '198.51.100.99';
    const statuses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const response = await attempt(WRONG, { device, ip });
        await response.body?.cancel();
        return response.status;
      }),
    );
    // 5 trusted attempts, then the 10-failure per-address budget, then 429.
    expect(statuses.filter((status) => status === 401)).toHaveLength(15);
    expect(statuses.filter((status) => status === 429)).toHaveLength(5);
    const token = decodeURIComponent(device.slice(DEVICE_COOKIE.length + 1));
    const hash = createHash('sha256').update(token).digest('base64url');
    expect((await devices()).some((row) => row.tokenHash === hash)).toBe(false);
    // Clear the lock these guesses caused, for the next test.
    await server.application.accounts.recovery.resetPassword(EMAIL, ADMIN_PASSWORD);
  });

  it('revokes every device on operator password reset', async () => {
    await signInForDevice();
    expect((await devices()).length).toBeGreaterThan(0);
    await server.application.accounts.recovery.resetPassword(EMAIL, 'a brand new recovery phrase');
    try {
      expect(await devices()).toHaveLength(0);
    } finally {
      await server.application.accounts.recovery.resetPassword(EMAIL, ADMIN_PASSWORD);
    }
  });
});
