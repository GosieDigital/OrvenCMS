/**
 * Sign-in and sign-out through a real `@orven/sdk` client against the in-memory fake API.
 * These prove the showcase's handling of OrvenCMS's responses, not a live server.
 */
import { describe, expect, it, vi } from 'vitest';
import { ALICE, createFakeOrven } from '../../test/fake-orven';
import { TabContextChangedError, buildOrvenClient } from './client.server';
import { isSessionEnded, signIn, signOut, signOutForTab } from './auth.server';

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
