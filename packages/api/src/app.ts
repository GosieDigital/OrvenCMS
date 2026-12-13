import { randomUUID } from 'node:crypto';
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { AccountsService } from '@orven/accounts';
import {
  extractBearerToken,
  safeEqual,
  type Authenticator,
  type UserRepository,
} from '@orven/auth';
import type { ContentService } from '@orven/content';
import {
  AuthenticationError,
  ForbiddenError,
  OrvenError,
  RateLimitError,
  ServiceUnavailableError,
  ValidationError,
  toValidationIssues,
  type RateLimitStore,
} from '@orven/core';
import type { GastronomyService } from '@orven/gastronomy';
import type { Logger } from '@orven/logger';
import { createAuthorizationSubject } from '@orven/permissions';
import type {
  AuthContext,
  PlatformGrantRepository,
  RoleAssignmentRepository,
} from '@orven/permissions';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { ApiEnv } from './env.js';
import { toProblem, type Problem } from './problem.js';
import { publicAuthRoutes, sessionRoutes, type AuthRouteOptions } from './routes/auth.js';
import { contentRoutes } from './routes/content.js';
import { dishRoutes } from './routes/dishes.js';
import { locationRoutes } from './routes/locations.js';
import { memberRoutes } from './routes/members.js';
import { organizationRoutes } from './routes/organizations.js';
import { publicRoutes } from './routes/public.js';
import {
  BRAND_HEADER,
  CSRF_HEADER,
  LOCATION_HEADER,
  DEVICE_COOKIE,
  SECURE_DEVICE_COOKIE,
  SECURE_SESSION_COOKIE,
  SESSION_COOKIE,
  createRateLimiter,
  type RateLimitEvent,
} from './security.js';

export const API_VERSION = '0.1.0';

export interface ApiDependencies {
  gastronomy: GastronomyService;
  content: ContentService;
  accounts: AccountsService;
  /**
   * Bearer-token authenticator (OIDC or local development JWT). Optional in
   * self-hosted mode (sessions only); required in cloud mode.
   */
  authenticator?: Authenticator | undefined;
  users: UserRepository;
  roleAssignments: RoleAssignmentRepository;
  /**
   * Classifies infrastructure errors that mean "temporarily unavailable"
   * (answered with 503 and Retry-After), e.g. `isDatabaseUnavailableError`.
   */
  isUnavailableError?: (error: unknown) => boolean;
  /** Explicit platform grants (ADR 0014), loaded into every authenticated actor. */
  platformGrants: PlatformGrantRepository;
  logger: Logger;
  /** Secret (>= 32 chars) for preview tokens. */
  previewSecret: string;
  previewTtlSeconds?: number;
  /** Public base URL of this server, used for preview links. */
  publicUrl?: string;
  /** `Secure` session cookies (HTTPS). Disable only for local HTTP development. */
  secureCookies?: boolean;
  /** Reads uploaded media for `/media/*`. Omit when media is served elsewhere (CDN, S3). */
  mediaFiles?: { get(key: string): Promise<{ data: Uint8Array; contentType: string } | null> };
  /** Client IP for rate limiting (the server decides whether proxies are trusted). */
  clientIp?: (c: Context<ApiEnv>) => string;
  /** Readiness probe (e.g. database ping, pending migrations). Throws when not ready. */
  readinessCheck?: () => Promise<void>;
  /** Origins allowed to call the API from a browser with bearer tokens. Empty = no CORS. */
  corsOrigins?: readonly string[];
  /** Maximum accepted JSON request body in bytes. Defaults to 1 MiB. */
  maxBodyBytes?: number;
  /** Maximum media upload size in bytes. Defaults to 10 MiB (+ multipart overhead). */
  maxUploadBytes?: number;
  rateLimits?: {
    login?: { limit: number; windowMs: number };
    setup?: { limit: number; windowMs: number };
  };
  /**
   * Shared counter store for the login, setup and password-change limits
   * (D10). Omit for an in-memory store per process (development and tests).
   */
  rateLimitStore?: RateLimitStore;
  /** Monitoring hook for refused hits and store failures (D10). */
  onRateLimitEvent?: (event: RateLimitEvent) => void;
}

/** Default sign-in limits. Login and setup windows share one store but never a key. */
export const DEFAULT_RATE_LIMITS = {
  login: { limit: 10, windowMs: 15 * 60_000 },
  setup: { limit: 10, windowMs: 60 * 60_000 },
} as const;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const MEDIA_UPLOAD_PATH = /^\/v1\/organizations\/[^/]+\/media$/;

function problemResponse(c: Context<ApiEnv>, problem: Problem, retryAfter?: number): Response {
  const headers: Record<string, string> = { 'content-type': 'application/problem+json' };
  if (problem.status === 401) headers['www-authenticate'] = 'Bearer';
  if (retryAfter !== undefined) headers['retry-after'] = String(retryAfter);
  return c.body(JSON.stringify(problem), problem.status as 400, headers);
}

const healthRoute = createRoute({
  method: 'get',
  path: '/health',
  tags: ['System'],
  summary: 'Liveness probe',
  responses: {
    200: {
      description: 'The process is alive',
      content: { 'application/json': { schema: z.object({ status: z.literal('ok') }) } },
    },
  },
});

const readyRoute = createRoute({
  method: 'get',
  path: '/health/ready',
  tags: ['System'],
  summary: 'Readiness probe (database reachable, no pending migrations)',
  responses: {
    200: {
      description: 'Ready to serve traffic',
      content: { 'application/json': { schema: z.object({ status: z.literal('ready') }) } },
    },
    503: {
      description: 'A dependency is unavailable',
      content: { 'application/json': { schema: z.object({ status: z.literal('unavailable') }) } },
    },
  },
});

/** Builds the OrvenCMS REST API as a framework-independent Fetch API handler. */
export function createApi(deps: ApiDependencies): OpenAPIHono<ApiEnv> {
  const app = new OpenAPIHono<ApiEnv>({
    // Validation failures of params/query/body become problem documents.
    defaultHook: (result) => {
      if (!result.success) {
        throw new ValidationError(
          'The request is invalid',
          toValidationIssues(result.error.issues),
        );
      }
      return undefined;
    },
  });
  const secureCookies = deps.secureCookies ?? true;
  const cookieName = secureCookies ? SECURE_SESSION_COOKIE : SESSION_COOKIE;
  const clientIp = deps.clientIp ?? (() => 'unknown');
  const limiterOptions = {
    ...(deps.rateLimitStore && { store: deps.rateLimitStore }),
    ...(deps.onRateLimitEvent && { onEvent: deps.onRateLimitEvent }),
  };
  const authOptions: AuthRouteOptions = {
    accounts: deps.accounts,
    roleAssignments: deps.roleAssignments,
    cookieName,
    deviceCookieName: secureCookies ? SECURE_DEVICE_COOKIE : DEVICE_COOKIE,
    secureCookies,
    clientIp,
    loginLimiter: createRateLimiter({
      ...(deps.rateLimits?.login ?? DEFAULT_RATE_LIMITS.login),
      ...limiterOptions,
    }),
    setupLimiter: createRateLimiter({
      ...(deps.rateLimits?.setup ?? DEFAULT_RATE_LIMITS.setup),
      ...limiterOptions,
    }),
  };

  app.use('*', async (c, next) => {
    const incoming = c.req.header('x-request-id');
    const requestId =
      incoming !== undefined && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
    const logger = deps.logger.child({ requestId });
    c.set('requestId', requestId);
    c.set('logger', logger);
    c.set('session', undefined);
    c.set('tenant', undefined);
    const started = performance.now();
    await next();
    c.header('x-request-id', requestId);
    // Never log query strings: preview tokens travel in them.
    logger.info('request completed', {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - started),
    });
  });
  // Security headers are set after the handler and overwrite whatever it set, so
  // handlers cannot weaken them. Media files are public by URL (see
  // docs/development/media-security.md) and meant to be embedded by sites on other
  // origins, so only `/media/*` allows cross-origin embedding; every other header
  // is identical.
  const defaultSecurityHeaders: MiddlewareHandler<ApiEnv> = secureHeaders();
  const mediaSecurityHeaders: MiddlewareHandler<ApiEnv> = secureHeaders({
    crossOriginResourcePolicy: 'cross-origin',
  });
  const selectSecurityHeaders: MiddlewareHandler<ApiEnv> = (c, next) =>
    (c.req.method === 'GET' || c.req.method === 'HEAD') && c.req.path.startsWith('/media/')
      ? mediaSecurityHeaders(c, next)
      : defaultSecurityHeaders(c, next);
  app.use('*', selectSecurityHeaders);
  if (deps.corsOrigins && deps.corsOrigins.length > 0) {
    app.use(
      '*',
      cors({
        origin: [...deps.corsOrigins],
        allowHeaders: [
          'Authorization',
          'Content-Type',
          'X-Request-Id',
          'If-Match',
          BRAND_HEADER,
          LOCATION_HEADER,
        ],
        allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
        exposeHeaders: ['X-Request-Id', 'Retry-After', 'ETag'],
        // Cookie sessions are same-origin only; cross-origin callers use bearer tokens.
        credentials: false,
        maxAge: 600,
      }),
    );
  }
  const jsonLimit: MiddlewareHandler<ApiEnv> = bodyLimit({
    maxSize: deps.maxBodyBytes ?? 1024 * 1024,
  });
  const uploadLimit: MiddlewareHandler<ApiEnv> = bodyLimit({
    maxSize: (deps.maxUploadBytes ?? 10 * 1024 * 1024) + 64 * 1024,
  });
  const selectBodyLimit: MiddlewareHandler<ApiEnv> = (c, next) =>
    c.req.method === 'POST' && MEDIA_UPLOAD_PATH.test(c.req.path)
      ? uploadLimit(c, next)
      : jsonLimit(c, next);
  app.use('*', selectBodyLimit);

  app.onError((thrown, c) => {
    // Infrastructure outages (e.g. the database is unreachable) become a
    // retryable 503 instead of an opaque 500. They are still logged as errors.
    const error =
      !(thrown instanceof OrvenError) && deps.isUnavailableError?.(thrown) === true
        ? new ServiceUnavailableError(undefined, { cause: thrown })
        : thrown;
    const { problem, expected } = toProblem(error, c.get('requestId'));
    const logger = c.get('logger');
    if (expected) logger.debug('request rejected', { code: problem.code, status: problem.status });
    else logger.error('request failed', { err: thrown, code: problem.code });
    return problemResponse(
      c,
      problem,
      error instanceof RateLimitError || error instanceof ServiceUnavailableError
        ? error.retryAfterSeconds
        : undefined,
    );
  });

  app.notFound((c) =>
    problemResponse(c, {
      type: 'urn:orven:problem:not_found',
      title: 'Not Found',
      status: 404,
      detail: `No route for ${c.req.method} ${c.req.path}`,
      code: 'not_found',
      requestId: c.get('requestId'),
    }),
  );

  app.openapi(healthRoute, (c) => c.json({ status: 'ok' as const }, 200));
  app.openapi(readyRoute, async (c) => {
    c.header('cache-control', 'no-store');
    try {
      await deps.readinessCheck?.();
      return c.json({ status: 'ready' as const }, 200);
    } catch (error) {
      c.get('logger').warn('readiness check failed', { err: error });
      return c.json({ status: 'unavailable' as const }, 503);
    }
  });

  /**
   * Authentication: a bearer token (OIDC / cloud IdP / local dev JWT) or a
   * session cookie. Cookie-authenticated unsafe requests must carry the
   * session's CSRF token. Permissions always come from Orven's own store.
   */
  const authenticate: MiddlewareHandler<ApiEnv> = async (c, next) => {
    const authorization = c.req.header('authorization');
    if (authorization !== undefined) {
      if (!deps.authenticator) throw new AuthenticationError('Bearer tokens are not enabled');
      const identity = await deps.authenticator.authenticate(extractBearerToken(authorization));
      const user = await deps.users.upsertFromIdentity(identity);
      const auth: AuthContext = {
        method: deps.accounts.deploymentMode === 'cloud' ? 'cloud' : 'bearer',
        issuer: identity.issuer,
      };
      c.set('auth', auth);
      c.set(
        'actor',
        // Deep-frozen copy of server-side data only (SEC-06).
        createAuthorizationSubject({
          userId: user.id,
          assignments: await deps.roleAssignments.listForUser(user.id),
          platformPermissions: await deps.platformGrants.listForUser(user.id),
        }),
      );
      c.set('logger', c.get('logger').child({ userId: user.id }));
      return next();
    }
    const token = getCookie(c, cookieName);
    if (token === undefined) throw new AuthenticationError();
    const session = await deps.accounts.sessions.authenticate(token);
    if (UNSAFE_METHODS.has(c.req.method)) {
      const csrf = c.req.header(CSRF_HEADER) ?? '';
      if (!safeEqual(csrf, session.session.csrfToken)) {
        throw new ForbiddenError('Missing or invalid CSRF token');
      }
    }
    c.set('session', session);
    c.set('auth', { method: 'session', sessionId: session.session.id });
    c.set(
      'actor',
      // Deep-frozen copy of server-side data only (SEC-06).
      createAuthorizationSubject({
        userId: session.user.id,
        assignments: await deps.roleAssignments.listForUser(session.user.id),
        platformPermissions: await deps.platformGrants.listForUser(session.user.id),
      }),
    );
    c.set('logger', c.get('logger').child({ userId: session.user.id }));
    return next();
  };

  /**
   * Tenant resolution for every organization route: membership is checked
   * against the caller's server-side role assignments, and an optional active
   * brand/location (headers) is verified against the database. Route handlers
   * only ever see the resulting `TenantContext`.
   */
  const resolveTenant: MiddlewareHandler<ApiEnv> = async (c, next) => {
    const organizationId = c.req.param('organizationId') ?? '';
    const brandId = c.req.header(BRAND_HEADER) ?? undefined;
    const locationId = c.req.header(LOCATION_HEADER) ?? undefined;
    const tenant = await deps.gastronomy.tenancy.resolve(c.get('actor'), organizationId, {
      auth: c.get('auth'),
      brandId,
      locationId,
    });
    c.set('tenant', tenant);
    return next();
  };

  // Public: setup status, setup, login, delivery, preview.
  const open = new OpenAPIHono<ApiEnv>({ defaultHook: app.defaultHook });
  open.route('/', publicAuthRoutes(authOptions));
  app.route('/v1', open);
  app.route(
    '/',
    publicRoutes({
      content: deps.content,
      gastronomy: deps.gastronomy,
      roleAssignments: deps.roleAssignments,
      previewSecret: deps.previewSecret,
    }),
  );

  const v1 = new OpenAPIHono<ApiEnv>({ defaultHook: app.defaultHook });
  v1.use('*', authenticate);
  v1.use('/organizations/:organizationId', resolveTenant);
  v1.use('/organizations/:organizationId/*', resolveTenant);
  v1.route('/', sessionRoutes(authOptions));
  v1.route('/', organizationRoutes(deps.gastronomy));
  v1.route('/', locationRoutes(deps.gastronomy));
  v1.route('/', dishRoutes(deps.gastronomy));
  v1.route('/', memberRoutes(deps.accounts, deps.gastronomy));
  v1.route(
    '/',
    contentRoutes({
      content: deps.content,
      previewSecret: deps.previewSecret,
      previewTtlSeconds: deps.previewTtlSeconds ?? 15 * 60,
      publicUrl: deps.publicUrl ?? '',
    }),
  );
  app.route('/v1', v1);

  if (deps.mediaFiles) {
    const files = deps.mediaFiles;
    app.get('/media/*', async (c) => {
      // The public path is the storage key itself: /media/<organization>/<asset>.<ext>.
      let key: string;
      try {
        key = decodeURIComponent(c.req.path.slice(1));
      } catch {
        return c.notFound(); // malformed percent-encoding, e.g. /media/%E0
      }
      if (!/^media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z]{3,4}$/.test(key)) {
        return c.notFound();
      }
      const file = await files.get(key);
      if (!file) return c.notFound();
      return c.body(file.data as Uint8Array<ArrayBuffer>, 200, {
        'content-type': file.contentType,
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        // Cross-Origin-Resource-Policy comes from the media security headers above.
      });
    });
  }

  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'Access token from the configured identity provider (OIDC / cloud IdP).',
  });
  app.openAPIRegistry.registerComponent('securitySchemes', 'sessionCookie', {
    type: 'apiKey',
    in: 'cookie',
    name: SECURE_SESSION_COOKIE,
    description: `Session cookie from POST /v1/auth/login (self-hosted). Named "${SESSION_COOKIE}" when secure cookies are disabled for local HTTP development. Unsafe requests must send the X-Orven-CSRF header.`,
  });
  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'OrvenCMS API',
      version: API_VERSION,
      description: 'API-first headless CMS for the hospitality industry.',
      license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    },
  });

  return app;
}
