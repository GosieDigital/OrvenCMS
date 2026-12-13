/**
 * Shared harness for the integration suites: starts the real OrvenCMS server
 * (composition root, HTTP port, PostgreSQL) against a fresh database and talks
 * to it over real HTTP with manual cookie handling, like a browser would.
 *
 * Every suite gets its own database (created and dropped here), media
 * directory and server instance; nothing is shared between test files.
 */
import { randomInt } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase, type TestDatabase } from '@orven/database/testing';
import { createNoopLogger } from '@orven/logger';
import { createOrvenApplication, loadConfig, type OrvenApplication } from '@orven/server';

export const PREVIEW_SECRET = 'integration-preview-secret-32-characters';
export const SESSION_COOKIE = 'orven_session';

export interface TestServer {
  application: OrvenApplication;
  database: TestDatabase;
  baseUrl: string;
  close(): Promise<void>;
}

/**
 * Starts a self-hosted server with session authentication only (no bearer
 * tokens), insecure cookies (plain HTTP) and a trusted proxy, so each request
 * can present its own client IP via `X-Forwarded-For` (see {@link request}).
 */
export async function startTestServer(env: Record<string, string> = {}): Promise<TestServer> {
  // Start from an empty database: the server itself applies the migrations.
  const database = await createTestDatabase({ migrate: false });
  const mediaDir = await mkdtemp(join(tmpdir(), 'orven-media-'));
  let application: OrvenApplication | undefined;
  try {
    const config = loadConfig({
      NODE_ENV: 'test',
      ORVEN_DEPLOYMENT_MODE: 'self-hosted',
      ORVEN_PREVIEW_SECRET: PREVIEW_SECRET,
      ORVEN_MEDIA_DIR: mediaDir,
      DATABASE_URL: database.connectionString,
      ORVEN_PORT: '0',
      ORVEN_AUTO_MIGRATE: 'true',
      ORVEN_AUTH_MODE: 'none',
      ORVEN_COOKIE_SECURE: 'false',
      ORVEN_TRUSTED_PROXIES: '127.0.0.1,::1',
      ...env,
    });
    application = createOrvenApplication(config, { logger: createNoopLogger() });
    await application.runtime.start();
    const address = application.address();
    if (!address) throw new Error('Server did not start listening');
    const started = application;
    return {
      application: started,
      database,
      baseUrl: `http://127.0.0.1:${String(address.port)}`,
      async close() {
        if (started.runtime.state === 'running') await started.runtime.stop();
        await database.dispose();
        await rm(mediaDir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    if (application?.runtime.state === 'running') await application.runtime.stop();
    await database.dispose();
    await rm(mediaDir, { recursive: true, force: true });
    throw error;
  }
}

/** Another server instance on an existing database (a second replica, or a restart). */
export interface TestInstance {
  application: OrvenApplication;
  baseUrl: string;
  close(): Promise<void>;
}

/**
 * Starts one more server on the database of `server`, with its own connection
 * pool, limiter and HTTP port, like a second replica behind a load balancer.
 */
export async function startInstance(
  server: Pick<TestServer, 'database'>,
  env: Record<string, string> = {},
): Promise<TestInstance> {
  const mediaDir = await mkdtemp(join(tmpdir(), 'orven-media-'));
  const application = createOrvenApplication(
    loadConfig({
      NODE_ENV: 'test',
      ORVEN_DEPLOYMENT_MODE: 'self-hosted',
      ORVEN_PREVIEW_SECRET: PREVIEW_SECRET,
      ORVEN_MEDIA_DIR: mediaDir,
      DATABASE_URL: server.database.connectionString,
      ORVEN_PORT: '0',
      ORVEN_AUTH_MODE: 'none',
      ORVEN_COOKIE_SECURE: 'false',
      ORVEN_TRUSTED_PROXIES: '127.0.0.1,::1',
      ...env,
    }),
    { logger: createNoopLogger() },
  );
  try {
    await application.runtime.start();
  } catch (error) {
    await rm(mediaDir, { recursive: true, force: true });
    throw error;
  }
  const address = application.address();
  if (!address) throw new Error('Server did not start listening');
  return {
    application,
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    async close() {
      if (application.runtime.state === 'running') await application.runtime.stop();
      await rm(mediaDir, { recursive: true, force: true });
    },
  };
}

/** A signed-in browser: the session cookie plus the CSRF token from the session response. */
export interface Session {
  cookie: string;
  csrfToken: string;
  userId: string;
}

export interface RequestOptions {
  session?: Session | undefined;
  /** JSON body (serialized) or `FormData` (multipart). */
  body?: unknown;
  headers?: Record<string, string>;
  /** Client IP presented through the trusted proxy. Defaults to a random TEST-NET address. */
  ip?: string;
  /** Send the session's CSRF header on unsafe methods (default true). */
  csrf?: boolean;
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** A random documentation address (198.18.0.0/15), so rate-limit buckets never collide. */
export function randomIp(): string {
  return `198.${String(18 + randomInt(2))}.${String(randomInt(256))}.${String(1 + randomInt(254))}`;
}

export function request(
  server: Pick<TestServer, 'baseUrl'>,
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    'x-forwarded-for': options.ip ?? randomIp(),
    ...options.headers,
  };
  if (options.session) {
    headers.cookie = options.session.cookie;
    if (UNSAFE.has(method) && options.csrf !== false) {
      headers['x-orven-csrf'] = options.session.csrfToken;
    }
  }
  let body: FormData | string | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  return fetch(`${server.baseUrl}${path}`, { method, headers, ...(body && { body }) });
}

/** Parses a JSON body and fails with the response text when the status is unexpected. */
export async function expectJson<T>(response: Response, status: number): Promise<T> {
  const text = await response.text();
  if (response.status !== status) {
    throw new Error(`Expected HTTP ${String(status)}, got ${String(response.status)}: ${text}`);
  }
  return JSON.parse(text) as T;
}

/** The `name=value` pair of the session cookie from a `Set-Cookie` response, if any. */
export function sessionCookieOf(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .map((header) => header.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${SESSION_COOKIE}=`));
}

interface SessionBody {
  user: { id: string };
  csrfToken: string;
}

export async function sessionFrom(response: Response, status: number): Promise<Session> {
  const cookie = sessionCookieOf(response);
  const body = await expectJson<SessionBody>(response, status);
  if (!cookie) throw new Error('No session cookie was set');
  return { cookie, csrfToken: body.csrfToken, userId: body.user.id };
}

export async function login(
  server: Pick<TestServer, 'baseUrl'>,
  email: string,
  password: string,
): Promise<Session> {
  return sessionFrom(
    await request(server, 'POST', '/v1/auth/login', { body: { email, password } }),
    200,
  );
}

export const ADMIN_PASSWORD = 'correct horse battery staple 42';

export function setupBody(email: string, overrides: Record<string, unknown> = {}) {
  return {
    admin: { name: 'Maria Rossi', email, password: ADMIN_PASSWORD },
    organization: { name: 'Trattoria Group' },
    brand: { name: 'Trattoria' },
    location: {
      name: 'Berlin Mitte',
      address: { line1: 'Torstraße 1', postalCode: '10119', city: 'Berlin', countryCode: 'DE' },
    },
    defaultLocale: 'en',
    timeZone: 'Europe/Berlin',
    ...overrides,
  };
}

export interface SetupSession extends Session {
  organizationId: string;
}

/** Completes the first-run setup and returns the administrator's session. */
export async function completeSetup(
  server: Pick<TestServer, 'baseUrl'>,
  email: string,
): Promise<SetupSession> {
  const response = await request(server, 'POST', '/v1/setup', { body: setupBody(email) });
  const cookie = sessionCookieOf(response);
  const body = await expectJson<SessionBody & { memberships: { organizationId: string }[] }>(
    response,
    201,
  );
  const organizationId = body.memberships[0]?.organizationId;
  if (!cookie || !organizationId) throw new Error('Setup returned no session or organization');
  return { cookie, csrfToken: body.csrfToken, userId: body.user.id, organizationId };
}

/** A real 1×1 PNG. */
export const TINY_PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  ),
);

export function pngForm(fileName = 'pasta.png', alt = 'Fresh pasta'): FormData {
  const form = new FormData();
  form.set('file', new File([TINY_PNG], fileName, { type: 'image/png' }));
  form.set('alt', alt);
  return form;
}

export const locationBody = (name: string, openingHours: unknown[] = []) => ({
  name,
  timeZone: 'Europe/Berlin',
  address: { line1: 'Kastanienallee 7', postalCode: '10435', city: 'Berlin', countryCode: 'DE' },
  openingHours,
});

export const paragraph = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', children: [{ text }] }],
});
