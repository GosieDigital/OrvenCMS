import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, brandScope, generateId, locationScope } from '@orven/core';
import type { Dish, Location } from '@orven/gastronomy';
import { sql } from 'kysely';
import {
  createPostgresRepositories,
  migrateDown,
  migrateToLatest,
  migrationStatus,
  type PostgresRepositories,
} from './index.js';
import { createTestDatabase, type TestDatabase } from './testing/index.js';

let database: TestDatabase;
let repos: PostgresRepositories;

beforeAll(async () => {
  database = await createTestDatabase();
  repos = createPostgresRepositories(database.db);
});

afterAll(async () => {
  await database.dispose();
});

const now = () => new Date();

async function createOrganization(ownerSubject: string) {
  const user = await repos.users.upsertFromIdentity({ issuer: 'test', subject: ownerSubject });
  const organization = await repos.gastronomy.organizations.create(
    {
      id: generateId(),
      name: `Org ${ownerSubject}`,
      slug: `org-${ownerSubject}-${generateId().slice(-6)}`,
      defaultLocale: 'en',
      defaultCurrency: 'EUR',
      revision: 1,
      createdAt: now(),
      updatedAt: now(),
    },
    { userId: user.id },
  );
  const brand = await repos.gastronomy.brands.create({
    id: generateId(),
    organizationId: organization.id,
    name: 'Brand',
    slug: 'brand',
    description: null,
    revision: 1,
    archivedAt: null,
    createdAt: now(),
    updatedAt: now(),
  });
  return { user, organization, brand };
}

function dish(organizationId: string, brandId: string | null, slug: string): Dish {
  return {
    id: generateId(),
    organizationId,
    brandId,
    name: slug,
    slug,
    description: null,
    allergens: ['gluten', 'milk'],
    dietaryTags: ['vegetarian'],
    basePrice: { amountMinor: 990, currency: 'EUR' },
    status: 'draft',
    publishedAt: null,
    revision: 1,
    publishedVersion: null,
    publishedRevision: null,
    createdAt: now(),
    updatedAt: now(),
  };
}

describe('migrations', () => {
  const tableCount = async (table: string) => {
    const result = await sql<{ count: string }>`
      select count(*)::text as count from information_schema.tables
      where table_schema = current_schema() and table_name = ${table}`.execute(database.db);
    return result.rows[0]?.count;
  };

  it('are applied and reversible', async () => {
    const status = await migrationStatus(database.db);
    expect(status.map((migration) => migration.name)).toEqual([
      '0001_initial',
      '0002_setup_auth_content',
      '0003_published_slug',
      '0004_media_scope',
      '0005_platform_grants',
      '0006_dish_publication',
      '0007_hospitality_lifecycle',
      '0008_known_devices',
      '0009_rate_limit_counters',
    ]);
    expect(status.every((migration) => migration.executedAt instanceof Date)).toBe(true);

    expect(await migrateDown(database.db)).toEqual(['Down 0009_rate_limit_counters']);

    expect(await migrateDown(database.db)).toEqual(['Down 0008_known_devices']);

    expect(await migrateDown(database.db)).toEqual(['Down 0007_hospitality_lifecycle']);
    expect(await migrateDown(database.db)).toEqual(['Down 0006_dish_publication']);
    expect(await tableCount('dish_versions')).toBe('0');
    expect(await migrateDown(database.db)).toEqual(['Down 0005_platform_grants']);
    expect(await migrateDown(database.db)).toEqual(['Down 0004_media_scope']);
    expect(await migrateDown(database.db)).toEqual(['Down 0003_published_slug']);
    expect(await migrateDown(database.db)).toEqual(['Down 0002_setup_auth_content']);
    expect(await tableCount('content_entries')).toBe('0');
    expect(await tableCount('dishes')).toBe('1');
    expect(await migrateDown(database.db)).toEqual(['Down 0001_initial']);
    expect(await tableCount('dishes')).toBe('0');

    expect(await migrateToLatest(database.db)).toEqual([
      'Up 0001_initial',
      'Up 0002_setup_auth_content',
      'Up 0003_published_slug',
      'Up 0004_media_scope',
      'Up 0005_platform_grants',
      'Up 0006_dish_publication',
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);
    expect(await migrateToLatest(database.db)).toEqual([]);
  });
});

describe('PostgreSQL repositories', () => {
  it('creates an organization together with its owner assignment', async () => {
    const { user, organization } = await createOrganization('owner1');
    const assignments = await repos.roleAssignments.listForUser(user.id);
    expect(assignments).toEqual([
      expect.objectContaining({
        role: 'owner',
        scope: { level: 'organization', organizationId: organization.id },
      }),
    ]);
  });

  it('upserts users by issuer and subject', async () => {
    const first = await repos.users.upsertFromIdentity({
      issuer: 'idp',
      subject: 'u',
      email: 'u@example.com',
    });
    const second = await repos.users.upsertFromIdentity({ issuer: 'idp', subject: 'u', name: 'U' });
    expect(second).toEqual({ ...first, displayName: 'U' });
  });

  it('SEC-07: forgets an email the provider no longer verifies, keeps it when omitted', async () => {
    const subject = `sec07-${generateId()}`;
    const user = await repos.users.upsertFromIdentity({
      issuer: 'idp',
      subject,
      email: 'old@example.com',
    });
    // Omitted claim: stored address kept.
    expect(await repos.users.upsertFromIdentity({ issuer: 'idp', subject })).toMatchObject({
      id: user.id,
      email: 'old@example.com',
    });
    // New verified address replaces it.
    expect(
      await repos.users.upsertFromIdentity({ issuer: 'idp', subject, email: 'new@example.com' }),
    ).toMatchObject({ email: 'new@example.com' });
    // Reported but unverified (null): cleared, and no longer found by address.
    expect(
      await repos.users.upsertFromIdentity({ issuer: 'idp', subject, email: null }),
    ).toMatchObject({ id: user.id, email: null });
    const holders = await repos.accounts.findUsersByEmail('new@example.com');
    expect(holders.map((holder) => holder.id)).not.toContain(user.id);
  });

  it('round-trips locations with JSON columns', async () => {
    const { organization, brand } = await createOrganization('loc');
    const location: Location = {
      id: generateId(),
      organizationId: organization.id,
      brandId: brand.id,
      name: 'Main',
      slug: 'main',
      timeZone: 'Europe/Vienna',
      address: {
        line1: 'Ring 1',
        line2: null,
        postalCode: '1010',
        city: 'Wien',
        region: null,
        countryCode: 'AT',
      },
      openingHours: [{ day: 'friday', opens: '18:00', closes: '02:00' }],
      revision: 1,
      archivedAt: null,
      createdAt: now(),
      updatedAt: now(),
    };
    await repos.gastronomy.locations.create(location);
    await expect(
      repos.gastronomy.locations.findById(organization.id, location.id),
    ).resolves.toEqual(location);
  });

  it('round-trips dishes, updates and deletes them', async () => {
    const { organization, brand } = await createOrganization('dish');
    const created = await repos.gastronomy.dishes.create(dish(organization.id, brand.id, 'pasta'));
    expect(await repos.gastronomy.dishes.findById(organization.id, created.id)).toEqual(created);
    const updated = await repos.gastronomy.dishes.update(
      { ...created, basePrice: null, revision: 2 },
      created.revision,
    );
    expect(updated.basePrice).toBeNull();
    await repos.gastronomy.dishes.delete(organization.id, created.id, updated.revision);
    expect(await repos.gastronomy.dishes.findById(organization.id, created.id)).toBeNull();
  });

  it('translates duplicate slugs into ConflictError', async () => {
    const { organization } = await createOrganization('dup');
    await repos.gastronomy.dishes.create(dish(organization.id, null, 'soup'));
    await expect(
      repos.gastronomy.dishes.create(dish(organization.id, null, 'soup')),
    ).rejects.toMatchObject({
      name: 'ConflictError',
      reason: 'slug_taken',
      details: { field: 'slug' },
    });
  });

  it('applies access filters and pagination in SQL', async () => {
    const { organization, brand } = await createOrganization('filter');
    const otherBrand = await repos.gastronomy.brands.create({
      id: generateId(),
      organizationId: organization.id,
      name: 'Other',
      slug: 'other',
      description: null,
      revision: 1,
      archivedAt: null,
      createdAt: now(),
      updatedAt: now(),
    });
    for (const slug of ['a', 'b', 'c'])
      await repos.gastronomy.dishes.create(dish(organization.id, brand.id, slug));
    await repos.gastronomy.dishes.create(dish(organization.id, otherBrand.id, 'd'));
    await repos.gastronomy.dishes.create(dish(organization.id, null, 'e'));

    const all = await repos.gastronomy.dishes.list(organization.id, {}, {}, { limit: 10 });
    expect(all.items.map((item) => item.slug)).toEqual(['a', 'b', 'c', 'd', 'e']);
    const restricted = await repos.gastronomy.dishes.list(
      organization.id,
      {},
      { brandIds: [brand.id] },
      { limit: 2 },
    );
    expect(restricted.items.map((item) => item.slug)).toEqual(['a', 'b']);
    const next = await repos.gastronomy.dishes.list(
      organization.id,
      {},
      { brandIds: [brand.id] },
      { limit: 2, cursor: restricted.nextCursor ?? undefined },
    );
    expect(next).toEqual({ items: [expect.objectContaining({ slug: 'c' })], nextCursor: null });
    const none = await repos.gastronomy.dishes.list(
      organization.id,
      {},
      { brandIds: [] },
      { limit: 10 },
    );
    expect(none.items).toEqual([]);
  });
});

describe('database-level tenant integrity', () => {
  it('rejects a dish that references a brand of another organization', async () => {
    const a = await createOrganization('tenant-a');
    const b = await createOrganization('tenant-b');
    await expect(
      repos.gastronomy.dishes.create(dish(a.organization.id, b.brand.id, 'x')),
    ).rejects.toMatchObject({ name: 'ConflictError', reason: 'reference_conflict' });
  });

  it('never returns records through another organization id', async () => {
    const a = await createOrganization('iso-a');
    const b = await createOrganization('iso-b');
    const dishOfB = await repos.gastronomy.dishes.create(
      dish(b.organization.id, b.brand.id, 'secret'),
    );
    expect(await repos.gastronomy.dishes.findById(a.organization.id, dishOfB.id)).toBeNull();
    expect(await repos.gastronomy.brands.findById(a.organization.id, b.brand.id)).toBeNull();
    const list = await repos.gastronomy.dishes.list(a.organization.id, {}, {}, { limit: 50 });
    expect(list.items.find((item) => item.id === dishOfB.id)).toBeUndefined();
  });

  it('rejects role assignments whose location belongs to another brand', async () => {
    const a = await createOrganization('ra');
    const otherBrand = await repos.gastronomy.brands.create({
      id: generateId(),
      organizationId: a.organization.id,
      name: 'B2',
      slug: 'b2',
      description: null,
      revision: 1,
      archivedAt: null,
      createdAt: now(),
      updatedAt: now(),
    });
    const location = await repos.gastronomy.locations.create({
      id: generateId(),
      organizationId: a.organization.id,
      brandId: otherBrand.id,
      name: 'L',
      slug: 'l',
      timeZone: 'UTC',
      address: {
        line1: 'x',
        line2: null,
        postalCode: '1',
        city: 'c',
        region: null,
        countryCode: 'DE',
      },
      openingHours: [],
      revision: 1,
      archivedAt: null,
      createdAt: now(),
      updatedAt: now(),
    });
    await expect(
      repos.roleAssignments.assign({
        userId: a.user.id,
        role: 'viewer',
        scope: locationScope(a.organization.id, a.brand.id, location.id),
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      repos.roleAssignments.assign({
        userId: a.user.id,
        role: 'editor',
        scope: brandScope(a.organization.id, otherBrand.id),
      }),
    ).resolves.toMatchObject({ role: 'editor' });
  });
});
