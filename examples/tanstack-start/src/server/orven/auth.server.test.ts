/**
 * Sign-in and sign-out through a real `@orven/sdk` client against the in-memory fake API.
 * These prove the showcase's handling of OrvenCMS's responses, not a live server.
 */
import { describe, expect, it, vi } from 'vitest';
import { ALICE, FAKE_LOCKOUT, VICTOR, createFakeOrven } from '../../test/fake-orven';
import { TabContextChangedError, buildOrvenClient } from './client.server';
import {
  isSessionEnded,
  signIn,
  signOut,
  signOutForTab,
  syncDeviceAfterSignIn,
  withDeviceCookie,
} from './auth.server';

const API = 'https://cms.example.test';
const credentials = { email: ALICE.email, password: ALICE.password };

describe('signIn', () => {
  it('keeps the session token from Set-Cookie and the CSRF token from the body', async () => {
    const fake = createFakeOrven();
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!result.ok) throw new Error(result.message);
    expect(result.user).toMatchObject({ id: ALICE.id, email: ALICE.email });
    expect(result.session.apiCookie).toBe('orven_session');
    const stored = fake.sessions.get(result.session.token);
    expect(stored).toMatchObject({ userId: ALICE.id, csrfToken: result.session.csrfToken });
  });

  it('understands the secure __Host- cookie of production APIs', async () => {
    const fake = createFakeOrven({ secureCookies: true });
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    expect(result.ok && result.session.apiCookie).toBe('__Host-orven_session');
  });

  it('creates a new OrvenCMS session on every sign-in (no fixation)', async () => {
    const fake = createFakeOrven();
    const first = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    const second = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!first.ok || !second.ok) throw new Error('sign-in failed');
    expect(second.session.token).not.toBe(first.session.token);
    expect(second.session.csrfToken).not.toBe(first.session.csrfToken);
  });

  it('forwards the visitor address and user agent, never a cookie or bearer token', async () => {
    const fake = createFakeOrven();
    await signIn({ apiUrl: API }, credentials, {
      fetch: fake.fetch,
      forwardedFor: '203.0.113.9',
      userAgent: 'Browser/1.0',
    });
    expect(fake.calls[0]).toMatchObject({
      path: '/v1/auth/login',
      forwardedFor: '203.0.113.9',
      cookie: null,
      authorization: null,
    });
  });

  it('answers wrong passwords and unknown accounts alike', async () => {
    const fake = createFakeOrven();
    const wrong = await signIn(
      { apiUrl: API },
      { ...credentials, password: 'nope' },
      { fetch: fake.fetch },
    );
    const unknown = await signIn(
      { apiUrl: API },
      { email: 'nobody@example.com', password: 'x' },
      { fetch: fake.fetch },
    );
    expect(wrong).toEqual({
      ok: false,
      code: 'unauthorized',
      message: 'Invalid email or password.',
    });
    expect(unknown).toEqual(wrong);
    expect(fake.sessions.size).toBe(0);
  });

  it('reports rate limiting, cloud deployments and outages without internals', async () => {
    const limited: typeof fetch = () =>
      Promise.resolve(
        Response.json(
          {
            type: 't',
            title: 'Too Many Requests',
            status: 429,
            detail: 'x',
            code: 'too_many_requests',
          },
          { status: 429, headers: { 'retry-after': '60' } },
        ),
      );
    expect(await signIn({ apiUrl: API }, credentials, { fetch: limited })).toMatchObject({
      ok: false,
      message: expect.stringContaining('Too many sign-in attempts'),
    });
    const cloud = createFakeOrven({ setup: { deploymentMode: 'cloud', passwordLogin: false } });
    expect(await signIn({ apiUrl: API }, credentials, { fetch: cloud.fetch })).toMatchObject({
      ok: false,
      code: 'forbidden',
      message: expect.stringContaining('not available'),
    });
    const offline = createFakeOrven({ offline: true });
    const down = await signIn({ apiUrl: API }, credentials, { fetch: offline.fetch });
    expect(down).toMatchObject({ ok: false, code: 'unavailable' });
    expect(!down.ok && down.message).not.toContain('10.0.0.7');
  });

  it('refuses a 200 without a session cookie instead of inventing one', async () => {
    const fake = createFakeOrven();
    const stripped: typeof fetch = async (input, init) => {
      const response = await fake.fetch(input, init);
      return new Response(await response.text(), { status: response.status });
    };
    expect(await signIn({ apiUrl: API }, credentials, { fetch: stripped })).toMatchObject({
      ok: false,
      code: 'unavailable',
    });
  });

  it('never logs the password or tokens', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fake = createFakeOrven();
    await signIn(
      { apiUrl: API },
      { ...credentials, password: 'wrong-secret-pw' },
      { fetch: fake.fetch },
    );
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!result.ok) throw new Error(result.message);
    await signOut({ apiUrl: API }, result.session, { fetch: fake.fetch });
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('POST /v1/auth/login → 401');
    for (const secret of [
      'wrong-secret-pw',
      ALICE.password,
      result.session.token,
      result.session.csrfToken,
    ]) {
      expect(logged).not.toContain(secret);
    }
    warn.mockRestore();
  });
});

describe('signOut', () => {
  it('ends the session on the OrvenCMS server, with its CSRF token', async () => {
    const fake = createFakeOrven();
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!result.ok) throw new Error(result.message);
    expect(await signOut({ apiUrl: API }, result.session, { fetch: fake.fetch })).toEqual({
      outcome: 'revoked',
    });
    expect(fake.sessions.has(result.session.token)).toBe(false);
    const logout = fake.calls.find((call) => call.path === '/v1/auth/logout');
    expect(logout?.csrf).toBe(result.session.csrfToken);
    // The ended session no longer works.
    const client = buildOrvenClient(
      { apiUrl: API },
      { session: result.session, fetch: fake.fetch },
    );
    const error = await client.organizations.list().catch((caught: unknown) => caught);
    expect(isSessionEnded(error)).toBe(true);
  });

  it('reports a session that had already ended', async () => {
    const fake = createFakeOrven();
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!result.ok) throw new Error(result.message);
    fake.revokeSessionsOf(ALICE.id);
    expect(await signOut({ apiUrl: API }, result.session, { fetch: fake.fetch })).toEqual({
      outcome: 'already-ended',
    });
  });

  it('does not claim the session ended when OrvenCMS cannot be reached', async () => {
    const fake = createFakeOrven();
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!result.ok) throw new Error(result.message);
    const offline: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    expect(await signOut({ apiUrl: API }, result.session, { fetch: offline })).toEqual({
      outcome: 'unconfirmed',
    });
    expect(fake.sessions.has(result.session.token)).toBe(true);
  });

  it('cannot end a session without its CSRF token', async () => {
    const fake = createFakeOrven();
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!result.ok) throw new Error(result.message);
    const forged = { ...result.session, csrfToken: 'z'.repeat(43) };
    expect(await signOut({ apiUrl: API }, forged, { fetch: fake.fetch })).toEqual({
      outcome: 'unconfirmed',
    });
    expect(fake.sessions.has(result.session.token)).toBe(true);
  });
});

describe('known device (ADR-0002)', () => {
  const wrong = { ...credentials, password: 'wrong password!!' };
  const victor = { email: VICTOR.email, password: VICTOR.password };

  async function lock(fake: ReturnType<typeof createFakeOrven>, email = ALICE.email) {
    for (let index = 0; index < FAKE_LOCKOUT.maxFailures; index += 1) {
      await signIn({ apiUrl: API }, { email, password: 'wrong password!!' }, { fetch: fake.fetch });
    }
  }

  async function knownDevice(fake: ReturnType<typeof createFakeOrven>) {
    const first = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!first.ok || !first.device) throw new Error('no device issued');
    return first.device;
  }

  it('keeps the device OrvenCMS issues on the first sign-in, with its expiry', async () => {
    for (const secureCookies of [false, true]) {
      const fake = createFakeOrven({ secureCookies });
      const issued = await knownDevice(fake);
      expect(issued.device.apiCookie).toBe(fake.deviceCookieName);
      expect(fake.devices.get(issued.device.token)?.userId).toBe(ALICE.id);
      const days = (issued.expiresAt.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThanOrEqual(30);
    }
  });

  it('sends the device only on the sign-in request, under the API cookie name', async () => {
    const fake = createFakeOrven();
    const { device } = await knownDevice(fake);
    fake.calls.length = 0;
    const second = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch, device });
    if (!second.ok) throw new Error(second.message);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({
      path: '/v1/auth/login',
      cookie: `orven_device=${device.token}`,
    });
    // Every later request carries the session only.
    const client = buildOrvenClient(
      { apiUrl: API },
      { session: second.session, fetch: fake.fetch },
    );
    await client.auth.session();
    await client.organizations.list();
    await signOut({ apiUrl: API }, second.session, { fetch: fake.fetch });
    for (const call of fake.calls.slice(1)) {
      expect(call.cookie).toBe(`orven_session=${second.session.token}`);
      expect(call.cookie).not.toContain(device.token);
    }
  });

  it('signs in from the known device while the account is locked for everyone else', async () => {
    const fake = createFakeOrven();
    const { device } = await knownDevice(fake);
    await lock(fake);
    expect(await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch })).toMatchObject({
      ok: false,
      code: 'unauthorized',
    });
    const known = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch, device });
    expect(known.ok).toBe(true);
  });

  it('never skips the password: a known device with a wrong password is refused', async () => {
    const fake = createFakeOrven();
    const { device } = await knownDevice(fake);
    expect(await signIn({ apiUrl: API }, wrong, { fetch: fake.fetch, device })).toMatchObject({
      ok: false,
      code: 'unauthorized',
    });
  });

  it('keeps the expiry: a later sign-in returns the same device, not a longer one', async () => {
    const fake = createFakeOrven();
    const first = await knownDevice(fake);
    const again = await signIn({ apiUrl: API }, credentials, {
      fetch: fake.fetch,
      device: first.device,
    });
    expect(again.ok && again.device).toEqual(first);
  });

  it('does not help another account (wrong account)', async () => {
    const fake = createFakeOrven();
    const { device } = await knownDevice(fake);
    await lock(fake, VICTOR.email);
    const result = await signIn({ apiUrl: API }, victor, { fetch: fake.fetch, device });
    expect(result).toMatchObject({ ok: false, code: 'unauthorized' });
  });

  it('gives a tampered or unknown device nothing', async () => {
    const fake = createFakeOrven();
    const { device } = await knownDevice(fake);
    await lock(fake);
    const tampered = { ...device, token: `${device.token.slice(0, -2)}xx` };
    const result = await signIn({ apiUrl: API }, credentials, {
      fetch: fake.fetch,
      device: tampered,
    });
    expect(result).toMatchObject({ ok: false, code: 'unauthorized' });
  });

  it('stops working once OrvenCMS revoked it (5 wrong passwords from the device)', async () => {
    const fake = createFakeOrven();
    const { device } = await knownDevice(fake);
    for (let index = 0; index < FAKE_LOCKOUT.deviceMaxFailures; index += 1) {
      await signIn({ apiUrl: API }, wrong, { fetch: fake.fetch, device });
    }
    expect(fake.devices.has(device.token)).toBe(false);
    await lock(fake);
    expect(await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch, device })).toMatchObject(
      { ok: false, code: 'unauthorized' },
    );
  });

  it('stops working once it expired on the server', async () => {
    const fake = createFakeOrven();
    const { device } = await knownDevice(fake);
    const stored = fake.devices.get(device.token);
    if (stored) stored.expiresAt = new Date(Date.now() - 1000);
    await lock(fake);
    expect(await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch, device })).toMatchObject(
      { ok: false, code: 'unauthorized' },
    );
  });

  it('reports no device when OrvenCMS sets none', async () => {
    const fake = createFakeOrven({ deviceCookies: false });
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    expect(result.ok && result.device).toBeNull();
  });

  it('never logs the device token', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fake = createFakeOrven();
    const { device } = await knownDevice(fake);
    await signIn({ apiUrl: API }, wrong, { fetch: fake.fetch, device });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(device.token);
    warn.mockRestore();
  });
});

describe('device cookie lifecycle (ADR-0002)', () => {
  function recorder() {
    const actions: string[] = [];
    return {
      actions,
      cookie: {
        write: (device: { token: string }, expiresAt: Date) =>
          actions.push(`write:${device.token}:${expiresAt.toISOString()}`),
        clear: () => actions.push('clear'),
      },
    };
  }

  it('stores a new device, replaces an old one, and keeps the API expiry', async () => {
    const fake = createFakeOrven();
    const { actions, cookie } = recorder();
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    syncDeviceAfterSignIn(result, cookie);
    if (!result.ok || !result.device) throw new Error('no device');
    expect(actions).toEqual([
      `write:${result.device.device.token}:${result.device.expiresAt.toISOString()}`,
    ]);
  });

  it('forgets the stored device when a successful sign-in sets none', async () => {
    const fake = createFakeOrven({ deviceCookies: false });
    const { actions, cookie } = recorder();
    syncDeviceAfterSignIn(
      await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch }),
      cookie,
    );
    expect(actions).toEqual(['clear']);
  });

  it('leaves the device alone after a failed sign-in', async () => {
    const fake = createFakeOrven();
    const { actions, cookie } = recorder();
    syncDeviceAfterSignIn(
      await signIn({ apiUrl: API }, { ...credentials, password: 'nope' }, { fetch: fake.fetch }),
      cookie,
    );
    syncDeviceAfterSignIn(
      await signIn({ apiUrl: API }, credentials, {
        fetch: createFakeOrven({ offline: true }).fetch,
      }),
      cookie,
    );
    expect(actions).toEqual([]);
  });
});

describe('signOutForTab', () => {
  async function signedIn() {
    const fake = createFakeOrven();
    const result = await signIn({ apiUrl: API }, credentials, { fetch: fake.fetch });
    if (!result.ok) throw new Error(result.message);
    return { fake, session: result.session };
  }

  it('refuses a tab that shows another user and revokes nothing', async () => {
    const { fake, session } = await signedIn();
    await expect(
      signOutForTab({ apiUrl: API }, session, 'another-user-id', { fetch: fake.fetch }),
    ).rejects.toBeInstanceOf(TabContextChangedError);
    expect(fake.sessions.has(session.token)).toBe(true);
    expect(fake.calls.some((call) => call.path === '/v1/auth/logout')).toBe(false);
  });

  it("ends the session when the tab shows the session's user", async () => {
    const { fake, session } = await signedIn();
    await expect(
      signOutForTab({ apiUrl: API }, session, session.userId, { fetch: fake.fetch }),
    ).resolves.toEqual({ outcome: 'revoked' });
    expect(fake.sessions.has(session.token)).toBe(false);
  });

  it('refuses a request that names no user and revokes nothing', async () => {
    const { fake, session } = await signedIn();
    await expect(
      signOutForTab({ apiUrl: API }, session, undefined, { fetch: fake.fetch }),
    ).rejects.toBeInstanceOf(TabContextChangedError);
    expect(fake.sessions.has(session.token)).toBe(true);
    expect(fake.calls.some((call) => call.path === '/v1/auth/logout')).toBe(false);
  });

  it('reports an already-ended session without calling the API', async () => {
    const fake = createFakeOrven();
    await expect(
      signOutForTab({ apiUrl: API }, undefined, 'any', { fetch: fake.fetch }),
    ).resolves.toEqual({ outcome: 'already-ended' });
    expect(fake.calls).toHaveLength(0);
  });
});

describe('withDeviceCookie', () => {
  const device = { apiCookie: 'orven_device', token: 'a'.repeat(43) } as const;
  const login = `${API}/v1/auth/login`;

  it('adds the device cookie to POST /v1/auth/login only', () => {
    const request = withDeviceCookie(new Request(login, { method: 'POST' }), device);
    expect(request.headers.get('cookie')).toBe(`orven_device=${device.token}`);
  });

  it('never sends the device to another endpoint or method', () => {
    const others = [
      new Request(`${API}/v1/auth/session`, { method: 'GET' }),
      new Request(`${API}/v1/auth/logout`, { method: 'POST' }),
      new Request(`${API}/v1/organizations`, { method: 'POST' }),
      new Request(login, { method: 'GET' }),
      new Request(`${login}/extra`, { method: 'POST' }),
    ];
    for (const request of others) {
      expect(withDeviceCookie(request, device).headers.get('cookie')).toBeNull();
    }
  });

  it('leaves the login request alone without a device', () => {
    const request = new Request(login, { method: 'POST' });
    expect(withDeviceCookie(request, undefined)).toBe(request);
  });
});
