/**
 * The 0.0.1 end-to-end goal, verified against real infrastructure:
 *
 *   PostgreSQL → OrvenCMS server (migrations, HTTP) → create organization →
 *   create location → create dish → retrieve dish through the REST API.
 *
 * Requires ORVEN_TEST_DATABASE_URL (see .env.example).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brandScope } from '@orven/core';
import { createPostgresRepositories } from '@orven/database';
import { createTestDatabase, type TestDatabase } from '@orven/database/testing';
import { createNoopLogger } from '@orven/logger';
import { OrvenApiError, createOrvenClient, type OrvenClient } from '@orven/sdk';
import { createOrvenApplication, loadConfig, type OrvenApplication } from '@orven/server';
import { TEST_AUTH, fixtures, signTestToken } from '@orven/testing';

let database: TestDatabase;
let application: OrvenApplication;
let baseUrl: string;
let mediaDir: string;

function startApplication(connectionString: string): OrvenApplication {
  const config = loadConfig({
    NODE_ENV: 'test',
    ORVEN_DEPLOYMENT_MODE: 'self-hosted',
    ORVEN_PREVIEW_SECRET: 'integration-preview-secret-32-characters',
    ORVEN_MEDIA_DIR: mediaDir,
    DATABASE_URL: connectionString,
    ORVEN_PORT: '0',
    ORVEN_AUTO_MIGRATE: 'true',
    ORVEN_AUTH_MODE: 'local',
    ORVEN_LOCAL_AUTH_SECRET: TEST_AUTH.secret,
    ORVEN_LOCAL_AUTH_ISSUER: TEST_AUTH.issuer,
    ORVEN_AUTH_AUDIENCE: TEST_AUTH.audience,
  });
  return createOrvenApplication(config, { logger: createNoopLogger() });
}

async function clientFor(subject: string): Promise<OrvenClient> {
  return createOrvenClient({ baseUrl, token: await signTestToken(subject) });
}

/**
 * Bearer users may create organizations only with an explicit platform grant
 * (ADR 0014). The first authenticated request creates the user; the grant is
 * then added like the operator CLI would.
 */
async function operatorFor(subject: string): Promise<OrvenClient> {
  const client = await clientFor(subject);
  await client.organizations.list();
  const repositories = createPostgresRepositories(database.db);
  const user = await database.db
    .selectFrom('users')
    .select('id')
    .where('issuer', '=', TEST_AUTH.issuer)
    .where('subject', '=', subject)
    .executeTakeFirstOrThrow();
  await repositories.platformGrants.grant({
    userId: user.id,
    permission: 'platform:create-organization',
    grantedBy: null,
    source: 'test',
  });
  return client;
}

async function expectStatus(promise: Promise<unknown>, status: number): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OrvenApiError);
  expect((error as OrvenApiError).status).toBe(status);
}

beforeAll(async () => {
  // Start from an empty database: the server itself must apply the migrations.
  database = await createTestDatabase({ migrate: false });
  mediaDir = await mkdtemp(join(tmpdir(), 'orven-media-'));
  application = startApplication(database.connectionString);
  await application.runtime.start();
  const address = application.address();
  if (!address) throw new Error('Server did not start listening');
  baseUrl = `http://127.0.0.1:${String(address.port)}`;
});

afterAll(async () => {
  if (application.runtime.state === 'running') await application.runtime.stop();
  await database.dispose();
  await rm(mediaDir, { recursive: true, force: true });
});

describe('vertical slice', () => {
  it('serves health and readiness over HTTP', async () => {
    expect(await (await fetch(`${baseUrl}/health/ready`)).json()).toEqual({ status: 'ready' });
  });

  it('creates organization → brand → location → dish and retrieves the dish via REST', async () => {
    const alice = await operatorFor('alice');
    const organization = await alice.organizations.create(fixtures.organization());
    const brand = await alice.brands.create(organization.id, { name: 'Alpenblick' });
    const location = await alice.locations.create(organization.id, brand.id, fixtures.location());
    expect(location).toMatchObject({
      brandId: brand.id,
      organizationId: organization.id,
      timeZone: 'Europe/Berlin',
    });

    const created = await alice.dishes.create(
      organization.id,
      fixtures.dish({ brandId: brand.id }),
    );
    const fetched = await alice.dishes.get(organization.id, created.id);
    expect(fetched).toEqual(created);
    expect(fetched).toMatchObject({
      name: 'Kaspressknödel',
      slug: 'kaspressknodel',
      allergens: ['eggs', 'gluten', 'milk'],
      basePrice: { amountMinor: 1490, currency: 'EUR' },
      status: 'draft',
    });

    // The raw HTTP response is what any frontend framework would consume.
    const response = await fetch(
      `${baseUrl}/v1/organizations/${organization.id}/dishes/${created.id}`,
      {
        headers: { authorization: `Bearer ${await signTestToken('alice')}` },
      },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual(created);

    const listed = await alice.locations.list(organization.id, { brandId: brand.id });
    expect(listed.data.map((entry) => entry.id)).toEqual([location.id]);
  });

  it('persists data across server restarts', async () => {
    const alice = await operatorFor('alice');
    const organization = await alice.organizations.create({ name: 'Persistent Bistro' });
    const dish = await alice.dishes.create(organization.id, { name: 'Gulasch' });

    await application.runtime.stop();
    application = startApplication(database.connectionString);
    await application.runtime.start();
    baseUrl = `http://127.0.0.1:${String(application.address()?.port)}`;

    const again = await clientFor('alice');
    await expect(again.dishes.get(organization.id, dish.id)).resolves.toMatchObject({
      name: 'Gulasch',
    });
  });
});

describe('tenant isolation (server-side)', () => {
  it('prevents one organization from reading or changing another organization’s data', async () => {
    const alice = await operatorFor('alice-tenant');
    const bob = await operatorFor('bob-tenant');
    const orgA = await alice.organizations.create({ name: 'Tenant A' });
    const orgB = await bob.organizations.create({ name: 'Tenant B' });
    const brandB = await bob.brands.create(orgB.id, { name: 'Brand B' });
    const dishB = await bob.dishes.create(orgB.id, { name: 'Secret sauce', brandId: brandB.id });

    expect((await alice.organizations.list()).data.map((org) => org.id)).toEqual([orgA.id]);
    await expectStatus(alice.organizations.get(orgB.id), 404);
    await expectStatus(alice.dishes.list(orgB.id), 404);
    await expectStatus(alice.dishes.get(orgB.id, dishB.id), 404);
    await expectStatus(alice.dishes.get(orgA.id, dishB.id), 404);
    await expectStatus(alice.dishes.update(orgA.id, dishB.id, { name: 'Stolen' }), 404);
    await expectStatus(alice.dishes.delete(orgB.id, dishB.id), 404);
    await expectStatus(alice.dishes.create(orgA.id, { name: 'Injected', brandId: brandB.id }), 404);
    await expectStatus(alice.locations.create(orgA.id, brandB.id, fixtures.location()), 404);

    await expect(bob.dishes.get(orgB.id, dishB.id)).resolves.toMatchObject({
      name: 'Secret sauce',
    });
  });

  it('applies brand-scoped roles from the database', async () => {
    const owner = await operatorFor('owner-rbac');
    const organization = await owner.organizations.create({ name: 'RBAC Group' });
    const pizza = await owner.brands.create(organization.id, { name: 'Pizza' });
    const sushi = await owner.brands.create(organization.id, { name: 'Sushi' });
    await owner.dishes.create(organization.id, { name: 'Margherita', brandId: pizza.id });
    const nigiri = await owner.dishes.create(organization.id, {
      name: 'Nigiri',
      brandId: sushi.id,
    });

    // Provision the editor and grant a brand-scoped role directly in Orven's RBAC store.
    const repositories = createPostgresRepositories(database.db);
    const editorUser = await repositories.users.upsertFromIdentity({
      issuer: TEST_AUTH.issuer,
      subject: 'editor-rbac',
    });
    await repositories.roleAssignments.assign({
      userId: editorUser.id,
      role: 'editor',
      scope: brandScope(organization.id, pizza.id),
    });

    const editor = await clientFor('editor-rbac');
    expect((await editor.dishes.list(organization.id)).data.map((dish) => dish.name)).toEqual([
      'Margherita',
    ]);
    await expectStatus(editor.dishes.get(organization.id, nigiri.id), 403);
    await expectStatus(
      editor.dishes.create(organization.id, { name: 'Maki', brandId: sushi.id }),
      403,
    );
    await expectStatus(editor.brands.create(organization.id, { name: 'Burger' }), 403);
    await expect(
      editor.dishes.create(organization.id, { name: 'Calzone', brandId: pizza.id }),
    ).resolves.toMatchObject({
      brandId: pizza.id,
    });
  });

  it('rejects unauthenticated and forged requests', async () => {
    const anonymous = createOrvenClient({ baseUrl });
    await expectStatus(anonymous.organizations.list(), 401);
    const forged = createOrvenClient({ baseUrl, token: `${await signTestToken('alice')}x` });
    await expectStatus(forged.organizations.list(), 401);
  });
});
