import { randomUUID } from 'node:crypto';
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { extractBearerToken, type Authenticator, type UserRepository } from '@orven/auth';
import { ValidationError, toValidationIssues } from '@orven/core';
import type { GastronomyService } from '@orven/gastronomy';
import type { Logger } from '@orven/logger';
import type { RoleAssignmentRepository } from '@orven/permissions';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { createMiddleware } from 'hono/factory';
import { secureHeaders } from 'hono/secure-headers';
import type { ApiEnv } from './env.js';
import { toProblem, type Problem } from './problem.js';
import { dishRoutes } from './routes/dishes.js';
import { locationRoutes } from './routes/locations.js';
import { organizationRoutes } from './routes/organizations.js';

export const API_VERSION = '0.0.1';

export interface ApiDependencies {
  gastronomy: GastronomyService;
  authenticator: Authenticator;
  users: UserRepository;
  roleAssignments: RoleAssignmentRepository;
  logger: Logger;
  /** Readiness probe (e.g. database ping). Throws or rejects when not ready. */
  readinessCheck?: () => Promise<void>;
  /** Origins allowed to call the API from a browser. Empty = no CORS headers. */
  corsOrigins?: readonly string[];
  /** Maximum accepted request body in bytes. Defaults to 1 MiB. */
  maxBodyBytes?: number;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

function problemResponse(c: Context<ApiEnv>, problem: Problem): Response {
  const headers: Record<string, string> = { 'content-type': 'application/problem+json' };
  if (problem.status === 401) headers['www-authenticate'] = 'Bearer';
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
  summary: 'Readiness probe (checks dependencies such as the database)',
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

  app.use('*', async (c, next) => {
    const incoming = c.req.header('x-request-id');
    const requestId =
      incoming !== undefined && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
    const logger = deps.logger.child({ requestId });
    c.set('requestId', requestId);
    c.set('logger', logger);
    const started = performance.now();
    await next();
    c.header('x-request-id', requestId);
    logger.info('request completed', {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - started),
    });
  });
  app.use('*', secureHeaders());
  if (deps.corsOrigins && deps.corsOrigins.length > 0) {
    app.use(
      '*',
      cors({
        origin: [...deps.corsOrigins],
        allowHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
        allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
        exposeHeaders: ['X-Request-Id'],
        maxAge: 600,
      }),
    );
  }
  app.use('*', bodyLimit({ maxSize: deps.maxBodyBytes ?? 1024 * 1024 }));

  app.onError((error, c) => {
    const { problem, expected } = toProblem(error, c.get('requestId'));
    const logger = c.get('logger');
    if (expected) logger.debug('request rejected', { code: problem.code, status: problem.status });
    else logger.error('request failed', { err: error });
    return problemResponse(c, problem);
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
    try {
      await deps.readinessCheck?.();
      return c.json({ status: 'ready' as const }, 200);
    } catch (error) {
      c.get('logger').warn('readiness check failed', { err: error });
      return c.json({ status: 'unavailable' as const }, 503);
    }
  });

  // Authentication: identity from the adapter, permissions from Orven's own store.
  const authenticate = createMiddleware<ApiEnv>(async (c, next) => {
    const token = extractBearerToken(c.req.header('authorization'));
    const identity = await deps.authenticator.authenticate(token);
    const user = await deps.users.upsertFromIdentity(identity);
    const assignments = await deps.roleAssignments.listForUser(user.id);
    c.set('actor', { userId: user.id, assignments });
    c.set('logger', c.get('logger').child({ userId: user.id }));
    await next();
  });

  const v1 = new OpenAPIHono<ApiEnv>({ defaultHook: app.defaultHook });
  v1.use('*', authenticate);
  v1.route('/', organizationRoutes(deps.gastronomy));
  v1.route('/', locationRoutes(deps.gastronomy));
  v1.route('/', dishRoutes(deps.gastronomy));
  app.route('/v1', v1);

  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description:
      'Access token from the configured identity provider (OIDC) or a local development token.',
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
