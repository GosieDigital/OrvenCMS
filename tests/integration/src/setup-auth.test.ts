/**
 * Self-hosted first-run setup and cookie sessions against the real server and
 * PostgreSQL: setup races, cookie flags, CSRF, logout, login failures, rate
 * limiting, password storage, operator recovery and the setup token.
 *
 * Requires ORVEN_TEST_DATABASE_URL (see .env.example).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ADMIN_PASSWORD,
  expectJson,
  login,
  request,
  sessionCookieOf,
  sessionFrom,
  setupBody,
  startTestServer,
  type Session,
  type TestServer,
} from './support/server.js';

interface Problem {
  status: number;
  code: string;
  detail?: string;
}

interface SetupStatus {
  deploymentMode: string;
  installed: boolean;
  setupAvailable: boolean;
  requiresSetupToken: boolean;
  passwordLogin: boolean;
}

describe('self-hosted setup and sessions', () => {
  let server: TestServer;
  let statusBefore: SetupStatus;
  let raceResponses: { email: string; status: number; body: string; setCookie: string[] }[];
  let winner: { email: string; body: string; setCookie: string[] };

  beforeAll(async () => {
    server = await startTestServer();
    statusBefore = await expectJson<SetupStatus>(
      await request(server, 'GET', '/v1/setup/status'),
      200,
    );
    // Five administrators race for the one-time setup.
    const emails = [0, 1, 2, 3, 4].map((index) => `admin${String(index)}@example.test`);
    raceResponses = await Promise.all(
      emails.map(async (email) => {
        const response = await request(server, 'POST', '/v1/setup', { body: setupBody(email) });
        return {
          email,
          status: response.status,
          setCookie: response.headers.getSetCookie(),
          body: await response.text(),
        };
      }),
    );
    const won = raceResponses.find((response) => response.status === 201);
    if (!won) throw new Error(`No setup request succeeded: ${JSON.stringify(raceResponses)}`);
    winner = won;
  });

  afterAll(async () => {
    await server.close();
  });

  const adminLogin = () => login(server, winner.email, ADMIN_PASSWORD);

  it('reports setup as available on a fresh installation', () => {
    expect(statusBefore).toEqual({
      deploymentMode: 'self-hosted',
      installed: false,
      setupAvailable: true,
      requiresSetupToken: false,
      passwordLogin: true,
    });
  });

  it('lets exactly one of five concurrent setup requests succeed', async () => {
    const statuses = raceResponses.map((response) => response.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    for (const loser of raceResponses.filter((response) => response.status !== 201)) {
      expect((JSON.parse(loser.body) as Problem).code).toBe('conflict');
      expect(loser.setCookie).toEqual([]);
    }

    const { db } = server.database;
    const users = await db.selectFrom('users').select(['email']).execute();
    expect(users).toEqual([{ email: winner.email }]);
    expect(await db.selectFrom('organizations').select('id').execute()).toHaveLength(1);
    expect(await db.selectFrom('localAccounts').select('userId').execute()).toHaveLength(1);
    expect(await db.selectFrom('installation').select('id').execute()).toHaveLength(1);
    expect(await db.selectFrom('roleAssignments').select('role').execute()).toEqual([
      { role: 'owner' },
    ]);
  });

  it('sets HttpOnly, SameSite=Strict session and device cookies and never returns secrets', () => {
    // The session cookie, then the known-device cookie (P3-09).
    expect(winner.setCookie).toHaveLength(2);
    const [session, device] = winner.setCookie;
    expect(session).toMatch(/^orven_session=[^;]{20,}/);
    expect(device).toMatch(/^orven_device=[^;]{20,}/);
    expect(winner.body).not.toContain(ADMIN_PASSWORD);
    for (const header of [session ?? '', device ?? '']) {
      expect(header).toMatch(/;\s*HttpOnly/i);
      expect(header).toMatch(/;\s*SameSite=Strict/i);
      expect(header).toMatch(/;\s*Path=\//i);
      const token = header.split(';')[0]?.split('=')[1] ?? '';
      expect(winner.body).not.toContain(token);
    }
    expect(JSON.parse(winner.body)).toMatchObject({
      user: { email: winner.email, displayName: 'Maria Rossi' },
      authMethod: 'session',
      memberships: [{ role: 'owner', scope: { level: 'organization' } }],
    });
  });

  it('reports the installation as completed and refuses a second setup', async () => {
    const status = await expectJson<SetupStatus>(
      await request(server, 'GET', '/v1/setup/status'),
      200,
    );
    expect(status).toMatchObject({ installed: true, setupAvailable: false });
    const again = await request(server, 'POST', '/v1/setup', {
      body: setupBody('late@example.test'),
    });
    expect(again.status).toBe(409);
    expect(sessionCookieOf(again)).toBeUndefined();
  });

  it('stores only a password hash and a token hash', async () => {
    const session = await adminLogin();
    const { db } = server.database;
    const account = await db
      .selectFrom('localAccounts')
      .select(['passwordHash'])
      .executeTakeFirstOrThrow();
    expect(account.passwordHash).not.toContain(ADMIN_PASSWORD);
    expect(account.passwordHash).toMatch(/ln=\d+,r=\d+,p=\d+/);
    const token = session.cookie.split('=')[1] ?? '';
    const rows = await db.selectFrom('sessions').select(['tokenHash', 'csrfToken']).execute();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.tokenHash).not.toBe(token);
    expect(rows.map((row) => row.csrfToken)).toContain(session.csrfToken);
  });

  it('returns the session with memberships and a CSRF token', async () => {
    const session = await adminLogin();
    const response = await request(server, 'GET', '/v1/auth/session', { session });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await expectJson<{
      user: { id: string; email: string };
      csrfToken: string;
      expiresAt: string;
      memberships: { role: string }[];
    }>(response, 200);
    expect(body.user).toMatchObject({ id: session.userId, email: winner.email });
    expect(body.csrfToken).toBe(session.csrfToken);
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
    expect(body.memberships.map((membership) => membership.role)).toEqual(['owner']);

    expect((await request(server, 'GET', '/v1/auth/session')).status).toBe(401);
    const forged = await request(server, 'GET', '/v1/auth/session', {
      headers: { cookie: 'orven_session=forged-session-token-value-1234567890' },
    });
    expect(forged.status).toBe(401);
  });

  it('enforces the CSRF token on unsafe cookie requests', async () => {
    const session = await adminLogin();
    const [membership] = (
      await expectJson<{ memberships: { organizationId: string }[] }>(
        await request(server, 'GET', '/v1/auth/session', { session }),
        200,
      )
    ).memberships;
    const brands = `/v1/organizations/${membership?.organizationId ?? ''}/brands`;

    const missing = await request(server, 'POST', brands, {
      session,
      csrf: false,
      body: { name: 'No CSRF' },
    });
    expect(missing.status).toBe(403);
    const wrong = await request(server, 'POST', brands, {
      session,
      csrf: false,
      headers: { 'x-orven-csrf': `${session.csrfToken}x` },
      body: { name: 'Wrong CSRF' },
    });
    expect(wrong.status).toBe(403);
    const other = await adminLogin();
    const crossSession = await request(server, 'POST', brands, {
      session,
      csrf: false,
      headers: { 'x-orven-csrf': other.csrfToken },
      body: { name: 'Other session CSRF' },
    });
    expect(crossSession.status).toBe(403);

    // Safe methods need no CSRF header.
    expect((await request(server, 'GET', brands, { session })).status).toBe(200);
    expect((await request(server, 'POST', brands, { session, body: { name: 'Ok' } })).status).toBe(
      201,
    );
    const names = (
      await expectJson<{ data: { name: string }[] }>(
        await request(server, 'GET', brands, { session }),
        200,
      )
    ).data.map((brand) => brand.name);
    expect(names).not.toContain('No CSRF');
    expect(names).not.toContain('Wrong CSRF');
    expect(names).not.toContain('Other session CSRF');
  });

  it('logs out by ending the session on the server', async () => {
    const session = await adminLogin();
    const other = await adminLogin();
    expect(
      (await request(server, 'POST', '/v1/auth/logout', { session, csrf: false })).status,
    ).toBe(403);

    const logout = await request(server, 'POST', '/v1/auth/logout', { session });
    expect(logout.status).toBe(204);
    expect(logout.headers.getSetCookie().join(';')).toMatch(/orven_session=;|Max-Age=0/i);
    // Replaying the old cookie fails: the session row is gone, not just the cookie.
    expect((await request(server, 'GET', '/v1/auth/session', { session })).status).toBe(401);
    // Other sessions of the same user are unaffected.
    expect((await request(server, 'GET', '/v1/auth/session', { session: other })).status).toBe(200);
  });

  it('answers a wrong password exactly like an unknown email', async () => {
    const wrongPassword = await request(server, 'POST', '/v1/auth/login', {
      body: { email: winner.email, password: 'definitely not the password' },
    });
    const unknownEmail = await request(server, 'POST', '/v1/auth/login', {
      body: { email: 'nobody@example.test', password: 'definitely not the password' },
    });
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.headers.getSetCookie()).toEqual([]);
    expect(unknownEmail.headers.getSetCookie()).toEqual([]);
    const a = (await wrongPassword.json()) as Problem & { requestId?: string };
    const b = (await unknownEmail.json()) as Problem & { requestId?: string };
    const comparable = ({ requestId: _id, ...rest }: Problem & { requestId?: string }) => rest;
    expect(comparable(a)).toEqual(comparable(b));
    expect(a.detail).toBe('Invalid email or password');
    // A failed attempt does not prevent the correct password from working.
    expect((await adminLogin()).userId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rate-limits login attempts per client IP (default: 10 per 15 minutes)', async () => {
    const ip = '198.51.100.23';
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await request(server, 'POST', '/v1/auth/login', {
        ip,
        body: { email: `guess${String(attempt)}@example.test`, password: 'wrong password!!' },
      });
      statuses.push(response.status);
      if (response.status === 429) {
        expect(response.headers.get('retry-after')).toMatch(/^\d+$/);
        expect(((await response.json()) as Problem).code).toBe('too_many_requests');
      } else {
        await response.body?.cancel();
      }
    }
    expect(statuses).toEqual([...Array<number>(10).fill(401), 429]);
    // Even the right password is refused from the limited IP; other clients are unaffected.
    const blocked = await request(server, 'POST', '/v1/auth/login', {
      ip,
      body: { email: winner.email, password: ADMIN_PASSWORD },
    });
    expect(blocked.status).toBe(429);
    await expect(adminLogin()).resolves.toBeDefined();
  });

  it('recovers access with a password reset that ends sessions and keeps setup closed', async () => {
    const session = await adminLogin();
    const newPassword = 'a brand new recovery passphrase';
    await server.application.accounts.recovery.resetPassword(winner.email, newPassword);
    try {
      expect((await request(server, 'GET', '/v1/auth/session', { session })).status).toBe(401);
      expect(
        (
          await request(server, 'POST', '/v1/auth/login', {
            body: { email: winner.email, password: ADMIN_PASSWORD },
          })
        ).status,
      ).toBe(401);
      const fresh: Session = await login(server, winner.email, newPassword);
      expect((await request(server, 'GET', '/v1/auth/session', { session: fresh })).status).toBe(
        200,
      );

      const status = await expectJson<SetupStatus>(
        await request(server, 'GET', '/v1/setup/status'),
        200,
      );
      expect(status).toMatchObject({ installed: true, setupAvailable: false });
      expect(
        (await request(server, 'POST', '/v1/setup', { body: setupBody('thief@example.test') }))
          .status,
      ).toBe(409);
      expect(await server.database.db.selectFrom('users').select('id').execute()).toHaveLength(1);
    } finally {
      await server.application.accounts.recovery.resetPassword(winner.email, ADMIN_PASSWORD);
    }
  });
});

describe('setup token', () => {
  const SETUP_TOKEN = 'integration-setup-token-0123456789';
  let server: TestServer;

  beforeAll(async () => {
    server = await startTestServer({ ORVEN_SETUP_TOKEN: SETUP_TOKEN });
  });

  afterAll(async () => {
    await server.close();
  });

  it('requires the configured setup token', async () => {
    const status = await expectJson<SetupStatus>(
      await request(server, 'GET', '/v1/setup/status'),
      200,
    );
    expect(status).toMatchObject({ setupAvailable: true, requiresSetupToken: true });

    const without = await request(server, 'POST', '/v1/setup', {
      body: setupBody('admin@example.test'),
    });
    expect(without.status).toBe(401);
    const wrong = await request(server, 'POST', '/v1/setup', {
      body: setupBody('admin@example.test', { setupToken: `${SETUP_TOKEN}-wrong` }),
    });
    expect(wrong.status).toBe(401);
    expect(sessionCookieOf(wrong)).toBeUndefined();
    expect(await server.database.db.selectFrom('users').select('id').execute()).toEqual([]);
    expect(
      await expectJson<SetupStatus>(await request(server, 'GET', '/v1/setup/status'), 200),
    ).toMatchObject({ installed: false, setupAvailable: true });

    const correct = await request(server, 'POST', '/v1/setup', {
      body: setupBody('admin@example.test', { setupToken: SETUP_TOKEN }),
    });
    const session = await sessionFrom(correct, 201);
    expect((await request(server, 'GET', '/v1/auth/session', { session })).status).toBe(200);
    expect(
      await expectJson<SetupStatus>(await request(server, 'GET', '/v1/setup/status'), 200),
    ).toMatchObject({ installed: true, setupAvailable: false });
    // The token cannot be reused for a second installation.
    const replay = await request(server, 'POST', '/v1/setup', {
      body: setupBody('second@example.test', { setupToken: SETUP_TOKEN }),
    });
    expect(replay.status).toBe(409);
  });
});
