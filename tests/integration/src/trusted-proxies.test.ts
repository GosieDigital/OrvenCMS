/**
 * U1 against the real server: `X-Forwarded-For` decides the client IP of the
 * login rate limiter only when the socket peer is listed in
 * ORVEN_TRUSTED_PROXIES. Every request here comes from 127.0.0.1.
 *
 * Requires ORVEN_TEST_DATABASE_URL (see .env.example).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { completeSetup, request, startTestServer, type TestServer } from './support/server.js';

// The default login limit: 10 failed attempts per client IP and window.
const LOGIN_IP_LIMIT = 10;

/** Fails a sign-in for an unknown email (no account lock is involved). */
async function failedLogin(server: TestServer, index: number, ip: string): Promise<number> {
  const response = await request(server, 'POST', '/v1/auth/login', {
    ip,
    body: { email: `nobody-${String(index)}@example.test`, password: 'wrong password!!' },
  });
  await response.body?.cancel();
  return response.status;
}

const spoofedIp = (index: number) => `198.18.7.${String(index + 1)}`;

describe('trusted proxies (U1)', () => {
  describe('without a trusted proxy', () => {
    let server: TestServer;

    beforeAll(async () => {
      server = await startTestServer({ ORVEN_TRUSTED_PROXIES: '' });
      await completeSetup(server, 'owner@example.test');
    });

    afterAll(async () => {
      await server.close();
    });

    it('ignores a spoofed X-Forwarded-For, so rotating it does not escape the IP limit', async () => {
      for (let index = 0; index < LOGIN_IP_LIMIT; index += 1) {
        expect(await failedLogin(server, index, spoofedIp(index))).toBe(401);
      }
      expect(await failedLogin(server, LOGIN_IP_LIMIT, spoofedIp(LOGIN_IP_LIMIT))).toBe(429);
    });
  });

  describe('behind a trusted proxy (the loopback peer)', () => {
    let server: TestServer;

    beforeAll(async () => {
      server = await startTestServer({ ORVEN_TRUSTED_PROXIES: '127.0.0.1,::1' });
      await completeSetup(server, 'owner@example.test');
    });

    afterAll(async () => {
      await server.close();
    });

    it('limits each forwarded client separately', async () => {
      const client = '198.18.9.1';
      for (let index = 0; index < LOGIN_IP_LIMIT; index += 1) {
        expect(await failedLogin(server, index, client)).toBe(401);
      }
      expect(await failedLogin(server, LOGIN_IP_LIMIT, client)).toBe(429);
      // Another client behind the same proxy has its own budget.
      expect(await failedLogin(server, LOGIN_IP_LIMIT + 1, '198.18.9.2')).toBe(401);
    });

    it('uses the entry the proxy appended, not the client-supplied left-most one', async () => {
      const real = '198.18.10.1';
      for (let index = 0; index < LOGIN_IP_LIMIT; index += 1) {
        // The client prepends a fresh fake address each time; the proxy appends the real one.
        expect(await failedLogin(server, index, `${spoofedIp(index)}, ${real}`)).toBe(401);
      }
      expect(await failedLogin(server, LOGIN_IP_LIMIT, `198.18.11.1, ${real}`)).toBe(429);
    });
  });
});
