import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ContentEntry, ContentEntryVersion, MediaAsset } from '@orven/content';
import { ConflictError, generateId } from '@orven/core';
import { createPostgresRepositories, type PostgresRepositories } from '../index.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';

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

/** Shape of a ConflictError with the given message and stable reason (details are not compared). */
const conflict = (message: string, reason: string) => ({
  name: 'ConflictError',
  code: 'conflict',
  message,
  reason,
});

async function createTenant(name: string) {
  const owner = await repos.users.upsertFromIdentity({ issuer: 'test', subject: generateId() });
  const organization = await repos.gastronomy.organizations.create(
    {
      id: generateId(),
      name,
      slug: `${name}-${generateId().slice(-8)}`,
      defaultLocale: 'en',
      defaultCurrency: 'EUR',
      revision: 1,
      createdAt: now(),
      updatedAt: now(),
    },
    { userId: owner.id },
  );
  const brand = async (slug: string) =>
    repos.gastronomy.brands.create({
      id: generateId(),
      organizationId: organization.id,
      name: slug,
      slug,
      description: null,
      revision: 1,
      archivedAt: null,
      createdAt: now(),
      updatedAt: now(),
    });
  const brandA = await brand('brand-a');
  const brandB = await brand('brand-b');
  const location = await repos.gastronomy.locations.create({
    id: generateId(),
    organizationId: organization.id,
    brandId: brandA.id,
    name: 'Main',
    slug: 'main',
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
  return { owner, organization, brandA, brandB, location };
}

function entry(organizationId: string, overrides: Partial<ContentEntry> = {}): ContentEntry {
  return {
    id: generateId(),
    organizationId,
    brandId: null,
    locationId: null,
    contentType: 'page',
    documentId: generateId(),
    locale: 'en',
    template: null,
    title: 'Home',
    slug: 'home',
    data: {
      headline: 'Hello',
      image_url: '/a.png',
      nested: { snake_key: [1, { deep_key: true }] },
    },
    schemaVersion: 1,
    revision: 1,
    status: 'draft',
    publishedData: null,
    publishedTitle: null,
    publishedSlug: null,
    publishedTemplate: null,
    publishedRevision: null,
    publishedAt: null,
    createdBy: null,
    updatedBy: null,
    createdAt: now(),
    updatedAt: now(),
    ...overrides,
  };
}

function versionOf(saved: ContentEntry): ContentEntryVersion {
  return {
    id: generateId(),
    organizationId: saved.organizationId,
    entryId: saved.id,
    revision: saved.revision,
    schemaVersion: saved.schemaVersion,
    template: saved.template,
    title: saved.title,
    slug: saved.slug,
    data: saved.data,
    publishedBy: null,
    publishedAt: now(),
  };
}

function published(current: ContentEntry): ContentEntry {
  return {
    ...current,
    revision: current.revision + 1,
    status: 'published',
    publishedData: current.data,
    publishedTitle: current.title,
    publishedSlug: current.slug,
    publishedTemplate: current.template,
    publishedRevision: current.revision + 1,
    publishedAt: now(),
    updatedAt: now(),
  };
}

describe('content entries', () => {
  it('round-trips entries with JSON data exactly (keys are not camel-cased)', async () => {
    const { organization } = await createTenant('roundtrip');
    const created = await repos.contentEntries.create(entry(organization.id));
    expect(created.data).toEqual({
      headline: 'Hello',
      image_url: '/a.png',
      nested: { snake_key: [1, { deep_key: true }] },
    });
    expect(await repos.contentEntries.findById(organization.id, created.id)).toEqual(created);
    expect(await repos.contentEntries.findById(organization.id, 'not-a-uuid')).toBeNull();
    expect(await repos.contentEntries.findByIds(organization.id, [])).toEqual([]);
    expect(
      await repos.contentEntries.findByIds(organization.id, [created.id, generateId(), 'x']),
    ).toEqual([created]);
  });

  it('rejects duplicate slugs, single entries and document locales with ConflictError', async () => {
    const { organization, brandA } = await createTenant('unique');
    const first = await repos.contentEntries.create(entry(organization.id, { slug: 'menu' }));

    await expect(
      repos.contentEntries.create(entry(organization.id, { slug: 'menu' })),
    ).rejects.toMatchObject(conflict('Slug already in use', 'slug_taken'));
    // Same slug in another scope or locale is fine.
    await repos.contentEntries.create(entry(organization.id, { slug: 'menu', brandId: brandA.id }));
    await repos.contentEntries.create(entry(organization.id, { slug: 'menu', locale: 'de' }));

    await repos.contentEntries.create(
      entry(organization.id, { contentType: 'footer', slug: null }),
    );
    await expect(
      repos.contentEntries.create(entry(organization.id, { contentType: 'footer', slug: null })),
    ).rejects.toMatchObject(conflict('A single entry already exists', 'single_entry_exists'));

    await expect(
      repos.contentEntries.create(
        entry(organization.id, { documentId: first.documentId, slug: 'other' }),
      ),
    ).rejects.toMatchObject(
      conflict('This document already exists in that locale', 'locale_exists'),
    );
  });

  it('rejects entries that reference a brand of another organization', async () => {
    const a = await createTenant('fk-a');
    const b = await createTenant('fk-b');
    await expect(
      repos.contentEntries.create(entry(a.organization.id, { brandId: b.brandA.id })),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('updates with optimistic concurrency', async () => {
    const { organization } = await createTenant('update');
    const created = await repos.contentEntries.create(entry(organization.id));
    const updated = await repos.contentEntries.update(
      { ...created, title: 'Changed', data: { a: 1 }, revision: 2 },
      1,
    );
    expect(updated).toMatchObject({ title: 'Changed', data: { a: 1 }, revision: 2 });
    expect(updated.createdAt).toEqual(created.createdAt);

    await expect(
      repos.contentEntries.update({ ...created, title: 'Stale', revision: 2 }, 1),
    ).rejects.toMatchObject({ code: 'conflict', reason: 'stale_revision' });
    expect(await repos.contentEntries.findById(organization.id, created.id)).toEqual(updated);

    // Unique violations on update are conflicts too.
    const other = await repos.contentEntries.create(entry(organization.id, { slug: 'other' }));
    await expect(
      repos.contentEntries.update({ ...other, slug: 'home', revision: 2 }, 1),
    ).rejects.toMatchObject(conflict('Slug already in use', 'slug_taken'));
  });

  it('publishes atomically and keeps a version history', async () => {
    const { organization } = await createTenant('publish');
    const created = await repos.contentEntries.create(entry(organization.id));
    const first = published(created);
    const saved = await repos.contentEntries.publish(first, versionOf(first), 1);
    expect(saved).toMatchObject({ status: 'published', revision: 2, publishedRevision: 2 });
    expect(saved.publishedData).toEqual(created.data);

    // Stale revision: neither the entry nor a version is written.
    const stale = { ...published(saved), revision: 3 };
    await expect(repos.contentEntries.publish(stale, versionOf(stale), 1)).rejects.toBeInstanceOf(
      ConflictError,
    );
    // Duplicate version revision: the entry update is rolled back.
    const duplicate = { ...published(saved), title: 'Rolled back' };
    await expect(
      repos.contentEntries.publish(duplicate, { ...versionOf(duplicate), revision: 2 }, 2),
    ).rejects.toMatchObject(conflict('This revision is already published', 'stale_revision'));
    expect(await repos.contentEntries.findById(organization.id, created.id)).toEqual(saved);

    const second = { ...published(saved), title: 'Second' };
    await repos.contentEntries.publish(second, versionOf(second), 2);
    const versions = await repos.contentEntries.listVersions(organization.id, created.id);
    expect(versions.map((version) => [version.revision, version.title])).toEqual([
      [3, 'Second'],
      [2, 'Home'],
    ]);
    expect(versions[1]?.data).toEqual(created.data);

    await repos.contentEntries.delete(organization.id, created.id);
    expect(await repos.contentEntries.findById(organization.id, created.id)).toBeNull();
    expect(await repos.contentEntries.listVersions(organization.id, created.id)).toEqual([]);
  });

  it('finds published entries by exact scope, slug and locale', async () => {
    const { organization, brandA, location } = await createTenant('find-published');
    const publish = async (overrides: Partial<ContentEntry>) => {
      const created = await repos.contentEntries.create(entry(organization.id, overrides));
      const next = published(created);
      return repos.contentEntries.publish(next, versionOf(next), created.revision);
    };
    const orgHome = await publish({});
    const brandHome = await publish({ brandId: brandA.id });
    const locationHome = await publish({ brandId: brandA.id, locationId: location.id });
    const footer = await publish({ contentType: 'footer', slug: null });
    await repos.contentEntries.create(entry(organization.id, { slug: 'draft-only' }));

    const lookup = (overrides: Partial<Parameters<typeof repos.contentEntries.findPublished>[1]>) =>
      repos.contentEntries.findPublished(organization.id, {
        contentType: 'page',
        locale: 'en',
        slug: 'home',
        brandId: null,
        locationId: null,
        ...overrides,
      });
    expect((await lookup({}))?.id).toBe(orgHome.id);
    expect((await lookup({ brandId: brandA.id }))?.id).toBe(brandHome.id);
    expect((await lookup({ brandId: brandA.id, locationId: location.id }))?.id).toBe(
      locationHome.id,
    );
    expect(await lookup({ locale: 'de' })).toBeNull();
    expect(await lookup({ slug: 'draft-only' })).toBeNull();
    expect(await lookup({ slug: null })).toBeNull();
    expect((await lookup({ contentType: 'footer', slug: null }))?.id).toBe(footer.id);
    expect(await lookup({ contentType: 'footer', slug: null, brandId: brandA.id })).toBeNull();

    const orgLevel = await repos.contentEntries.listPublished(
      organization.id,
      { contentType: 'page', locale: 'en', brandId: null, locationId: null },
      { limit: 10 },
    );
    expect(orgLevel.items.map((item) => item.id)).toEqual([orgHome.id]);
    const brandLevel = await repos.contentEntries.listPublished(
      organization.id,
      { contentType: 'page', locale: 'en', brandId: brandA.id, locationId: null },
      { limit: 10 },
    );
    expect(brandLevel.items.map((item) => item.id)).toEqual([brandHome.id]);
  });

  it('looks published entries up by the published slug, not the draft slug', async () => {
    const { organization } = await createTenant('published-slug');
    const created = await repos.contentEntries.create(entry(organization.id, { slug: 'menu' }));
    const live = await repos.contentEntries.publish(
      published(created),
      versionOf(published(created)),
      created.revision,
    );
    // Rename the draft slug without publishing.
    const renamed = await repos.contentEntries.update(
      { ...live, slug: 'speisekarte', revision: live.revision + 1 },
      live.revision,
    );
    expect(renamed).toMatchObject({ slug: 'speisekarte', publishedSlug: 'menu' });
    const lookup = (slug: string) =>
      repos.contentEntries.findPublished(organization.id, {
        contentType: 'page',
        locale: 'en',
        slug,
        brandId: null,
        locationId: null,
      });
    expect((await lookup('menu'))?.id).toBe(created.id);
    expect(await lookup('speisekarte')).toBeNull();

    // Another entry may take the freed draft slug, but cannot publish it while
    // the first entry still serves it publicly.
    const other = await repos.contentEntries.create(entry(organization.id, { slug: 'menu' }));
    await expect(
      repos.contentEntries.publish(published(other), versionOf(published(other)), other.revision),
    ).rejects.toMatchObject(
      conflict('Slug already in use by a published entry', 'published_slug_taken'),
    );
  });

  it('applies filters, access lists and keyset pagination in SQL', async () => {
    const { organization, brandA, brandB, location } = await createTenant('list');
    const orgEntry = await repos.contentEntries.create(entry(organization.id, { slug: 'org' }));
    const brandAEntry = await repos.contentEntries.create(
      entry(organization.id, { slug: 'brand-a', brandId: brandA.id }),
    );
    const brandBEntry = await repos.contentEntries.create(
      entry(organization.id, { slug: 'brand-b', brandId: brandB.id }),
    );
    const locationEntry = await repos.contentEntries.create(
      entry(organization.id, { slug: 'loc', brandId: brandA.id, locationId: location.id }),
    );
    const german = await repos.contentEntries.create(
      entry(organization.id, { slug: 'org', locale: 'de', documentId: orgEntry.documentId }),
    );
    await repos.contentEntries.create(entry(organization.id, { contentType: 'post', slug: 'p' }));

    const ids = async (
      access: Parameters<typeof repos.contentEntries.list>[2],
      filter: Partial<Parameters<typeof repos.contentEntries.list>[1]> = {},
    ) =>
      (
        await repos.contentEntries.list(
          organization.id,
          { contentType: 'page', ...filter },
          access,
          { limit: 50 },
        )
      ).items.map((item) => item.id);

    expect(await ids({})).toEqual([
      orgEntry.id,
      brandAEntry.id,
      brandBEntry.id,
      locationEntry.id,
      german.id,
    ]);
    expect(await ids({}, { locale: 'de' })).toEqual([german.id]);
    expect(await ids({}, { documentId: orgEntry.documentId, locale: 'en' })).toEqual([orgEntry.id]);
    expect(await ids({}, { brandId: brandA.id })).toEqual([brandAEntry.id, locationEntry.id]);
    expect(await ids({}, { locationId: location.id })).toEqual([locationEntry.id]);
    expect(await ids({}, { status: 'published' })).toEqual([]);

    expect(await ids({ brandIds: [brandA.id] })).toEqual([brandAEntry.id, locationEntry.id]);
    expect(await ids({ locationIds: [location.id] })).toEqual([locationEntry.id]);
    expect(await ids({ brandIds: [brandB.id], locationIds: [location.id] })).toEqual([
      brandBEntry.id,
      locationEntry.id,
    ]);
    expect(await ids({ brandIds: [] })).toEqual([]);
    expect(await ids({ brandIds: [], locationIds: [] })).toEqual([]);

    const firstPage = await repos.contentEntries.list(
      organization.id,
      { contentType: 'page' },
      {},
      { limit: 2 },
    );
    expect(firstPage.items.map((item) => item.id)).toEqual([orgEntry.id, brandAEntry.id]);
    expect(firstPage.nextCursor).toBe(brandAEntry.id);
    const secondPage = await repos.contentEntries.list(
      organization.id,
      { contentType: 'page' },
      {},
      { limit: 2, cursor: firstPage.nextCursor ?? undefined },
    );
    expect(secondPage.items.map((item) => item.id)).toEqual([brandBEntry.id, locationEntry.id]);
    const lastPage = await repos.contentEntries.list(
      organization.id,
      { contentType: 'page' },
      {},
      { limit: 2, cursor: secondPage.nextCursor ?? undefined },
    );
    expect(lastPage).toEqual({ items: [german], nextCursor: null });
  });

  it('finds ids referenced by draft or published data, inside one organization', async () => {
    const a = await createTenant('refs-a');
    const b = await createTenant('refs-b');
    const inDraft = generateId();
    const inPublished = generateId();
    await repos.contentEntries.create(
      entry(a.organization.id, { slug: 'refs-draft', data: { hero: { image: { id: inDraft } } } }),
    );
    const created = await repos.contentEntries.create(
      entry(a.organization.id, { slug: 'refs-published' }),
    );
    const next = { ...published(created), publishedData: { gallery: [{ id: inPublished }] } };
    await repos.contentEntries.publish(next, versionOf(next), 1);

    expect(await repos.contentEntries.referencesId(a.organization.id, inDraft)).toBe(true);
    expect(await repos.contentEntries.referencesId(a.organization.id, inPublished)).toBe(true);
    expect(await repos.contentEntries.referencesId(a.organization.id, generateId())).toBe(false);
    expect(await repos.contentEntries.referencesId(b.organization.id, inDraft)).toBe(false);
    expect(await repos.contentEntries.referencesId(a.organization.id, 'not-a-uuid')).toBe(false);
  });

  it('isolates organizations', async () => {
    const a = await createTenant('iso-a');
    const b = await createTenant('iso-b');
    const created = await repos.contentEntries.create(entry(b.organization.id));
    const next = published(created);
    const saved = await repos.contentEntries.publish(next, versionOf(next), 1);

    expect(await repos.contentEntries.findById(a.organization.id, saved.id)).toBeNull();
    expect(await repos.contentEntries.findByIds(a.organization.id, [saved.id])).toEqual([]);
    expect(
      (
        await repos.contentEntries.list(
          a.organization.id,
          { contentType: 'page' },
          {},
          {
            limit: 50,
          },
        )
      ).items,
    ).toEqual([]);
    expect(
      await repos.contentEntries.findPublished(a.organization.id, {
        contentType: 'page',
        locale: 'en',
        slug: 'home',
        brandId: null,
        locationId: null,
      }),
    ).toBeNull();
    expect(await repos.contentEntries.listVersions(a.organization.id, saved.id)).toEqual([]);

    // Writes through another organization id do not touch the row.
    await expect(
      repos.contentEntries.update(
        { ...saved, organizationId: a.organization.id, title: 'Hijack', revision: 3 },
        2,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    const hijack = { ...saved, organizationId: a.organization.id, revision: 3 };
    await expect(repos.contentEntries.publish(hijack, versionOf(hijack), 2)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await repos.contentEntries.delete(a.organization.id, saved.id);
    expect(await repos.contentEntries.findById(b.organization.id, saved.id)).toEqual(saved);
    expect(await repos.contentEntries.listVersions(b.organization.id, saved.id)).toHaveLength(1);
  });
});

describe('media assets', () => {
  function asset(organizationId: string, overrides: Partial<MediaAsset> = {}): MediaAsset {
    const id = generateId();
    return {
      id,
      organizationId,
      brandId: null,
      locationId: null,
      storageKey: `${organizationId}/${id}.jpg`,
      fileName: 'photo.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1024,
      alt: null,
      createdBy: null,
      createdAt: now(),
      ...overrides,
    };
  }

  it('stores metadata per organization', async () => {
    const a = await createTenant('media-a');
    const b = await createTenant('media-b');
    const first = await repos.media.create(asset(a.organization.id, { createdBy: a.owner.id }));
    const second = await repos.media.create(asset(a.organization.id));
    const foreign = await repos.media.create(asset(b.organization.id));

    expect(await repos.media.findById(a.organization.id, first.id)).toEqual(first);
    expect(await repos.media.findById(a.organization.id, foreign.id)).toBeNull();
    expect(await repos.media.findByIds(a.organization.id, [])).toEqual([]);
    expect(
      await repos.media.findByIds(a.organization.id, [second.id, foreign.id, first.id]),
    ).toEqual([first, second]);

    const page = await repos.media.list(a.organization.id, {}, { limit: 1 });
    expect(page).toEqual({ items: [first], nextCursor: first.id });
    expect(
      await repos.media.list(
        a.organization.id,
        {},
        { limit: 1, cursor: page.nextCursor ?? undefined },
      ),
    ).toEqual({ items: [second], nextCursor: null });

    expect(await repos.media.updateAlt(a.organization.id, first.id, 'A photo')).toEqual({
      ...first,
      alt: 'A photo',
    });
    expect(await repos.media.updateAlt(b.organization.id, first.id, 'Hijack')).toBeNull();
    expect((await repos.media.findById(a.organization.id, first.id))?.alt).toBe('A photo');

    await expect(
      repos.media.create(asset(a.organization.id, { storageKey: first.storageKey })),
    ).rejects.toBeInstanceOf(ConflictError);

    await repos.media.delete(b.organization.id, first.id);
    expect(await repos.media.findById(a.organization.id, first.id)).not.toBeNull();
    await repos.media.delete(a.organization.id, first.id);
    expect(await repos.media.findById(a.organization.id, first.id)).toBeNull();
  });

  it('stores the brand or location scope and filters lists by access in SQL', async () => {
    const a = await createTenant('media-scope-a');
    const b = await createTenant('media-scope-b');
    const org = await repos.media.create(asset(a.organization.id));
    const brandA = await repos.media.create(asset(a.organization.id, { brandId: a.brandA.id }));
    const brandB = await repos.media.create(asset(a.organization.id, { brandId: a.brandB.id }));
    const location = await repos.media.create(
      asset(a.organization.id, { brandId: a.brandA.id, locationId: a.location.id }),
    );
    expect(location).toMatchObject({ brandId: a.brandA.id, locationId: a.location.id });

    const list = async (access: { brandIds?: string[]; locationIds?: string[] }) =>
      (await repos.media.list(a.organization.id, access, { limit: 50 })).items
        .map((item) => item.id)
        .sort();
    expect(await list({})).toEqual([org.id, brandA.id, brandB.id, location.id].sort());
    expect(await list({ brandIds: [a.brandA.id], locationIds: [] })).toEqual(
      [brandA.id, location.id].sort(),
    );
    expect(await list({ brandIds: [], locationIds: [a.location.id] })).toEqual([location.id]);
    expect(await list({ brandIds: [], locationIds: [] })).toEqual([]);

    // Composite foreign keys: no brand or location of another organization,
    // no location under the wrong brand, no location without its brand.
    await expect(
      repos.media.create(asset(a.organization.id, { brandId: b.brandA.id })),
    ).rejects.toThrow();
    await expect(
      repos.media.create(
        asset(a.organization.id, { brandId: a.brandB.id, locationId: a.location.id }),
      ),
    ).rejects.toThrow();
    await expect(
      repos.media.create(asset(a.organization.id, { locationId: a.location.id })),
    ).rejects.toThrow();
  });
});
