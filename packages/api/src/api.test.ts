import { describe, expect, it } from 'vitest';
import { createAccountsService } from '@orven/accounts';
import { createInMemoryIdentityStore } from '@orven/accounts/testing';
import { createLocalJwtAuthenticator, signLocalToken } from '@orven/auth';
import {
  coreContentModule,
  createContentReferenceResolvers,
  createContentService,
  createSchemaRegistry,
} from '@orven/content';
import {
  createInMemoryContentEntryRepository,
  createInMemoryMediaRepository,
  createInMemoryMediaStore,
} from '@orven/content/testing';
import {
  createGastronomyReferenceResolvers,
  createGastronomyScopeResolver,
  createGastronomyService,
  gastronomyContentModule,
  type BrandDto,
  type DishDto,
  type LocationDto,
  type OrganizationDto,
} from '@orven/gastronomy';
import { createInMemoryGastronomyRepositories } from '@orven/gastronomy/testing';
import { createNoopLogger } from '@orven/logger';
import { PLATFORM_PERMISSIONS, type PlatformGrantRepository } from '@orven/permissions';
import { createApi, generateOpenApiDocument, type Problem } from './index.js';
import { PUBLISH_REVISION_DEPRECATION_LINK } from './routes/helpers.js';

const auth = {
  secret: 'api-test-secret-with-at-least-32-chars!',
  issuer: 'orven-local',
  audience: 'orven-api',
};

const FAST_HASH = { logN: 10, blockSize: 8, parallelization: 1, keyLength: 32, saltLength: 16 };

function setup(
  options: {
    readinessCheck?: () => Promise<void>;
    mode?: 'self-hosted' | 'cloud';
    rateLimits?: { login?: { limit: number; windowMs: number } };
    /** Token subjects holding both platform grants (ADR 0014). */
    platformOperators?: readonly string[];
    logger?: ReturnType<typeof createNoopLogger>;
  } = {},
) {
  const store = createInMemoryGastronomyRepositories();
  const identity = createInMemoryIdentityStore(store);
  const operators = new Set(options.platformOperators ?? ['alice', 'bob']);
  // Grants for the bearer test users, resolved by token subject; everyone else
  // (setup administrators included) goes through the in-memory grant store.
  const platformGrants: PlatformGrantRepository = {
    ...identity.platformGrants,
    listForUser: async (userId) => {
      const user = identity.state.users.get(userId);
      if (user?.issuer === auth.issuer && operators.has(user.subject)) {
        return [...PLATFORM_PERMISSIONS];
      }
      return identity.platformGrants.listForUser(userId);
    },
  };
  const registry = createSchemaRegistry()
    .use(coreContentModule)
    .use(gastronomyContentModule)
    .seal();
  const entries = createInMemoryContentEntryRepository();
  store.useContentReferences((organizationId, id) => entries.referencesId(organizationId, id));
  const mediaStore = createInMemoryMediaStore();
  const media = { repository: createInMemoryMediaRepository(), store: mediaStore };
  const content = createContentService({
    registry,
    entries,
    media,
    resolvers: [
      ...createGastronomyReferenceResolvers(store),
      ...createContentReferenceResolvers({ entries, media }),
    ],
    resolveScope: createGastronomyScopeResolver(store),
  });
  const accounts = createAccountsService({
    deploymentMode: options.mode ?? 'self-hosted',
    accounts: identity.accounts,
    sessions: identity.sessions,
    roleAssignments: identity.roleAssignments,
    platformGrants,
    passwordParameters: FAST_HASH,
  });
  const app = createApi({
    gastronomy: createGastronomyService({ repositories: store }),
    content,
    accounts,
    authenticator: createLocalJwtAuthenticator(auth),
    users: identity.users,
    roleAssignments: identity.roleAssignments,
    platformGrants,
    logger: options.logger ?? createNoopLogger(),
    previewSecret: 'preview-secret-for-tests-32-chars-long',
    publicUrl: 'http://cms.test',
    secureCookies: false,
    mediaFiles: {
      get: async (key) => {
        const data = await mediaStore.get(key);
        return data ? { data, contentType: mediaStore.files.get(key)?.contentType ?? '' } : null;
      },
    },
    clientIp: () => '203.0.113.7',
    ...(options.rateLimits && { rateLimits: options.rateLimits }),
    ...(options.readinessCheck && { readinessCheck: options.readinessCheck }),
  });

  const request = async (
    method: string,
    path: string,
    subject?: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const allHeaders: Record<string, string> = { ...headers };
    if (subject !== undefined)
      allHeaders.authorization = `Bearer ${await signLocalToken({ ...auth, subject })}`;
    if (body !== undefined) allHeaders['content-type'] = 'application/json';
    return app.request(path, {
      method,
      headers: allHeaders,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  };
  return { app, request, identity, store, accounts, entries };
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

describe('dish publication over HTTP (ADR 0015, GAS-02, DB-03)', () => {
  async function withEditor() {
    const harness = setup({ platformOperators: ['alice'] });
    const { request, identity } = harness;
    const organization = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'Group' })
    ).json()) as OrganizationDto;
    const base = `/v1/organizations/${organization.id}`;
    const member = async (subject: string, role: string) => {
      await request('GET', '/v1/organizations', subject);
      const user = [...identity.state.users.values()].find((u) => u.subject === subject);
      const added = await request('POST', `${base}/members`, 'alice', { userId: user?.id, role });
      expect(added.status).toBe(201);
    };
    await member('erin', 'editor');
    await member('mia', 'manager');
    return { ...harness, base };
  }

  it('an editor cannot publish or change what guests see; a manager can', async () => {
    const { request, base } = await withEditor();
    // Reproduction: an editor creates a published dish or publishes via PATCH.
    expect(
      (await request('POST', `${base}/dishes`, 'erin', { name: 'Soup', status: 'published' }))
        .status,
    ).toBe(403);
    const created = await request('POST', `${base}/dishes`, 'erin', {
      name: 'Soup',
      allergens: ['celery'],
    });
    expect(created.status).toBe(201);
    expect(created.headers.get('etag')).toBe('"1"');
    const dish = (await created.json()) as DishDto;
    expect(dish).toMatchObject({ status: 'draft', revision: 1, hasUnpublishedChanges: false });
    expect(
      (await request('PATCH', `${base}/dishes/${dish.id}`, 'erin', { status: 'published' })).status,
    ).toBe(403);
    expect((await request('POST', `${base}/dishes/${dish.id}/publish`, 'erin')).status).toBe(403);

    const published = await request('POST', `${base}/dishes/${dish.id}/publish`, 'mia');
    expect(published.status).toBe(200);
    expect(await published.json()).toMatchObject({ status: 'published', publishedVersion: 1 });

    // The editor's change stays in the working copy.
    const edited = (await (
      await request('PATCH', `${base}/dishes/${dish.id}`, 'erin', { allergens: ['celery', 'milk'] })
    ).json()) as DishDto;
    expect(edited).toMatchObject({ status: 'published', hasUnpublishedChanges: true });
    for (const path of ['unpublish', 'versions/1/restore']) {
      expect((await request('POST', `${base}/dishes/${dish.id}/${path}`, 'erin')).status).toBe(403);
    }
    expect((await request('DELETE', `${base}/dishes/${dish.id}`, 'erin')).status).toBe(403);

    const versions = (await (
      await request('GET', `${base}/dishes/${dish.id}/versions`, 'erin')
    ).json()) as { data: { version: number; snapshot: { allergens: string[] } }[] };
    expect(versions.data).toHaveLength(1);
    expect(versions.data[0]).toMatchObject({ version: 1, snapshot: { allergens: ['celery'] } });
  });

  it('reports the dish capabilities of the caller in responses and lists (P3-07)', async () => {
    const { request, base } = await withEditor();
    const created = await request('POST', `${base}/dishes`, 'erin', { name: 'Soup' });
    expect(created.headers.get('cache-control')).toBe('private, no-cache');
    expect(created.headers.get('vary')).toMatch(/authorization, cookie/);
    const dish = (await created.json()) as DishDto;
    // The editor may edit and delete the never-published draft, not publish it.
    expect(dish.capabilities).toEqual({
      update: true,
      publish: false,
      unpublish: false,
      delete: true,
      restoreVersion: false,
    });
    const published = (await (
      await request('POST', `${base}/dishes/${dish.id}/publish`, 'mia')
    ).json()) as DishDto;
    expect(published.capabilities).toEqual({
      update: true,
      publish: true,
      unpublish: true,
      delete: true,
      restoreVersion: true,
    });
    // The same dish, read by the editor: deleting it now needs dish:publish.
    const forEditor = (await (
      await request('GET', `${base}/dishes/${dish.id}`, 'erin')
    ).json()) as DishDto;
    expect(forEditor.capabilities).toMatchObject({ update: true, publish: false, delete: false });
    const list = await request('GET', `${base}/dishes`, 'erin');
    expect(list.headers.get('cache-control')).toBe('private, no-cache');
    const page = (await list.json()) as { data: DishDto[] };
    expect(page.data.find((item) => item.id === dish.id)?.capabilities).toEqual(
      forEditor.capabilities,
    );
  });

  it('rejects stale or weak If-Match revisions with 412 and malformed ones with 400', async () => {
    const { request, base } = await withEditor();
    const dish = (await (
      await request('POST', `${base}/dishes`, 'erin', { name: 'Stew' })
    ).json()) as DishDto;
    const path = `${base}/dishes/${dish.id}`;
    const first = await request('PATCH', path, 'erin', { name: 'A' }, { 'if-match': '"1"' });
    expect(first.status).toBe(200);
    expect(first.headers.get('etag')).toBe('"2"');
    const stale = await request('PATCH', path, 'erin', { name: 'B' }, { 'if-match': '"1"' });
    expect(stale.status).toBe(412);
    const problem = (await stale.json()) as Problem;
    expect(problem.code).toBe('precondition_failed');
    expect(problem.detail).toMatch(/changed by someone else/);
    // A weak validator never matches under If-Match, even with the current revision.
    expect(
      (await request('POST', `${path}/publish`, 'mia', undefined, { 'if-match': 'W/"2"' })).status,
    ).toBe(412);
    expect((await request('DELETE', path, 'erin', undefined, { 'if-match': '1' })).status).toBe(
      412,
    );
    expect((await request('PATCH', path, 'erin', { name: 'C' }, { 'if-match': '*' })).status).toBe(
      400,
    );
    expect((await request('DELETE', path, 'erin', undefined, { 'if-match': '"2"' })).status).toBe(
      204,
    );
  });

  it('documents the new operations in OpenAPI', async () => {
    const { app } = setup();
    const document = (await (await app.request('/openapi.json')).json()) as {
      paths: Record<string, Record<string, unknown>>;
    };
    for (const path of ['publish', 'unpublish', 'versions', 'versions/{version}/restore']) {
      expect(document.paths).toHaveProperty([
        `/v1/organizations/{organizationId}/dishes/{dishId}/${path}`,
      ]);
    }
  });
});

describe('platform grants (ADR 0014, SEC-01)', () => {
  it('lets only explicitly granted users create organizations', async () => {
    const { request } = setup({ platformOperators: ['alice'] });
    const denied = await request('POST', '/v1/organizations', 'carol', { name: 'Carol Inc' });
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as Problem).detail).toContain('platform:create-organization');
    expect((await request('GET', '/v1/organizations', 'carol')).status).toBe(200);
    expect(
      (await request('POST', '/v1/organizations', 'alice', { name: 'Alice Inc' })).status,
    ).toBe(201);
  });

  it('never adds a non-member by email or user id without the provisioning grant', async () => {
    const { request, identity } = setup({ platformOperators: ['alice', 'bob'] });
    const orgA = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'A' })
    ).json()) as OrganizationDto;
    await request('POST', '/v1/organizations', 'bob', { name: 'B' });
    const bobUser = [...identity.state.users.values()].find((user) => user.subject === 'bob');
    // alice holds the provisioning grant in this fixture; carol (no grants) is
    // made an admin of A to show that organization roles are not enough.
    await request('GET', '/v1/organizations', 'carol');
    const carol = [...identity.state.users.values()].find((user) => user.subject === 'carol');
    const added = await request('POST', `/v1/organizations/${orgA.id}/members`, 'alice', {
      userId: carol?.id,
      role: 'admin',
    });
    expect(added.status).toBe(201);
    expect(await added.json()).not.toHaveProperty('provisioned');
    for (const body of [
      { userId: bobUser?.id, role: 'viewer' },
      { email: 'bob@example.test', role: 'viewer' },
      { userId: '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f', role: 'viewer' },
    ]) {
      const response = await request('POST', `/v1/organizations/${orgA.id}/members`, 'carol', body);
      expect(response.status, JSON.stringify(body)).toBe(404);
    }
    // Exactly one of email / userId.
    expect(
      (
        await request('POST', `/v1/organizations/${orgA.id}/members`, 'carol', {
          role: 'viewer',
        })
      ).status,
    ).toBe(400);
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
    expect((await request('GET', '/v1/organizations/not-a-uuid', 'alice')).status).toBe(404);
  });

  it('returns 409 for duplicate slugs', async () => {
    const { request } = setup();
    expect((await request('POST', '/v1/organizations', 'alice', { name: 'Same' })).status).toBe(
      201,
    );
    const duplicate = await request('POST', '/v1/organizations', 'bob', { name: 'Same' });
    expect(duplicate.status).toBe(409);
    // Clients branch on the stable reason, never on the message text.
    expect(await duplicate.json()).toMatchObject({
      code: 'conflict',
      reason: 'slug_taken',
      details: { field: 'slug' },
    });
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

const setupBody = {
  admin: {
    name: 'Maria Rossi',
    email: 'maria@example.com',
    password: 'a long and unique passphrase',
  },
  organization: { name: 'Trattoria Group' },
  brand: { name: 'Trattoria' },
  location: {
    name: 'Berlin Mitte',
    address: { line1: 'Torstraße 1', postalCode: '10119', city: 'Berlin', countryCode: 'DE' },
  },
  defaultLocale: 'en',
  timeZone: 'Europe/Berlin',
};

function cookieFrom(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  return header.split(';')[0] ?? '';
}

describe('setup wizard and cookie sessions over HTTP', () => {
  it('runs setup once, signs the admin in and enforces CSRF on unsafe requests', async () => {
    const { app } = setup();
    const status = await app.request('/v1/setup/status');
    expect(await status.json()).toMatchObject({ installed: false, setupAvailable: true });

    const response = await app.request('/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(setupBody),
    });
    expect(response.status).toBe(201);
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    const session = (await response.json()) as {
      csrfToken: string;
      memberships: { organizationId: string; role: string }[];
    };
    expect(session.memberships).toHaveLength(1);
    expect(JSON.stringify(session)).not.toContain('passphrase');
    const cookie = cookieFrom(response);
    const organizationId = session.memberships[0]?.organizationId ?? '';

    // Second setup attempt is refused; recovery never reopens it.
    const again = await app.request('/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...setupBody,
        admin: { ...setupBody.admin, email: 'evil@example.com' },
      }),
    });
    expect(again.status).toBe(409);

    // Reads work with the cookie alone.
    const access = await app.request(`/v1/organizations/${organizationId}/access`, {
      headers: { cookie },
    });
    expect(access.status).toBe(200);
    expect(((await access.json()) as { permissions: string[] }).permissions).toContain(
      'content:publish',
    );

    // Unsafe requests without the CSRF header are rejected.
    const body = JSON.stringify({ name: 'Second brand' });
    const withoutCsrf = await app.request(`/v1/organizations/${organizationId}/brands`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body,
    });
    expect(withoutCsrf.status).toBe(403);
    const withCsrf = await app.request(`/v1/organizations/${organizationId}/brands`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-orven-csrf': session.csrfToken },
      body,
    });
    expect(withCsrf.status).toBe(201);

    // Logout ends the session.
    const logout = await app.request('/v1/auth/logout', {
      method: 'POST',
      headers: { cookie, 'x-orven-csrf': session.csrfToken },
    });
    expect(logout.status).toBe(204);
    expect((await app.request('/v1/auth/session', { headers: { cookie } })).status).toBe(401);
  });

  it('rate-limits login attempts and hides whether an account exists', async () => {
    const { app } = setup({ rateLimits: { login: { limit: 3, windowMs: 60_000 } } });
    const attempt = (email: string) =>
      app.request('/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'wrong password!!' }),
      });
    const first = await attempt('nobody@example.com');
    expect(first.status).toBe(401);
    expect(((await first.json()) as Problem).detail).toBe('Invalid email or password');
    await attempt('nobody2@example.com');
    await attempt('nobody3@example.com');
    const limited = await attempt('nobody4@example.com');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
  });

  it('keeps the owner signed in from a known device while others are limited and locked (P3-09)', async () => {
    const { app } = setup({ rateLimits: { login: { limit: 3, windowMs: 60_000 } } });
    const installed = await app.request('/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(setupBody),
    });
    expect(installed.status).toBe(201);
    const deviceHeader = installed.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith('orven_device='));
    expect(deviceHeader).toMatch(/HttpOnly/i);
    expect(deviceHeader).toMatch(/SameSite=Strict/i);
    expect(deviceHeader).toMatch(/Path=\//);
    const device = (deviceHeader ?? '').split(';')[0] ?? '';
    const login = (password: string, cookie?: string) =>
      app.request('/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
        body: JSON.stringify({ email: setupBody.admin.email, password }),
      });
    // Successful sign-ins do not use up the per-client budget.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await login(setupBody.admin.password)).status).toBe(200);
    }
    // An attacker on the same client address exhausts the budget…
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await login('wrong password!!')).status).toBe(401);
    }
    expect((await login(setupBody.admin.password)).status).toBe(429);
    // …but the owner's browser is not limited.
    const owner = await login(setupBody.admin.password, device);
    expect(owner.status).toBe(200);
    expect(owner.headers.getSetCookie().some((cookie) => cookie.startsWith(device))).toBe(true);
    // A forged device cookie is treated as no device.
    expect(
      (await login(setupBody.admin.password, 'orven_device=forged-token-0123456789')).status,
    ).toBe(429);
  });

  it('counts a concurrent burst before checking passwords (P3-09, SEC-05)', async () => {
    const { app } = setup({ rateLimits: { login: { limit: 3, windowMs: 60_000 } } });
    await app.request('/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(setupBody),
    });
    const statuses = await Promise.all(
      Array.from({ length: 40 }, async () => {
        const response = await app.request('/v1/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: setupBody.admin.email, password: 'wrong password!!' }),
        });
        return response.status;
      }),
    );
    const counts = statuses.reduce<Record<number, number>>((all, status) => {
      all[status] = (all[status] ?? 0) + 1;
      return all;
    }, {});
    // Only the per-address budget reaches the password check.
    expect(counts).toEqual({ 401: 3, 429: 37 });
  });

  it('has no setup or password login in cloud mode', async () => {
    const { app } = setup({ mode: 'cloud' });
    expect(await (await app.request('/v1/setup/status')).json()).toMatchObject({
      deploymentMode: 'cloud',
      setupAvailable: false,
      passwordLogin: false,
    });
    const response = await app.request('/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(setupBody),
    });
    expect(response.status).toBe(409);
  });
});

describe('tenant middleware', () => {
  it('rejects forged organization, brand and location ids', async () => {
    const { request } = setup();
    const orgA = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'A' })
    ).json()) as OrganizationDto;
    const orgB = (await (
      await request('POST', '/v1/organizations', 'bob', { name: 'B' })
    ).json()) as OrganizationDto;
    const brandB = (await (
      await request('POST', `/v1/organizations/${orgB.id}/brands`, 'bob', { name: 'Brand B' })
    ).json()) as { id: string };
    // Active brand header pointing into another organization.
    const forgedBrand = await request(
      'GET',
      `/v1/organizations/${orgA.id}/access`,
      'alice',
      undefined,
      {
        'x-orven-brand': brandB.id,
      },
    );
    expect(forgedBrand.status).toBe(404);
    const garbage = await request(
      'GET',
      `/v1/organizations/${orgA.id}/access`,
      'alice',
      undefined,
      {
        'x-orven-location': 'not-an-id',
      },
    );
    expect(garbage.status).toBe(404);
    // Membership check before anything else.
    expect((await request('GET', `/v1/organizations/${orgB.id}/members`, 'alice')).status).toBe(
      404,
    );
  });
});

describe('content over HTTP', () => {
  async function installedWithDish() {
    const context = setup();
    const { request } = context;
    const organization = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'Trattoria Group' })
    ).json()) as OrganizationDto;
    const base = `/v1/organizations/${organization.id}`;
    const brand = (await (
      await request('POST', `${base}/brands`, 'alice', { name: 'Trattoria' })
    ).json()) as {
      id: string;
    };
    const location = (await (
      await request('POST', `${base}/brands/${brand.id}/locations`, 'alice', locationBody)
    ).json()) as { id: string };
    const dish = (await (
      await request('POST', `${base}/dishes`, 'alice', {
        brandId: brand.id,
        name: 'Tagliatelle',
        status: 'published',
        basePrice: { amountMinor: 1450, currency: 'EUR' },
      })
    ).json()) as DishDto;
    const draftDish = (await (
      await request('POST', `${base}/dishes`, 'alice', {
        brandId: brand.id,
        name: 'Secret special',
      })
    ).json()) as DishDto;
    return { ...context, organization, base, brand, location, dish, draftDish };
  }

  it('logs the D12 warning only after a deprecated publish succeeded', async () => {
    const warnings: { message: string; fields: unknown }[] = [];
    const quiet = createNoopLogger();
    const logger = {
      ...quiet,
      warn: (message: string, fields?: unknown) => warnings.push({ message, fields }),
      child: () => logger,
    };
    const deprecations = () => warnings.filter((warning) => warning.message.includes('D12'));
    const harness = setup({ logger, platformOperators: ['alice'] });
    const { request, identity, store, entries } = harness;
    const organization = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'Trattoria Group' })
    ).json()) as OrganizationDto;
    const base = `/v1/organizations/${organization.id}`;
    await request('GET', '/v1/organizations', 'erin');
    const erin = [...identity.state.users.values()].find((user) => user.subject === 'erin');
    expect(
      (await request('POST', `${base}/members`, 'alice', { userId: erin?.id, role: 'editor' }))
        .status,
    ).toBe(201);
    const newDish = async (name: string) =>
      (await (await request('POST', `${base}/dishes`, 'alice', { name })).json()) as DishDto;
    const newPage = async (slug: string, layout: unknown[] = []) =>
      (await (
        await request('POST', `${base}/content/entries`, 'alice', {
          contentType: 'page',
          locale: 'en',
          title: slug,
          slug,
          data: { layout },
        })
      ).json()) as { id: string; revision: number };
    const publishDish = (id: string, subject = 'alice') =>
      request('POST', `${base}/dishes/${id}/publish`, subject);
    const publishPage = (id: string, subject = 'alice') =>
      request('POST', `${base}/content/entries/${id}/publish`, subject);

    // Authorization failure: the editor may not publish. The request is still deprecated
    // (headers), but nothing was published, so nothing is logged.
    const dish = await newDish('Tagliatelle');
    const refused = await publishDish(dish.id, 'erin');
    expect(refused.status).toBe(403);
    expect(refused.headers.get('deprecation')).toMatch(/^@\d+$/);
    const page = await newPage('about');
    expect((await publishPage(page.id, 'erin')).status).toBe(403);

    // Validation failure: a hero block without its required heading cannot be published.
    const invalid = await newPage('invalid', [
      { id: crypto.randomUUID(), type: 'hero', version: 2, data: {} },
    ]);
    expect((await publishPage(invalid.id)).status).toBe(400);

    // Missing resource: 404 without a warning.
    expect((await publishDish(crypto.randomUUID())).status).toBe(404);

    // Transaction failure: the repository write fails after every check passed.
    const dishPublish = store.dishes.publish.bind(store.dishes);
    store.dishes.publish = () => Promise.reject(new Error('connection terminated'));
    expect((await publishDish(dish.id)).status).toBe(500);
    store.dishes.publish = dishPublish;
    const entryPublish = entries.publish.bind(entries);
    entries.publish = () => Promise.reject(new Error('connection terminated'));
    expect((await publishPage(page.id)).status).toBe(500);
    entries.publish = entryPublish;

    expect(deprecations()).toEqual([]);

    // Success: one warning per kind and organization, describing a publish that happened.
    expect((await publishDish(dish.id)).status).toBe(200);
    expect((await publishPage(page.id)).status).toBe(200);
    expect(deprecations()).toEqual([
      {
        message: expect.any(String) as unknown,
        fields: { kind: 'dish', organizationId: organization.id },
      },
      {
        message: expect.any(String) as unknown,
        fields: { kind: 'content', organizationId: organization.id },
      },
    ]);

    // Repeats and concurrent successes in the same organization add nothing.
    const more = await Promise.all([newDish('Ravioli'), newDish('Gnocchi'), newDish('Risotto')]);
    const statuses = await Promise.all(more.map((next) => publishDish(next.id)));
    expect(statuses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect((await publishDish(dish.id)).status).toBe(200);
    expect(deprecations()).toHaveLength(2);
  });

  it('logs once when the first deprecated publishes of an organization run concurrently', async () => {
    const warnings: { message: string; fields: unknown }[] = [];
    const quiet = createNoopLogger();
    const logger = {
      ...quiet,
      warn: (message: string, fields?: unknown) => warnings.push({ message, fields }),
      child: () => logger,
    };
    const { request } = setup({ logger });
    const organization = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'Osteria' })
    ).json()) as OrganizationDto;
    const base = `/v1/organizations/${organization.id}`;
    const dishes = await Promise.all(
      ['A', 'B', 'C', 'D', 'E'].map(
        async (name) =>
          (await (await request('POST', `${base}/dishes`, 'alice', { name })).json()) as DishDto,
      ),
    );
    const responses = await Promise.all(
      dishes.map((next) => request('POST', `${base}/dishes/${next.id}/publish`, 'alice')),
    );
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    expect(warnings.filter((warning) => warning.message.includes('D12'))).toEqual([
      {
        message: expect.any(String) as unknown,
        fields: { kind: 'dish', organizationId: organization.id },
      },
    ]);
  });

  it('marks publishing without a revision as deprecated and serializes concurrent publishes (D12)', async () => {
    const warnings: { message: string; fields: unknown }[] = [];
    const quiet = createNoopLogger();
    const logger = {
      ...quiet,
      warn: (message: string, fields?: unknown) => warnings.push({ message, fields }),
      child: () => logger,
    };
    const context = setup({ logger });
    const { request } = context;
    const organization = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'Trattoria Group' })
    ).json()) as OrganizationDto;
    const base = `/v1/organizations/${organization.id}`;
    const newDish = async (name: string) =>
      (await (await request('POST', `${base}/dishes`, 'alice', { name })).json()) as DishDto;
    const newPage = async (slug: string) =>
      (await (
        await request('POST', `${base}/content/entries`, 'alice', {
          contentType: 'page',
          locale: 'en',
          title: slug,
          slug,
          data: { layout: [] },
        })
      ).json()) as { id: string; revision: number };

    // Dish: without If-Match it still publishes, with a Deprecation header.
    const first = await newDish('Tagliatelle');
    const untagged = await request('POST', `${base}/dishes/${first.id}/publish`, 'alice');
    expect(untagged.status).toBe(200);
    expect(untagged.headers.get('deprecation')).toMatch(/^@\d+$/);
    expect(untagged.headers.get('link')).toBe(PUBLISH_REVISION_DEPRECATION_LINK);
    const second = await newDish('Ravioli');
    const tagged = await request(
      'POST',
      `${base}/dishes/${second.id}/publish`,
      'alice',
      undefined,
      {
        'if-match': `"${String(second.revision)}"`,
      },
    );
    expect(tagged.status).toBe(200);
    expect(tagged.headers.get('deprecation')).toBeNull();
    expect(tagged.headers.get('link')).toBeNull();

    // Content: without a revision it still publishes, with a Deprecation header.
    const page = await newPage('about');
    const bare = await request('POST', `${base}/content/entries/${page.id}/publish`, 'alice');
    expect(bare.status).toBe(200);
    expect(bare.headers.get('deprecation')).toMatch(/^@\d+$/);
    expect(bare.headers.get('link')).toBe(PUBLISH_REVISION_DEPRECATION_LINK);
    const other = await newPage('menu');
    const named = await request('POST', `${base}/content/entries/${other.id}/publish`, 'alice', {
      revision: other.revision,
    });
    expect(named.status).toBe(200);
    expect(named.headers.get('deprecation')).toBeNull();
    expect(named.headers.get('link')).toBeNull();

    // One warning per kind and organization, without user or token data.
    await request('POST', `${base}/content/entries/${page.id}/publish`, 'alice');
    const deprecations = warnings.filter((warning) => warning.message.includes('D12'));
    expect(deprecations).toEqual([
      {
        message: expect.any(String) as unknown,
        fields: { kind: 'dish', organizationId: organization.id },
      },
      {
        message: expect.any(String) as unknown,
        fields: { kind: 'content', organizationId: organization.id },
      },
    ]);

    // Concurrent publishes of the same reviewed revision: exactly one wins.
    const race = await newDish('Lasagne');
    const dishStatuses = await Promise.all(
      [0, 1, 2].map(
        async () =>
          (
            await request('POST', `${base}/dishes/${race.id}/publish`, 'alice', undefined, {
              'if-match': `"${String(race.revision)}"`,
            })
          ).status,
      ),
    );
    expect(dishStatuses.sort()).toEqual([200, 412, 412]);
    const racePage = await newPage('race');
    const pageStatuses = await Promise.all(
      [0, 1, 2].map(
        async () =>
          (
            await request('POST', `${base}/content/entries/${racePage.id}/publish`, 'alice', {
              revision: racePage.revision,
            })
          ).status,
      ),
    );
    expect(pageStatuses.sort()).toEqual([200, 409, 409]);
  });

  it('answers 409 when deleting a dish or entry that content references (D7)', async () => {
    const { request, base, brand, draftDish } = await installedWithDish();
    const created = await request('POST', `${base}/content/entries`, 'alice', {
      contentType: 'page',
      locale: 'en',
      title: 'Menu',
      slug: 'menu',
      brandId: brand.id,
      data: {
        layout: [
          {
            id: 'dishes-1',
            type: 'featured-dishes',
            version: 1,
            data: { dishes: [{ id: draftDish.id }] },
          },
        ],
      },
    });
    expect(created.status).toBe(201);
    const entry = (await created.json()) as { id: string; revision: number };
    const refused = await request('DELETE', `${base}/dishes/${draftDish.id}`, 'alice', undefined, {
      'if-match': `"${String(draftDish.revision)}"`,
    });
    expect(refused.status).toBe(409);
    const refusal = (await refused.json()) as Problem;
    expect(refusal.detail).toBe('This dish is used by content; remove it from the content first');
    expect(refusal.reason).toBe('reference_conflict');
    expect((await request('GET', `${base}/dishes/${draftDish.id}`, 'alice')).status).toBe(200);
    // Deleting the page removes the reference; then the dish can go.
    expect((await request('DELETE', `${base}/content/entries/${entry.id}`, 'alice')).status).toBe(
      204,
    );
    const deleted = await request('DELETE', `${base}/dishes/${draftDish.id}`, 'alice', undefined, {
      'if-match': `"${String(draftDish.revision)}"`,
    });
    expect(deleted.status).toBe(204);
  });

  it('builds, previews, publishes and delivers a dynamic page with resolved references', async () => {
    const { request, organization, base, brand, location, dish, draftDish, app } =
      await installedWithDish();
    const schema = (await (await request('GET', '/v1/content/schema', 'alice')).json()) as {
      blocks: { type: string }[];
    };
    expect(schema.blocks.map((block) => block.type)).toEqual(
      expect.arrayContaining([
        'hero',
        'rich-text',
        'image-gallery',
        'featured-dishes',
        'opening-hours',
      ]),
    );

    const paragraph = (text: string) => ({
      type: 'doc',
      content: [{ type: 'paragraph', children: [{ text }] }],
    });
    const created = await request('POST', `${base}/content/entries`, 'alice', {
      contentType: 'page',
      locale: 'en',
      title: 'Berlin',
      slug: 'berlin',
      template: 'standard',
      brandId: brand.id,
      locationId: location.id,
      data: {
        layout: [
          { id: 'hero-1', type: 'hero', version: 2, data: { heading: 'Welcome to Trattoria' } },
          {
            id: 'intro-1',
            type: 'rich-text',
            version: 1,
            data: { body: paragraph('Fresh pasta daily') },
          },
          {
            id: 'dishes-1',
            type: 'featured-dishes',
            version: 1,
            data: { dishes: [{ id: dish.id }, { id: draftDish.id }] },
          },
          {
            id: 'hours-1',
            type: 'opening-hours',
            version: 1,
            data: { location: { id: location.id } },
          },
        ],
      },
    });
    expect(created.status).toBe(201);
    const entry = (await created.json()) as { id: string; revision: number; status: string };

    // Reorder (drag and drop) and save the draft.
    const reordered = await request('PATCH', `${base}/content/entries/${entry.id}`, 'alice', {
      revision: entry.revision,
      data: {
        layout: [
          { id: 'hero-1', type: 'hero', version: 2, data: { heading: 'Welcome to Trattoria' } },
          {
            id: 'dishes-1',
            type: 'featured-dishes',
            version: 1,
            data: { dishes: [{ id: dish.id }, { id: draftDish.id }] },
          },
          {
            id: 'intro-1',
            type: 'rich-text',
            version: 1,
            data: { body: paragraph('Fresh pasta daily') },
          },
          {
            id: 'hours-1',
            type: 'opening-hours',
            version: 1,
            data: { location: { id: location.id } },
          },
        ],
      },
    });
    expect(reordered.status).toBe(200);
    // Stale revision → 409.
    const stale = await request('PATCH', `${base}/content/entries/${entry.id}`, 'alice', {
      revision: entry.revision,
      title: 'Stale',
    });
    expect(stale.status).toBe(409);
    const staleProblem = (await stale.json()) as Record<string, unknown>;
    expect(staleProblem).toMatchObject({
      type: 'urn:orven:problem:conflict',
      code: 'conflict',
      reason: 'stale_revision',
      details: { currentRevision: entry.revision + 1 },
    });

    // A second page with the same slug in the same scope → slug_taken, without
    // internal constraint names.
    const sameSlug = await request('POST', `${base}/content/entries`, 'alice', {
      contentType: 'page',
      locale: 'en',
      title: 'Berlin again',
      slug: 'berlin',
      template: 'standard',
      brandId: brand.id,
      locationId: location.id,
      data: { layout: [] },
    });
    expect(sameSlug.status).toBe(409);
    const slugProblem = (await sameSlug.json()) as Record<string, unknown>;
    expect(slugProblem).toMatchObject({
      code: 'conflict',
      reason: 'slug_taken',
      details: { field: 'slug' },
    });
    expect(JSON.stringify(slugProblem)).not.toContain('constraint');

    // Not delivered before publishing.
    const deliveryPath = `/delivery/v1/${organization.id}/page/berlin?locale=en&brandId=${brand.id}&locationId=${location.id}`;
    expect((await app.request(deliveryPath)).status).toBe(404);

    // Preview link works without a session and shows the draft.
    const tokenResponse = await request(
      'POST',
      `${base}/content/entries/${entry.id}/preview-token`,
      'alice',
    );
    const { url } = (await tokenResponse.json()) as { url: string };
    const preview = await app.request(url.replace('http://cms.test', ''));
    expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toBe('no-store');
    expect(
      Object.keys(((await preview.json()) as { included: { dish: object } }).included.dish),
    ).toHaveLength(2);
    expect((await app.request('/preview?token=forged.token-value')).status).toBe(401);

    expect(
      (await request('POST', `${base}/content/entries/${entry.id}/publish`, 'alice')).status,
    ).toBe(200);
    const delivered = await app.request(deliveryPath);
    expect(delivered.status).toBe(200);
    const body = (await delivered.json()) as {
      data: { layout: { id: string }[] };
      included: {
        dish: Record<string, { name: string }>;
        location: Record<string, { openingHours: unknown[] }>;
      };
    };
    expect(body.data.layout.map((block) => block.id)).toEqual([
      'hero-1',
      'dishes-1',
      'intro-1',
      'hours-1',
    ]);
    expect(body.included.dish[dish.id]?.name).toBe('Tagliatelle');
    expect(body.included.dish[draftDish.id]).toBeUndefined();
    expect(body.included.location[location.id]?.openingHours).toEqual([]);

    const versions = (await (
      await request('GET', `${base}/content/entries/${entry.id}/versions`, 'alice')
    ).json()) as { data: { revision: number }[] };
    expect(versions.data).toHaveLength(1);
  });

  it('isolates content between organizations', async () => {
    const { request, base, organization } = await installedWithDish();
    const entry = (await (
      await request('POST', `${base}/content/entries`, 'alice', {
        contentType: 'page',
        locale: 'en',
        title: 'Private',
        slug: 'private',
        template: 'standard',
      })
    ).json()) as { id: string };
    await request('POST', '/v1/organizations', 'mallory', { name: 'Mallory Inc' });
    for (const [method, path] of [
      ['GET', `${base}/content/entries/${entry.id}`],
      ['GET', `${base}/content/entries?contentType=page`],
      ['POST', `${base}/content/entries/${entry.id}/publish`],
      ['POST', `${base}/content/entries/${entry.id}/preview-token`],
    ] as const) {
      expect((await request(method, path, 'mallory')).status, `${method} ${path}`).toBe(404);
    }
    expect(organization.id).toBeDefined();
  });

  it('uploads media with signature checks and serves it with safe headers', async () => {
    const { app, base } = await installedWithDish();
    const token = await signLocalToken({ ...auth, subject: 'alice' });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const form = new FormData();
    form.set('file', new File([png], 'pasta.png', { type: 'image/png' }));
    form.set('alt', 'Pasta');
    const upload = await app.request(`${base}/media`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    expect(upload.status).toBe(201);
    const asset = (await upload.json()) as { url: string };
    const file = await app.request(asset.url);
    expect(file.status).toBe(200);
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('content-security-policy')).toContain("default-src 'none'");
    // Regression: the global security headers used to overwrite this with
    // `same-origin`, so sites on other origins could not embed public media.
    expect(file.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    // Every other security header still applies to media.
    expect(file.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(file.headers.get('referrer-policy')).toBe('no-referrer');
    expect(file.headers.get('strict-transport-security')).toContain('max-age=');
    // The API itself, and media management, stay same-origin.
    expect(upload.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    const health = await app.request('/health');
    expect(health.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    const listing = await app.request(`${base}/media`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listing.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    // A path that only looks like media does not get the relaxed policy.
    const lookalike = await app.request('/v1/media/x');
    expect(lookalike.headers.get('cross-origin-resource-policy')).toBe('same-origin');

    const html = new FormData();
    html.set('file', new File(['<script>alert(1)</script>'], 'x.png', { type: 'image/png' }));
    const rejected = await app.request(`${base}/media`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: html,
    });
    expect(rejected.status).toBe(400);
    expect((await app.request('/media/../../etc/passwd')).status).toBe(404);
  });

  it('serves media files publicly by URL, whatever the asset scope (documented boundary)', async () => {
    // Characterization test: scopes protect discovery and management through
    // the API, not the file URL. See docs/development/media-security.md.
    const { app, base, brand } = await installedWithDish();
    const token = await signLocalToken({ ...auth, subject: 'alice' });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const form = new FormData();
    form.set('file', new File([png], 'secret.png', { type: 'image/png' }));
    form.set('brandId', brand.id);
    const upload = await app.request(`${base}/media`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    const asset = (await upload.json()) as { id: string; url: string };

    // No credentials at all: the file is served, cacheable for a year.
    const anonymous = await app.request(asset.url);
    expect(anonymous.status).toBe(200);
    expect(anonymous.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    // The API itself still requires authentication.
    expect((await app.request(`${base}/media`)).status).toBe(401);

    // Deleting the asset removes the stored file at the origin (caches may keep copies).
    const removed = await app.request(`${base}/media/${asset.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(removed.status).toBe(204);
    expect((await app.request(asset.url)).status).toBe(404);
    // Malformed percent-encoding is a missing file, not a server error.
    expect((await app.request('/media/%E0')).status).toBe(404);
  });

  it('uploads media at brand and location scope and rejects foreign scope ids', async () => {
    const { app, base, brand, location } = await installedWithDish();
    const token = await signLocalToken({ ...auth, subject: 'alice' });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const upload = (fields: Record<string, string>) => {
      const form = new FormData();
      form.set('file', new File([png], 'logo.png', { type: 'image/png' }));
      for (const [name, value] of Object.entries(fields)) form.set(name, value);
      return app.request(`${base}/media`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: form,
      });
    };
    const organizationWide = await upload({});
    expect(await organizationWide.json()).toMatchObject({ brandId: null, locationId: null });
    const brandAsset = await upload({ brandId: brand.id });
    expect(brandAsset.status).toBe(201);
    expect(await brandAsset.json()).toMatchObject({ brandId: brand.id, locationId: null });
    const locationAsset = await upload({ brandId: brand.id, locationId: location.id });
    expect(await locationAsset.json()).toMatchObject({
      brandId: brand.id,
      locationId: location.id,
    });
    // Unknown brand, location without its brand, malformed id.
    expect((await upload({ brandId: '0190a0a0-0000-7000-8000-000000000000' })).status).toBe(404);
    expect((await upload({ locationId: location.id })).status).toBe(404);
    expect((await upload({ brandId: 'nope' })).status).toBe(400);

    const list = await app.request(`${base}/media`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const page = (await list.json()) as { data: { brandId: string | null }[] };
    expect(page.data.map((asset) => asset.brandId).sort()).toEqual(
      [brand.id, brand.id, null].sort(),
    );
  });
});

describe('scoped access for the admin (ADM-01)', () => {
  it('reports per-scope permissions without widening scoped roles', async () => {
    const { request, identity } = setup({ platformOperators: ['alice'] });
    const organization = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'Group' })
    ).json()) as OrganizationDto;
    const base = `/v1/organizations/${organization.id}`;
    const brand = (await (
      await request('POST', `${base}/brands`, 'alice', { name: 'Trattoria' })
    ).json()) as { id: string };
    const otherBrand = (await (
      await request('POST', `${base}/brands`, 'alice', { name: 'Sushi' })
    ).json()) as { id: string };
    await request('GET', '/v1/organizations', 'mia');
    const mia = [...identity.state.users.values()].find((user) => user.subject === 'mia');
    expect(
      (
        await request('POST', `${base}/members`, 'alice', {
          userId: mia?.id,
          role: 'manager',
          brandId: brand.id,
        })
      ).status,
    ).toBe(201);

    const access = (await (await request('GET', `${base}/access`, 'mia')).json()) as {
      permissions: string[];
      permissionsAnywhere: string[];
      scopes: { scope: { level: string; brandId?: string }; permissions: string[] }[];
    };
    // The active scope is the organization, where a brand manager has nothing (unchanged).
    expect(access.permissions).toEqual([]);
    expect(access.scopes.map((entry) => entry.scope.level)).toEqual(['organization', 'brand']);
    expect(access.scopes[0]?.permissions).toEqual([]);
    expect(access.scopes[1]).toMatchObject({ scope: { brandId: brand.id } });
    expect(access.scopes[1]?.permissions).toEqual(
      expect.arrayContaining(['content:update', 'content:publish', 'media:write']),
    );
    expect(access.permissionsAnywhere).toContain('content:update');
    expect(access.permissionsAnywhere).not.toContain('organization:update');
    expect(JSON.stringify(access)).not.toContain(otherBrand.id);

    // The server still refuses what the admin will not offer.
    expect(
      (await request('POST', `${base}/brands/${otherBrand.id}/locations`, 'mia', locationBody))
        .status,
    ).toBe(403);
    // Another organization's access is not reachable.
    const other = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'Other' })
    ).json()) as OrganizationDto;
    expect((await request('GET', `/v1/organizations/${other.id}/access`, 'mia')).status).toBe(404);
  });
});

describe('organization, brand and location lifecycle over HTTP (GAS-01, ADR 0017)', () => {
  async function withTeam() {
    const harness = setup({ platformOperators: ['alice', 'bob'] });
    const { request, identity } = harness;
    const organization = (await (
      await request('POST', '/v1/organizations', 'alice', { name: 'Group' })
    ).json()) as OrganizationDto;
    const base = `/v1/organizations/${organization.id}`;
    const brand = (await (
      await request('POST', `${base}/brands`, 'alice', { name: 'Trattoria' })
    ).json()) as BrandDto;
    const created = await request(
      'POST',
      `${base}/brands/${brand.id}/locations`,
      'alice',
      locationBody,
    );
    expect(created.headers.get('etag')).toBe('"1"');
    const location = (await created.json()) as LocationDto;
    const member = async (subject: string, role: string, scope: object = {}) => {
      await request('GET', '/v1/organizations', subject);
      const user = [...identity.state.users.values()].find((u) => u.subject === subject);
      const added = await request('POST', `${base}/members`, 'alice', {
        userId: user?.id,
        role,
        ...scope,
      });
      expect(added.status).toBe(201);
    };
    await member('mia', 'manager');
    await member('erin', 'editor');
    await member('vic', 'viewer');
    await member('lena', 'manager', { brandId: brand.id });
    await member('otto', 'manager', { brandId: brand.id, locationId: location.id });
    return { ...harness, organization, base, brand, location };
  }

  it('updates opening hours with revisions, ETags and preconditions', async () => {
    const { request, base, location } = await withTeam();
    const path = `${base}/locations/${location.id}`;
    const fetched = await request('GET', path, 'erin');
    expect(fetched.headers.get('etag')).toBe('"1"');
    const openingHours = [
      { day: 'friday', opens: '18:00', closes: '02:00' },
      { day: 'saturday', opens: '12:00', closes: '23:00' },
    ];
    const updated = await request('PATCH', path, 'erin', { openingHours }, { 'if-match': '"1"' });
    expect(updated.status).toBe(200);
    expect(updated.headers.get('etag')).toBe('"2"');
    expect(await updated.json()).toMatchObject({ openingHours, revision: 2 });

    const stale = await request('PATCH', path, 'erin', { name: 'X' }, { 'if-match': '"1"' });
    expect(stale.status).toBe(412);
    expect(((await stale.json()) as Problem).code).toBe('precondition_failed');
    expect(
      (await request('PATCH', path, 'erin', { name: 'X' }, { 'if-match': 'W/"2"' })).status,
    ).toBe(412);
    // Invalid opening hours, unknown fields (the brand is fixed) and empty bodies are 400.
    for (const body of [
      { openingHours: [{ day: 'friday', opens: '18:00', closes: '18:00' }] },
      { openingHours: [{ day: 'funday', opens: '18:00', closes: '20:00' }] },
      { brandId: location.brandId },
      {},
    ]) {
      expect((await request('PATCH', path, 'erin', body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await request('PATCH', path, 'vic', { name: 'Viewer' })).status).toBe(403);
  });

  it('updates organizations and brands only with the matching permission', async () => {
    const { request, base, brand } = await withTeam();
    expect((await request('PATCH', base, 'mia', { name: 'Manager' })).status).toBe(403);
    const renamed = await request(
      'PATCH',
      base,
      'alice',
      { name: 'Renamed' },
      { 'if-match': '"1"' },
    );
    expect(renamed.status).toBe(200);
    expect(renamed.headers.get('etag')).toBe('"2"');
    expect(await renamed.json()).toMatchObject({ name: 'Renamed', revision: 2 });
    // The organization slug is fixed.
    expect((await request('PATCH', base, 'alice', { slug: 'other' })).status).toBe(400);

    const brandPath = `${base}/brands/${brand.id}`;
    expect((await request('PATCH', brandPath, 'erin', { name: 'Editor' })).status).toBe(403);
    expect((await request('PATCH', brandPath, 'mia', { name: 'Osteria' })).status).toBe(200);
    const other = (await (
      await request('POST', `${base}/brands`, 'alice', { name: 'Sushi' })
    ).json()) as BrandDto;
    const clash = await request('PATCH', brandPath, 'mia', { slug: other.slug });
    expect(clash.status).toBe(409);
  });

  it('archives and restores brands and locations without deleting anything', async () => {
    const { request, base, brand, location } = await withTeam();
    const locationPath = `${base}/locations/${location.id}`;
    const brandPath = `${base}/brands/${brand.id}`;

    // A brand with an active location cannot be archived.
    const blocked = await request('POST', `${brandPath}/archive`, 'alice');
    expect(blocked.status).toBe(409);
    expect(((await blocked.json()) as Problem).detail).toMatch(/active locations/);

    // Editors, viewers and location-scoped managers may not archive (it needs
    // location:create at the brand); a brand-scoped manager may.
    for (const subject of ['erin', 'vic', 'otto']) {
      expect((await request('POST', `${locationPath}/archive`, subject)).status).toBe(403);
    }
    const archived = await request('POST', `${locationPath}/archive`, 'lena', undefined, {
      'if-match': '"1"',
    });
    expect(archived.status).toBe(200);
    expect(archived.headers.get('etag')).toBe('"2"');
    expect(((await archived.json()) as LocationDto).archivedAt).not.toBeNull();
    // Archived records are read-only and hidden from default lists.
    expect((await request('PATCH', locationPath, 'alice', { name: 'Closed' })).status).toBe(409);
    const list = async (path: string) =>
      ((await (await request('GET', path, 'alice')).json()) as { data: { id: string }[] }).data.map(
        (item) => item.id,
      );
    expect(await list(`${base}/locations`)).toEqual([]);
    expect(await list(`${base}/locations?includeArchived=true`)).toEqual([location.id]);
    expect((await request('GET', locationPath, 'alice')).status).toBe(200);

    // Brand archive needs brand:create at the organization (not held by managers).
    expect((await request('POST', `${brandPath}/archive`, 'mia')).status).toBe(403);
    expect((await request('POST', `${brandPath}/archive`, 'alice')).status).toBe(200);
    expect(await list(`${base}/brands`)).toEqual([]);
    expect(await list(`${base}/brands?includeArchived=true`)).toEqual([brand.id]);
    // Nothing new under an archived brand, and its locations cannot be restored first.
    expect(
      (await request('POST', `${brandPath}/locations`, 'alice', { ...locationBody, name: 'New' }))
        .status,
    ).toBe(409);
    expect(
      (await request('POST', `${base}/dishes`, 'alice', { name: 'Soup', brandId: brand.id }))
        .status,
    ).toBe(409);
    expect((await request('POST', `${locationPath}/restore`, 'alice')).status).toBe(409);

    expect((await request('POST', `${brandPath}/restore`, 'alice')).status).toBe(200);
    const restored = await request('POST', `${locationPath}/restore`, 'lena');
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({ archivedAt: null, revision: 3 });
    expect(await list(`${base}/locations`)).toEqual([location.id]);
  });

  it('never reaches another organization’s brands and locations', async () => {
    const { request, base, brand, location } = await withTeam();
    const other = (await (
      await request('POST', '/v1/organizations', 'bob', { name: 'Other' })
    ).json()) as OrganizationDto;
    const foreign = `/v1/organizations/${other.id}`;
    for (const [method, path, body] of [
      ['PATCH', `${foreign}/brands/${brand.id}`, { name: 'x' }],
      ['POST', `${foreign}/brands/${brand.id}/archive`, undefined],
      ['PATCH', `${foreign}/locations/${location.id}`, { name: 'x' }],
      ['POST', `${foreign}/locations/${location.id}/archive`, undefined],
      ['POST', `${foreign}/locations/${location.id}/restore`, undefined],
      ['PATCH', foreign, { name: 'x' }],
    ] as const) {
      expect((await request(method, path, 'alice', body)).status, `${method} ${path}`).toBe(404);
    }
    // Bob's organization cannot address alice's records through its own id either.
    expect(
      (await request('PATCH', `${foreign}/brands/${brand.id}`, 'bob', { name: 'x' })).status,
    ).toBe(404);
    expect((await request('GET', `${base}/brands/${brand.id}`, 'alice')).status).toBe(200);
  });

  it('documents the lifecycle operations in OpenAPI', async () => {
    const { app } = setup();
    const document = (await (await app.request('/openapi.json')).json()) as {
      paths: Record<string, Record<string, unknown>>;
    };
    expect(document.paths['/v1/organizations/{organizationId}']).toHaveProperty('patch');
    for (const path of [
      '/v1/organizations/{organizationId}/brands/{brandId}/archive',
      '/v1/organizations/{organizationId}/brands/{brandId}/restore',
      '/v1/organizations/{organizationId}/locations/{locationId}/archive',
      '/v1/organizations/{organizationId}/locations/{locationId}/restore',
    ]) {
      expect(document.paths[path]).toHaveProperty('post');
    }
    expect(
      document.paths['/v1/organizations/{organizationId}/locations/{locationId}'],
    ).toHaveProperty('patch');
  });
});
