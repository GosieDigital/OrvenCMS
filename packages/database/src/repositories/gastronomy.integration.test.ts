import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, generateId } from '@orven/core';
import { snapshotOf, type Dish, type DishVersion } from '@orven/gastronomy';
import { sql } from 'kysely';
import { createPostgresRepositories, type PostgresRepositories } from '../index.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';

/**
 * Dish publication model on PostgreSQL (ADR 0015, GAS-02, DB-03): compare-and-
 * set writes, atomic publication, delivery from snapshots, schema invariants
 * and tenant boundaries.
 */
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

async function organization(label: string) {
  const user = await repos.users.upsertFromIdentity({ issuer: 'test', subject: label });
  const created = await repos.gastronomy.organizations.create(
    {
      id: generateId(),
      name: label,
      slug: `${label}-${generateId().slice(-8)}`,
      defaultLocale: 'en',
      defaultCurrency: 'EUR',
      revision: 1,
      createdAt: now(),
      updatedAt: now(),
    },
    { userId: user.id },
  );
  return { organizationId: created.id, userId: user.id };
}

function draft(organizationId: string, slug: string): Dish {
  return {
    id: generateId(),
    organizationId,
    brandId: null,
    name: slug,
    slug,
    description: null,
    allergens: ['gluten'],
    dietaryTags: [],
    basePrice: { amountMinor: 900, currency: 'EUR' },
    status: 'draft',
    publishedAt: null,
    revision: 1,
    publishedVersion: null,
    publishedRevision: null,
    createdAt: now(),
    updatedAt: now(),
  };
}

/** The values the service would write when publishing `dish` as `version`. */
function publication(dish: Dish, version: number, userId: string | null) {
  const at = now();
  const next: Dish = {
    ...dish,
    status: 'published',
    publishedAt: at,
    revision: dish.revision + 1,
    publishedVersion: version,
    publishedRevision: dish.revision + 1,
    updatedAt: at,
  };
  const snapshot: DishVersion = {
    organizationId: dish.organizationId,
    dishId: dish.id,
    version,
    snapshot: snapshotOf(next),
    publishedBy: userId,
    publishedAt: at,
  };
  return { next, snapshot };
}

describe('dish repository: compare-and-set (DB-03)', () => {
  it('rejects stale updates and deletes, and updates of missing rows', async () => {
    const { organizationId } = await organization('cas');
    const dish = await repos.gastronomy.dishes.create(draft(organizationId, 'soup'));
    const updated = await repos.gastronomy.dishes.update({ ...dish, name: 'A', revision: 2 }, 1);
    expect(updated).toMatchObject({ name: 'A', revision: 2 });
    await expect(
      repos.gastronomy.dishes.update({ ...dish, name: 'B', revision: 2 }, 1),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(repos.gastronomy.dishes.delete(organizationId, dish.id, 1)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect((await repos.gastronomy.dishes.findById(organizationId, dish.id))?.name).toBe('A');
    await repos.gastronomy.dishes.delete(organizationId, dish.id, 2);
    await expect(
      repos.gastronomy.dishes.update({ ...dish, revision: 3 }, 2),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('lets exactly one of many concurrent writes from the same revision win', async () => {
    const { organizationId } = await organization('race');
    const dish = await repos.gastronomy.dishes.create(draft(organizationId, 'race'));
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) =>
        repos.gastronomy.dishes.update({ ...dish, name: `writer-${index}`, revision: 2 }, 1),
      ),
    );
    const winners = results.filter((result) => result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(ConflictError);
    }
    const stored = await repos.gastronomy.dishes.findById(organizationId, dish.id);
    expect(stored?.revision).toBe(2);
    expect(stored?.name).toBe(winners[0]?.status === 'fulfilled' ? winners[0].value.name : null);
  });

  it('publishes once when publications race, with one snapshot', async () => {
    const { organizationId, userId } = await organization('publish-race');
    const dish = await repos.gastronomy.dishes.create(draft(organizationId, 'pub'));
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => {
        const { next, snapshot } = publication(dish, 1, userId);
        return repos.gastronomy.dishes.publish(next, snapshot, dish.revision);
      }),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await repos.gastronomy.dishes.listVersions(organizationId, dish.id)).toHaveLength(1);
  });

  it('a racing update and publish never deliver content that was not published', async () => {
    const { organizationId, userId } = await organization('update-publish');
    const dish = await repos.gastronomy.dishes.create(draft(organizationId, 'mix'));
    const { next, snapshot } = publication(dish, 1, userId);
    const results = await Promise.allSettled([
      repos.gastronomy.dishes.update(
        { ...dish, allergens: ['peanuts'], revision: dish.revision + 1 },
        dish.revision,
      ),
      repos.gastronomy.dishes.publish(next, snapshot, dish.revision),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const delivered = await repos.gastronomy.dishes.findPublishedByIds(organizationId, [dish.id]);
    // Either nothing is published, or exactly the published snapshot (never the racing edit).
    for (const published of delivered) expect(published.snapshot.allergens).toEqual(['gluten']);
  });
});

describe('dish repository: snapshots and delivery (GAS-02)', () => {
  it('delivers the latest snapshot, not the working copy, and only while published', async () => {
    const { organizationId, userId } = await organization('delivery');
    const dish = await repos.gastronomy.dishes.create(draft(organizationId, 'pasta'));
    const first = publication(dish, 1, userId);
    const published = await repos.gastronomy.dishes.publish(
      first.next,
      first.snapshot,
      dish.revision,
    );
    // An edit of the working copy after publication …
    const edited = await repos.gastronomy.dishes.update(
      { ...published, allergens: ['peanuts'], name: 'Changed', revision: published.revision + 1 },
      published.revision,
    );
    // … is not delivered.
    const delivered = await repos.gastronomy.dishes.findPublishedByIds(organizationId, [dish.id]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      id: dish.id,
      version: 1,
      snapshot: { name: 'pasta', allergens: ['gluten'] },
    });
    const second = publication(edited, 2, userId);
    await repos.gastronomy.dishes.publish(second.next, second.snapshot, edited.revision);
    const redelivered = await repos.gastronomy.dishes.findPublishedByIds(organizationId, [dish.id]);
    expect(redelivered[0]?.snapshot).toMatchObject({ name: 'Changed', allergens: ['peanuts'] });
    const versions = await repos.gastronomy.dishes.listVersions(organizationId, dish.id);
    expect(versions.map((version) => version.version)).toEqual([2, 1]);
    expect(versions[1]?.snapshot.allergens).toEqual(['gluten']);

    const current = await repos.gastronomy.dishes.findById(organizationId, dish.id);
    if (!current) throw new Error('missing');
    await repos.gastronomy.dishes.update(
      { ...current, status: 'unpublished', revision: current.revision + 1 },
      current.revision,
    );
    expect(await repos.gastronomy.dishes.findPublishedByIds(organizationId, [dish.id])).toEqual([]);
    expect(await repos.gastronomy.dishes.listVersions(organizationId, dish.id)).toHaveLength(2);
  });

  it('rolls back the working copy when the snapshot cannot be written', async () => {
    const { organizationId, userId } = await organization('atomic');
    const dish = await repos.gastronomy.dishes.create(draft(organizationId, 'atomic'));
    const first = publication(dish, 1, userId);
    const published = await repos.gastronomy.dishes.publish(
      first.next,
      first.snapshot,
      dish.revision,
    );
    // A second publication that reuses version 1 violates the primary key.
    const again = publication({ ...published, name: 'Never saved' }, 1, userId);
    await expect(
      repos.gastronomy.dishes.publish(again.next, again.snapshot, published.revision),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await repos.gastronomy.dishes.findById(organizationId, dish.id)).toMatchObject({
      name: 'atomic',
      revision: published.revision,
    });
  });

  it('deletes snapshots with their dish', async () => {
    const { organizationId, userId } = await organization('cascade');
    const dish = draft(organizationId, 'cascade');
    const first = publication(dish, 1, userId);
    const created = await repos.gastronomy.dishes.create(
      { ...first.next, revision: 1, publishedRevision: 1 },
      first.snapshot,
    );
    expect(await repos.gastronomy.dishes.listVersions(organizationId, created.id)).toHaveLength(1);
    await repos.gastronomy.dishes.delete(organizationId, created.id, created.revision);
    const rows = await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM dish_versions WHERE dish_id = ${created.id}`.execute(
      database.db,
    );
    expect(rows.rows[0]?.n).toBe(0);
  });

  it('never reads snapshots or deliveries through another organization', async () => {
    const own = await organization('own');
    const other = await organization('other');
    const dish = draft(own.organizationId, 'mine');
    const first = publication(dish, 1, own.userId);
    await repos.gastronomy.dishes.create(
      { ...first.next, revision: 1, publishedRevision: 1 },
      first.snapshot,
    );
    expect(
      await repos.gastronomy.dishes.findPublishedByIds(other.organizationId, [dish.id]),
    ).toEqual([]);
    expect(await repos.gastronomy.dishes.listVersions(other.organizationId, dish.id)).toEqual([]);
    expect(await repos.gastronomy.dishes.findVersion(other.organizationId, dish.id, 1)).toBeNull();
    await expect(
      repos.gastronomy.dishes.delete(other.organizationId, dish.id, 1),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(
      await repos.gastronomy.dishes.findVersion(own.organizationId, dish.id, 1),
    ).not.toBeNull();
  });
});

describe('dish repository: snapshot brands for capabilities (P3-07)', () => {
  const brand = (organizationId: string, slug: string) =>
    repos.gastronomy.brands.create({
      id: generateId(),
      organizationId,
      name: slug,
      slug,
      description: null,
      revision: 1,
      archivedAt: null,
      createdAt: now(),
      updatedAt: now(),
    });

  it('returns the brand of the published snapshot for any status, in one query', async () => {
    const { organizationId, userId } = await organization('capabilities');
    const brandA = await brand(organizationId, 'cap-a');
    const brandB = await brand(organizationId, 'cap-b');
    // Published under brand A, then the working copy moves to brand B.
    const moved = await repos.gastronomy.dishes.create({
      ...draft(organizationId, 'moved'),
      brandId: brandA.id,
    });
    const first = publication(moved, 1, userId);
    const published = await repos.gastronomy.dishes.publish(first.next, first.snapshot, 1);
    await repos.gastronomy.dishes.update(
      { ...published, brandId: brandB.id, revision: published.revision + 1 },
      published.revision,
    );
    // Organization-wide and then unpublished: the snapshot brand is null and kept.
    const orgWide = await repos.gastronomy.dishes.create(draft(organizationId, 'org-wide'));
    const second = publication(orgWide, 1, userId);
    const orgPublished = await repos.gastronomy.dishes.publish(second.next, second.snapshot, 1);
    await repos.gastronomy.dishes.update(
      { ...orgPublished, status: 'unpublished', revision: orgPublished.revision + 1 },
      orgPublished.revision,
    );
    const neverPublished = await repos.gastronomy.dishes.create(draft(organizationId, 'draft'));

    const brands = await repos.gastronomy.dishes.findPublishedBrands(organizationId, [
      moved.id,
      orgWide.id,
      neverPublished.id,
      'not-a-uuid',
    ]);
    expect(brands).toEqual(
      new Map<string, string | null>([
        [moved.id, brandA.id],
        [orgWide.id, null],
      ]),
    );
    expect(await repos.gastronomy.dishes.findPublishedBrands(organizationId, [])).toEqual(
      new Map(),
    );
    const other = await organization('capabilities-other');
    expect(
      await repos.gastronomy.dishes.findPublishedBrands(other.organizationId, [moved.id]),
    ).toEqual(new Map());
  });
});

describe('dish schema invariants', () => {
  it('rejects published or unpublished dishes without a snapshot, and the legacy status', async () => {
    const { organizationId } = await organization('checks');
    const insert = (status: string, publishedVersion: number | null) =>
      sql`
        INSERT INTO dishes (id, organization_id, name, slug, status, published_version,
          published_revision)
        VALUES (${generateId()}, ${organizationId}, 'X', ${`x-${generateId()}`}, ${status},
          ${publishedVersion}, ${publishedVersion})`.execute(database.db);
    await expect(insert('published', null)).rejects.toThrow(/dishes_publication_check/);
    await expect(insert('unpublished', null)).rejects.toThrow(/dishes_publication_check/);
    await expect(insert('draft', 1)).rejects.toThrow(/dishes_publication_check/);
    await expect(insert('archived', 1)).rejects.toThrow(/dishes_status_check/);
    await expect(insert('draft', null)).resolves.toBeDefined();
  });

  it('rejects a snapshot that claims another organization', async () => {
    const own = await organization('fk-own');
    const other = await organization('fk-other');
    const dish = await repos.gastronomy.dishes.create(draft(own.organizationId, 'fk'));
    await expect(
      sql`
        INSERT INTO dish_versions (organization_id, dish_id, version, snapshot, published_at)
        VALUES (${other.organizationId}, ${dish.id}, 1, '{}'::jsonb, now())`.execute(database.db),
    ).rejects.toThrow(/dish_versions_dish_fkey/);
  });
});
