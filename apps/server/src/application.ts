import { hkdfSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { createAccountsService, type AccountsService } from '@orven/accounts';
import { API_VERSION, createApi, type RateLimitEvent } from '@orven/api';
import {
  createLocalJwtAuthenticator,
  createOidcAuthenticator,
  type Authenticator,
} from '@orven/auth';
import {
  coreContentModule,
  createContentReferenceResolvers,
  createContentService,
  createSchemaRegistry,
  type ContentModule,
  type ContentService,
  type MediaStore,
} from '@orven/content';
import { createEventBus, createRuntime, type OrvenModule, type OrvenRuntime } from '@orven/core';
import {
  createDatabase,
  isDatabaseUnavailableError,
  createPostgresRateLimitStore,
  createDatabaseModule,
  createPostgresRepositories,
  migrateToLatest,
  migrationStatus,
  type DatabaseHandle,
} from '@orven/database';
import {
  createGastronomyReferenceResolvers,
  createGastronomyScopeResolver,
  createGastronomyScopeWriteGuard,
  createGastronomyService,
  gastronomyContentModule,
  type GastronomyEvents,
  type GastronomyService,
} from '@orven/gastronomy';
import { createLogger, type Logger } from '@orven/logger';
import { collectPluginContentModules, createPluginModules, type OrvenPlugin } from '@orven/plugins';
import { createLocalStorage, type StorageAdapter } from '@orven/storage';
import { createAdminStaticHandler } from './admin-static.js';
import type { AuthConfig, ServerConfig } from './config.js';

export const ORVEN_VERSION = API_VERSION;
export const ADMIN_BASE_PATH = '/admin';
const SESSION_PURGE_INTERVAL_MS = 15 * 60 * 1000;

export interface OrvenApplication {
  runtime: OrvenRuntime;
  database: DatabaseHandle;
  gastronomy: GastronomyService;
  content: ContentService;
  accounts: AccountsService;
  logger: Logger;
  /** Fetch handler; usable without opening a port (tests, serverless adapters). */
  fetch: (request: Request, env?: unknown) => Response | Promise<Response>;
  /** Address the HTTP server listens on once the runtime has started. */
  address(): AddressInfo | null;
}

export interface CreateApplicationOptions {
  logger?: Logger;
  plugins?: readonly OrvenPlugin<GastronomyEvents>[];
  /** Operator configuration per plugin id. */
  pluginConfig?: Readonly<Record<string, unknown>>;
  /** Additional content modules (besides core, gastronomy and plugin modules). */
  contentModules?: readonly ContentModule[];
  /** Media storage; defaults to the local file system adapter at `config.media.dir`. */
  storage?: StorageAdapter;
  /** Skip opening an HTTP port (the fetch handler still works). */
  listen?: boolean;
}

function createAuthenticator(auth: AuthConfig): Authenticator | undefined {
  if (auth.mode === 'none') return undefined;
  return auth.mode === 'oidc'
    ? createOidcAuthenticator({
        issuer: auth.issuer,
        audience: auth.audience,
        ...(auth.jwksUri === undefined ? {} : { jwksUri: auth.jwksUri }),
      })
    : createLocalJwtAuthenticator(auth);
}

function createMediaStore(storage: StorageAdapter, publicUrl: string): MediaStore {
  return {
    async put(key, data, contentType) {
      await storage.put(key, data, { contentType });
    },
    async get(key) {
      return (await storage.get(key))?.data ?? null;
    },
    delete: (key) => storage.delete(key),
    // Storage keys start with "media/" and are served under the same path.
    url: (key) => `${publicUrl}/${key}`,
  };
}

/**
 * Client IP for rate limiting. Without a trusted proxy the socket address is
 * used; behind one reverse proxy, the right-most `X-Forwarded-For` entry (the
 * one appended by that proxy) – never the client-controlled left-most entry.
 */
function clientIpResolver(trustProxy: boolean) {
  return (c: Parameters<typeof getConnInfo>[0]): string => {
    if (trustProxy) {
      const forwarded = c.req.header('x-forwarded-for');
      const last = forwarded?.split(',').at(-1)?.trim();
      if (last) return last;
    }
    try {
      return getConnInfo(c).remote.address ?? 'unknown';
    } catch {
      // Not running on the Node.js adapter (e.g. `app.fetch` in tests).
      return 'unknown';
    }
  };
}

/**
 * Composition root of the modular monolith: wires configuration, database,
 * domain services, the content schema registry, plugins and the HTTP API into
 * one runtime.
 */
export function createOrvenApplication(
  config: ServerConfig,
  options: CreateApplicationOptions = {},
): OrvenApplication {
  const logger =
    options.logger ?? createLogger({ level: config.logLevel, bindings: { service: 'orvencms' } });
  const database = createDatabase({
    connectionString: config.database.url,
    poolMax: config.database.poolMax,
    connectionTimeoutMs: config.database.connectTimeoutMs,
    idleTimeoutMs: config.database.idleTimeoutMs,
    statementTimeoutMs: config.database.statementTimeoutMs,
    lockTimeoutMs: config.database.lockTimeoutMs,
    idleInTransactionTimeoutMs: config.database.idleInTransactionTimeoutMs,
    // A terminated idle connection (database restart, failover, admin
    // action) is discarded and replaced on demand; it must not end the process.
    onConnectionError: (error) => {
      logger.warn('Database connection lost; it will be replaced', { err: error });
    },
  });
  const repositories = createPostgresRepositories(database.db);
  const events = createEventBus<GastronomyEvents>({ logger });
  const gastronomy = createGastronomyService({ repositories: repositories.gastronomy, events });

  // The schema registry is assembled once, on the server, and sealed: clients
  // cannot define or change schemas at runtime.
  const registryBuilder = createSchemaRegistry()
    .use(coreContentModule)
    .use(gastronomyContentModule);
  for (const module of [
    ...collectPluginContentModules(options.plugins ?? []),
    ...(options.contentModules ?? []),
  ]) {
    registryBuilder.use(module);
  }
  const registry = registryBuilder.seal();

  const storage = options.storage ?? createLocalStorage({ rootDir: config.media.dir });
  const media = {
    repository: repositories.media,
    store: createMediaStore(storage, config.publicUrl ?? ''),
  };
  const content = createContentService({
    registry,
    entries: repositories.contentEntries,
    media,
    resolvers: [
      ...createGastronomyReferenceResolvers(repositories.gastronomy),
      ...createContentReferenceResolvers({ entries: repositories.contentEntries, media }),
    ],
    resolveScope: createGastronomyScopeResolver(repositories.gastronomy),
    assertScopeWritable: createGastronomyScopeWriteGuard(repositories.gastronomy),
  });

  const accounts = createAccountsService({
    deploymentMode: config.deploymentMode,
    accounts: repositories.accounts,
    sessions: repositories.sessions,
    roleAssignments: repositories.roleAssignments,
    platformGrants: repositories.platformGrants,
    setupToken: config.setupToken,
    requireSetupToken: config.environment === 'production',
    sessionPolicy: {
      idleTimeoutMs: config.sessions.idleTimeoutMs,
      absoluteTimeoutMs: config.sessions.absoluteTimeoutMs,
    },
  });

  // D10: sign-in limits are counted in PostgreSQL, shared by every instance.
  // A store failure fails the attempt closed (503); see ADR 0019.
  // Stored keys are HMACs under a key derived from the preview secret (always required), with
  // its own label, so a database dump alone cannot reverse them. Rotating that secret only
  // resets the counters.
  const rateLimitStore =
    config.rateLimit.store === 'postgres'
      ? createPostgresRateLimitStore(database.db, {
          keySecret: new Uint8Array(
            hkdfSync('sha256', config.preview.secret, '', 'orven/rate-limit-keys/v1', 32),
          ),
        })
      : undefined;
  const rateLimitLogger = logger.child({ component: 'rate-limit' });
  const onRateLimitEvent = (event: RateLimitEvent) => {
    if (event.type === 'limited') {
      rateLimitLogger.warn('Rate limit exceeded', {
        keyClass: event.keyClass,
        retryAfterSeconds: event.retryAfterSeconds,
      });
    } else {
      rateLimitLogger.error('Rate limit store failed', {
        keyClass: event.keyClass,
        operation: event.operation,
        err: event.error,
      });
    }
  };

  // Ready = database reachable AND every known migration applied. A failed
  // or missing migration therefore keeps the instance out of rotation.
  const readinessCheck = async () => {
    await database.ping();
    const pending = (await migrationStatus(database.db)).filter(
      (migration) => migration.executedAt === undefined,
    );
    if (pending.length > 0) {
      throw new Error(
        `Pending migrations: ${pending.map((migration) => migration.name).join(', ')}`,
      );
    }
  };

  const api = createApi({
    gastronomy,
    content,
    accounts,
    authenticator: createAuthenticator(config.auth),
    users: repositories.users,
    roleAssignments: repositories.roleAssignments,
    platformGrants: repositories.platformGrants,
    isUnavailableError: isDatabaseUnavailableError,
    logger: logger.child({ component: 'http' }),
    previewSecret: config.preview.secret,
    previewTtlSeconds: config.preview.ttlSeconds,
    ...(config.publicUrl !== undefined && { publicUrl: config.publicUrl }),
    secureCookies: config.sessions.secureCookies,
    mediaFiles: {
      get: async (key) => {
        const file = await storage.get(key);
        return file ? { data: file.data, contentType: file.contentType } : null;
      },
    },
    clientIp: clientIpResolver(config.trustProxy),
    readinessCheck,
    corsOrigins: config.corsOrigins,
    ...(rateLimitStore && { rateLimitStore }),
    onRateLimitEvent,
  });

  const admin = config.adminDir
    ? createAdminStaticHandler({ rootDir: config.adminDir, basePath: ADMIN_BASE_PATH })
    : undefined;

  const fetch = (request: Request, env?: unknown): Response | Promise<Response> => {
    if (admin) {
      const { pathname } = new URL(request.url);
      if (pathname === '/') {
        return new Response(null, { status: 302, headers: { location: `${ADMIN_BASE_PATH}/` } });
      }
      if (admin.matches(pathname)) return admin.handle(request);
    }
    return api.fetch(request, env);
  };

  const migrationModule: OrvenModule = {
    name: 'migrations',
    dependsOn: ['database'],
    async start(context) {
      if (!config.autoMigrate) return;
      const applied = await migrateToLatest(database.db);
      context.logger.info('Database migrations applied', { applied });
    },
  };

  const plugins = createPluginModules(options.plugins ?? [], {
    orvenVersion: ORVEN_VERSION,
    logger,
    events,
    ...(options.pluginConfig && { config: options.pluginConfig }),
  });

  let purgeTimer: NodeJS.Timeout | undefined;
  const sessionModule: OrvenModule = {
    name: 'session-maintenance',
    dependsOn: ['database', 'migrations'],
    start(context) {
      const purgeSessions = config.deploymentMode === 'self-hosted';
      if (!purgeSessions && !rateLimitStore) return;
      const purge = () => {
        if (purgeSessions) {
          accounts.sessions.purgeExpired().then(
            (count) => {
              if (count > 0) context.logger.debug('Expired sessions removed', { count });
            },
            (error: unknown) => context.logger.warn('Session purge failed', { err: error }),
          );
        }
        rateLimitStore?.prune().then(
          (count) => {
            if (count > 0) context.logger.debug('Ended rate-limit windows removed', { count });
          },
          (error: unknown) => context.logger.warn('Rate-limit prune failed', { err: error }),
        );
      };
      purgeTimer = setInterval(purge, SESSION_PURGE_INTERVAL_MS);
      purgeTimer.unref();
    },
    stop() {
      if (purgeTimer) clearInterval(purgeTimer);
    },
  };

  let server: ReturnType<typeof serve> | undefined;
  const httpModule: OrvenModule = {
    name: 'http',
    dependsOn: ['database', 'migrations', ...plugins.map((plugin) => plugin.name)],
    async start(context) {
      if (options.listen === false) return;
      await new Promise<void>((resolve, reject) => {
        server = serve({ fetch, port: config.port, hostname: config.host }, (info) => {
          context.logger.info('HTTP server listening', {
            url: `http://${info.address}:${info.port}`,
            deploymentMode: config.deploymentMode,
            admin: admin ? ADMIN_BASE_PATH : null,
          });
          resolve();
        });
        server.once('error', reject);
      });
    },
    async stop() {
      const current = server;
      if (!current) return;
      // Stop accepting connections, let in-flight requests finish, then close
      // idle keep-alive sockets so shutdown is not held up by them.
      await new Promise<void>((resolve, reject) => {
        current.close((error) => {
          if (error) reject(error);
          else resolve();
        });
        if ('closeIdleConnections' in current) current.closeIdleConnections();
      });
    },
  };

  const runtime = createRuntime({
    logger,
    modules: [
      createDatabaseModule(database, {
        startupRetry: { attempts: config.database.startupAttempts },
      }),
      migrationModule,
      sessionModule,
      ...plugins,
      httpModule,
    ],
  });

  return {
    runtime,
    database,
    gastronomy,
    content,
    accounts,
    logger,
    fetch,
    address: () => {
      const address = server?.address();
      return address !== null && typeof address === 'object' ? address : null;
    },
  };
}
