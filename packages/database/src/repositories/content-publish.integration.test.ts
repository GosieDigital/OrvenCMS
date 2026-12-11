import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  coreContentModule,
  createContentService,
  createSchemaRegistry,
  type ContentService,
} from '@orven/content';
import { ConflictError, generateId, organizationScope } from '@orven/core';
import { createTenantContext, type TenantContext } from '@orven/permissions';
import { createPostgresRepositories, type PostgresRepositories } from '../index.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';

/**
 * Content publishing concurrency on PostgreSQL (DB-01): publishing advances the
 * revision inside the compare-and-set that stores the version, so a save or a
 * second publish based on the pre-publish revision fails with a conflict instead
 * of silently reverting or duplicating the publication.
 */
let database: TestDatabase;
let repos: PostgresRepositories;
let content: ContentService;

beforeAll(async () => {
  database = await createTestDatabase();
  repos = createPostgresRepositories(database.db);
  content = createContentService({
    registry: createSchemaRegistry().use(coreContentModule).seal(),
    entries: repos.contentEntries,
    resolvers: [],
    // Organization-level entries only; scope resolution is not under test here.
    resolveScope: (organizationId) => Promise.resolve(organizationScope(organizationId)),
  });
});

afterAll(async () => {
  await database.dispose();
});

async function owner(): Promise<TenantContext> {
  const user = await repos.users.upsertFromIdentity({ issuer: 'test', subject: generateId() });
  const organization = await repos.gastronomy.organizations.create(
    {
      id: generateId(),
      name: 'Publish race',
      slug: `publish-race-${generateId().slice(-8)}`,
      defaultLocale: 'en',
      defaultCurrency: 'EUR',
      revision: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    { userId: user.id },
  );
  return createTenantContext(
    {
      userId: user.id,
      assignments: [
        {
          id: generateId(),
          userId: user.id,
          role: 'owner',
          scope: organizationScope(organization.id),
        },
      ],
    },
    organization.id,
    { auth: { method: 'session' } },
  );
}

const page = (slug: string) => ({
  contentType: 'page',
  locale: 'en',
  title: 'Home',
  slug,
  template: 'standard',
  data: { layout: [{ id: generateId(), type: 'hero', version: 1, data: { heading: 'Welcome' } }] },
});

describe('content publishing concurrency (PostgreSQL, DB-01)', () => {
  it('publishing advances the revision and stores the version under it', async () => {
    const tenant = await owner();
    const draft = await content.entries.create(tenant, page('home'));
    const published = await content.entries.publish(tenant, draft.id, {
      revision: draft.revision,
    });
    expect(published.revision).toBe(draft.revision + 1);
    expect(published.publishedRevision).toBe(published.revision);
    const versions = await content.entries.versions(tenant, draft.id);
    expect(versions.map((version) => version.revision)).toEqual([published.revision]);
  });

  it('a save that loaded the entry before a publish is rejected and the publication stays', async () => {
    const tenant = await owner();
    const draft = await content.entries.create(tenant, page('home'));
    // Editor A loaded `draft`; editor B publishes it.
    await content.entries.publish(tenant, draft.id, { revision: draft.revision });
    // Repository level: the stale row (all columns, including the empty publication)
    // must not be written back.
    const stale = { ...draft, title: 'Stale save', revision: draft.revision + 1 };
    await expect(repos.contentEntries.update(stale, draft.revision)).rejects.toThrow(ConflictError);
    // Service level: the same save through the API path.
    await expect(
      content.entries.update(tenant, draft.id, { revision: draft.revision, title: 'Stale save' }),
    ).rejects.toThrow(ConflictError);
    const current = await content.entries.get(tenant, draft.id);
    expect(current).toMatchObject({ status: 'published', title: 'Home' });
    expect(current.publishedData).not.toBeNull();
    const delivered = await content.delivery.get(tenant.organizationId, {
      contentType: 'page',
      locale: 'en',
      slug: 'home',
    });
    expect(delivered.entry.title).toBe('Home');
  });

  it('two concurrent publishes of the same revision: one succeeds, one conflicts, one version', async () => {
    const tenant = await owner();
    const draft = await content.entries.create(tenant, page('home'));
    const results = await Promise.allSettled([
      content.entries.publish(tenant, draft.id, { revision: draft.revision }),
      content.entries.publish(tenant, draft.id, { revision: draft.revision }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ConflictError);
    expect(await content.entries.versions(tenant, draft.id)).toHaveLength(1);
  });

  it('racing publish and save never loses the publication (50 rounds)', async () => {
    const tenant = await owner();
    for (let round = 0; round < 50; round += 1) {
      const draft = await content.entries.create(tenant, page(`race-${String(round)}`));
      const [publish, save] = await Promise.allSettled([
        content.entries.publish(tenant, draft.id, { revision: draft.revision }),
        content.entries.update(tenant, draft.id, {
          revision: draft.revision,
          title: `Saved ${String(round)}`,
        }),
      ]);
      // Exactly one of the two writes based on the same revision wins.
      expect([publish.status, save.status].sort()).toEqual(['fulfilled', 'rejected']);
      const current = await content.entries.get(tenant, draft.id);
      if (publish.status === 'fulfilled') {
        // The publication is intact: the losing save did not overwrite it.
        expect(current.status).toBe('published');
        expect(current.publishedData).not.toBeNull();
        expect(current.publishedRevision).toBe(current.revision);
        expect(current.title).toBe('Home');
      } else {
        expect(publish.reason).toBeInstanceOf(ConflictError);
        expect(current.status).toBe('draft');
        expect(current.title).toBe(`Saved ${String(round)}`);
      }
      const versions = await content.entries.versions(tenant, draft.id);
      expect(versions).toHaveLength(publish.status === 'fulfilled' ? 1 : 0);
    }
  });
});
