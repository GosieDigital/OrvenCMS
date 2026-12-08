import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { API_VERSION, createApi } from '@orven/api';
import {
  createLocalJwtAuthenticator,
  createOidcAuthenticator,
  type Authenticator,
} from '@orven/auth';
import { createEventBus, createRuntime, type OrvenModule, type OrvenRuntime } from '@orven/core';
import {
  createDatabase,
  createDatabaseModule,
  createPostgresRepositories,
  migrateToLatest,
  type DatabaseHandle,
} from '@orven/database';
import {
  createGastronomyService,
  type GastronomyEvents,
  type GastronomyService,
} from '@orven/gastronomy';
import { createLogger, type Logger } from '@orven/logger';
import { createPluginModules, type OrvenPlugin } from '@orven/plugins';
import type { AuthConfig, ServerConfig } from './config.js';

export const ORVEN_VERSION = API_VERSION;

export interface OrvenApplication {
  runtime: OrvenRuntime;
  database: DatabaseHandle;
  gastronomy: GastronomyService;
  logger: Logger;
  /** Fetch handler; usable without opening a port (tests, serverless adapters). */
  fetch: (request: Request) => Response | Promise<Response>;
  /** Address the HTTP server listens on once the runtime has started. */
  address(): AddressInfo | null;
}

export interface CreateApplicationOptions {
  logger?: Logger;
  plugins?: readonly OrvenPlugin<GastronomyEvents>[];
  /** Skip opening an HTTP port (the fetch handler still works). */
  listen?: boolean;
}

function createAuthenticator(auth: AuthConfig): Authenticator {
  return auth.mode === 'oidc'
    ? createOidcAuthenticator({
        issuer: auth.issuer,
        audience: auth.audience,
        ...(auth.jwksUri === undefined ? {} : { jwksUri: auth.jwksUri }),
      })
    : createLocalJwtAuthenticator(auth);
}

/**
 * Composition root of the modular monolith: wires configuration, database,
 * domain services, plugins and the HTTP API into one runtime.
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
  });
  const repositories = createPostgresRepositories(database.db);
  const events = createEventBus<GastronomyEvents>({ logger });
  const gastronomy = createGastronomyService({ repositories: repositories.gastronomy, events });

  const api = createApi({
    gastronomy,
    authenticator: createAuthenticator(config.auth),
    users: repositories.users,
    roleAssignments: repositories.roleAssignments,
    logger: logger.child({ component: 'http' }),
    readinessCheck: () => database.ping(),
    corsOrigins: config.corsOrigins,
  });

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
  });

  let server: ReturnType<typeof serve> | undefined;
  const httpModule: OrvenModule = {
    name: 'http',
    dependsOn: ['database', 'migrations', ...plugins.map((plugin) => plugin.name)],
    async start(context) {
      if (options.listen === false) return;
      await new Promise<void>((resolve, reject) => {
        server = serve({ fetch: api.fetch, port: config.port, hostname: config.host }, (info) => {
          context.logger.info('HTTP server listening', {
            url: `http://${info.address}:${info.port}`,
          });
          resolve();
        });
        server.once('error', reject);
      });
    },
    async stop() {
      const current = server;
      if (!current) return;
      await new Promise<void>((resolve, reject) => {
        current.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    },
  };

  const runtime = createRuntime({
    logger,
    modules: [createDatabaseModule(database), migrationModule, ...plugins, httpModule],
  });

  return {
    runtime,
    database,
    gastronomy,
    logger,
    fetch: (request) => api.fetch(request),
    address: () => {
      const address = server?.address();
      return address !== null && typeof address === 'object' ? address : null;
    },
  };
}
