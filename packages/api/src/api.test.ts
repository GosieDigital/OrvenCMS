import { describe, expect, it } from 'vitest';
import {
  createLocalJwtAuthenticator,
  signLocalToken,
  type OrvenUser,
  type UserRepository,
} from '@orven/auth';
import { generateId, organizationScope } from '@orven/core';
import { createGastronomyService, type DishDto, type OrganizationDto } from '@orven/gastronomy';
import { createInMemoryGastronomyRepositories } from '@orven/gastronomy/testing';
import { createNoopLogger } from '@orven/logger';
import type { RoleAssignment, RoleAssignmentRepository } from '@orven/permissions';
import { createApi, generateOpenApiDocument, type Problem } from './index.js';

const auth = {
  secret: 'api-test-secret-with-at-least-32-chars!',
  issuer: 'orven-local',
  audience: 'orven-api',
};

function setup(options: { readinessCheck?: () => Promise<void> } = {}) {
  const store = createInMemoryGastronomyRepositories();
  const users = new Map<string, OrvenUser>();
  const extraAssignments: RoleAssignment[] = [];
  const userRepository: UserRepository = {
    upsertFromIdentity: (identity) => {
      const key = `${identity.issuer}|${identity.subject}`;
      const existing = users.get(key);
      if (existing) return Promise.resolve(existing);
      const user: OrvenUser = {
        id: generateId(),
        issuer: identity.issuer,
        subject: identity.subject,
        email: identity.email ?? null,
        displayName: identity.name ?? null,
      };
      users.set(key, user);
      return Promise.resolve(user);
    },
  };
  const roleAssignments: RoleAssignmentRepository = {
    listForUser: (userId) =>
      Promise.resolve([
        ...store.ownerGrants
          .filter((grant) => grant.userId === userId)
          .map((grant): RoleAssignment => ({
            id: generateId(),
            userId,
            role: 'owner',
            scope: organizationScope(grant.organizationId),
          })),
        ...extraAssignments.filter((assignment) => assignment.userId === userId),
      ]),
    assign: () => Promise.reject(new Error('not used')),
  };
  const app = createApi({
    gastronomy: createGastronomyService({ repositories: store }),
    authenticator: createLocalJwtAuthenticator(auth),
    users: userRepository,
    roleAssignments,
    logger: createNoopLogger(),
    ...(options.readinessCheck && { readinessCheck: options.readinessCheck }),
  });

  const request = async (method: string, path: string, subject?: string, body?: unknown) => {
    const headers: Record<string, string> = {};
    if (subject !== undefined)
      headers.authorization = `Bearer ${await signLocalToken({ ...auth, subject })}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return app.request(path, {
      method,
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  };
  return { app, request };
}

const locationBody = {
  name: 'Wien Neubau',
  timeZone: 'Europe/Vienna',
  address: { line1: 'Neubaugasse 1', postalCode: '1070', city: 'Wien', countryCode: 'AT' },
};

describe('system endpoints', () => {
  it('reports liveness and readiness', async () => {
    const { request } = setup({ readinessCheck: () => Promise.reject(new Error('db down')) });
    expect((await request('GET', '/health')).status).toBe(200);
    const ready = await request('GET', '/health/ready');
    expect(ready.status).toBe(503);
  });

  it('serves an OpenAPI 3.1 document derived from the contracts', async () => {
    const { request } = setup();
    const response = await request('GET', '/openapi.json');
    const document = (await response.json()) as {
      openapi: string;
      paths: Record<string, unknown>;
      components: { schemas: Record<string, unknown> };
    };
    expect(document.openapi).toBe('3.1.0');
    expect(Object.keys(document.paths)).toContain(
      '/v1/organizations/{organizationId}/dishes/{dishId}',
    );
    expect(Object.keys(document.components.schemas)).toEqual(
      expect.arrayContaining(['Dish', 'Organization', 'Location', 'Problem', 'CreateDish']),
    );
    expect(generateOpenApiDocument()).toEqual(document);
  });

  it('returns problem documents for unknown routes and echoes request ids', async () => {
    const { app } = setup();
    const response = await app.request('/nope', { headers: { 'x-request-id': 'req-123' } });
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(response.headers.get('x-request-id')).toBe('req-123');
    expect(((await response.json()) as Problem).requestId).toBe('req-123');
  });
});

describe('authentication', () => {
  it('rejects missing and invalid tokens with 401', async () => {
    const { app, request } = setup();
    const missing = await request('GET', '/v1/organizations');
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe('Bearer');
    const invalid = await app.request('/v1/organizations', {
      headers: { authorization: 'Bearer abc' },
    });
    expect(invalid.status).toBe(401);
    expect(((await invalid.json()) as Problem).code).toBe('unauthenticated');
  });
});

describe('vertical slice over HTTP', () => {
  it('creates organization, brand, location and dish, then retrieves the dish', async () => {
    const { request } = setup();
    const orgResponse = await request('POST', '/v1/organizations', 'alice', {
      name: 'Kaffeehaus Gruppe',
    });
    expect(orgResponse.status).toBe(201);
    const organization = (await orgResponse.json()) as OrganizationDto;

    const brand = (await (
      await request('POST', `/v1/organizations/${organization.id}/brands`, 'alice', {
        name: 'Café Central',
      })
    ).json()) as { id: string };
    const locationResponse = await request(
      'POST',
      `/v1/organizations/${organization.id}/brands/${brand.id}/locations`,
      'alice',
      locationBody,
    );
    expect(locationResponse.status).toBe(201);

    const dishResponse = await request(
      'POST',
      `/v1/organizations/${organization.id}/dishes`,
      'alice',
      {
        brandId: brand.id,
        name: 'Sachertorte',
        allergens: ['eggs', 'gluten', 'milk'],
        dietaryTags: ['vegetarian'],
        basePrice: { amountMinor: 690, currency: 'EUR' },
      },
    );
    expect(dishResponse.status).toBe(201);
    const dish = (await dishResponse.json()) as DishDto;

    const fetched = await request(
      'GET',
      `/v1/organizations/${organization.id}/dishes/${dish.id}`,
      'alice',
    );
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toEqual(dish);
    expect(dish).toMatchObject({ slug: 'sachertorte', status: 'draft', publishedAt: null });

    const list = (await (
      await request('GET', `/v1/organizations/${organization.id}/dishes?limit=10`, 'alice')
    ).json()) as {
      data: DishDto[];
      nextCursor: string | null;
    };
    expect(list).toEqual({ data: [dish], nextCursor: null });

    const patched = await request(
      'PATCH',
      `/v1/organizations/${organization.id}/dishes/${dish.id}`,
      'alice',
      {
        status: 'published',
      },
    );
    expect(((await patched.json()) as DishDto).publishedAt).not.toBeNull();
    expect(
      (await request('DELETE', `/v1/organizations/${organization.id}/dishes/${dish.id}`, 'alice'))
        .status,
    ).toBe(204);
  });
});

describe('validation and errors', () => {
  it('returns 400 with issues for invalid bodies', async () => {
    const { request } = setup();
    const response = await request('POST', '/v1/organizations', 'alice', {
      name: '',
      defaultCurrency: 'euro',
    });
    expect(response.status).toBe(400);
    const problem = (await response.json()) as Problem;
    expect(problem.code).toBe('validation_failed');
    expect(problem.issues?.map((issue) => issue.path.join('.'))).toEqual(
      expect.arrayContaining(['name', 'defaultCurrency']),
    );
  });

  it('rejects malformed JSON, missing bodies and invalid path ids', async () => {
    const { app, request } = setup();
    const token = await signLocalToken({ ...auth, subject: 'alice' });
    const malformed = await app.request('/v1/organizations', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{"name":',
    });
    expect(malformed.status).toBe(400);
    expect((await request('POST', '/v1/organizations', 'alice')).status).toBe(400);
    expect((await request('GET', '/v1/organizations/not-a-uuid', 'alice')).status).toBe(400);
  });

  it('returns 409 for duplicate slugs', async () => {
    const { request } = setup();
    expect((await request('POST', '/v1/organizations', 'alice', { name: 'Same' })).status).toBe(
      201,
    );
    const duplicate = await request('POST', '/v1/organizations', 'bob', { name: 'Same' });
    expect(duplicate.status).toBe(409);
  });
});

describe('tenant isolation over HTTP', () => {
  it('does not let one tenant read or modify another tenant’s data', async () => {
    const { request } = setup();
    const orgA = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'A' })
    ).json()) as OrganizationDto;
    const orgB = (await (
      await request('POST', '/v1/organizations', 'bob', { name: 'B' })
    ).json()) as OrganizationDto;
    const dishB = (await (
      await request('POST', `/v1/organizations/${orgB.id}/dishes`, 'bob', { name: 'Secret' })
    ).json()) as DishDto;

    const listA = (await (await request('GET', '/v1/organizations', 'alice')).json()) as {
      data: OrganizationDto[];
    };
    expect(listA.data.map((org) => org.id)).toEqual([orgA.id]);
    for (const [method, path] of [
      ['GET', `/v1/organizations/${orgB.id}`],
      ['GET', `/v1/organizations/${orgB.id}/dishes`],
      ['GET', `/v1/organizations/${orgB.id}/dishes/${dishB.id}`],
      ['GET', `/v1/organizations/${orgA.id}/dishes/${dishB.id}`],
      ['DELETE', `/v1/organizations/${orgB.id}/dishes/${dishB.id}`],
    ] as const) {
      expect((await request(method, path, 'alice')).status, `${method} ${path}`).toBe(404);
    }
    const patch = await request(
      'PATCH',
      `/v1/organizations/${orgA.id}/dishes/${dishB.id}`,
      'alice',
      { name: 'Mine' },
    );
    expect(patch.status).toBe(404);
    expect(
      (await request('GET', `/v1/organizations/${orgB.id}/dishes/${dishB.id}`, 'bob')).status,
    ).toBe(200);
  });
});
