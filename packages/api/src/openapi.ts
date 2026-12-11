import type { OpenAPIHono } from '@hono/zod-openapi';
import { createNoopLogger } from '@orven/logger';
import { API_VERSION, createApi } from './app.js';

function unavailable(): never {
  throw new Error('Dependencies are not available while generating the OpenAPI document');
}

/**
 * Produces the OpenAPI 3.1 document without a running database or identity
 * provider. Used by the docs app and the contract snapshot test.
 */
export type OpenApiDocument = ReturnType<OpenAPIHono['getOpenAPI31Document']>;

export function generateOpenApiDocument(): OpenApiDocument {
  const app = createApi({
    gastronomy: new Proxy({} as never, { get: unavailable }),
    content: new Proxy({} as never, { get: unavailable }),
    accounts: new Proxy({} as never, { get: unavailable }),
    authenticator: { kind: 'none', authenticate: unavailable },
    users: new Proxy({} as never, { get: unavailable }),
    roleAssignments: new Proxy({} as never, { get: unavailable }),
    platformGrants: new Proxy({} as never, { get: unavailable }),
    logger: createNoopLogger(),
    previewSecret: 'openapi-generation-only-not-a-secret',
    mediaFiles: new Proxy({} as never, { get: unavailable }),
  });
  return app.getOpenAPI31Document({
    openapi: '3.1.0',
    info: {
      title: 'OrvenCMS API',
      version: API_VERSION,
      description: 'API-first headless CMS for the hospitality industry.',
      license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    },
  });
}
