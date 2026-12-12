import { generateId } from '@orven/core';
import { sql, type Kysely } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { createPostgresRepositories } from './index.js';
import { createMigrator, migrateDown, migrateToLatest } from './migrations/index.js';
import { createTestDatabase, type TestDatabase } from './testing/index.js';

/**
 * Upgrade paths (the handle uses Kysely's CamelCasePlugin, so raw result
 * columns come back camelCased): databases created by an older release must migrate to the
 * latest schema with their data intact. Each test starts from an empty
 * database, migrates to an older version, writes data the way that version
 * stored it (raw SQL, since today's repositories expect the latest schema),
 * and migrates up.
 */

let database: TestDatabase | undefined;

afterEach(async () => {
  await database?.dispose();
  database = undefined;
});

async function databaseAt(migration: string): Promise<Kysely<unknown>> {
  database = await createTestDatabase({ migrate: false });
  const result = await createMigrator(database.db).migrateTo(migration);
  if (result.error !== undefined) {
    throw result.error instanceof Error
      ? result.error
      : new Error(`Migration to ${migration} failed`, { cause: result.error });
  }
  return database.db as unknown as Kysely<unknown>;
}

/** Representative Phase 1 (0001) data: users, an organization, brands, a location, dishes, roles. */
async function seedPhaseOne(db: Kysely<unknown>) {
  const ids = {
    owner: generateId(),
    editor: generateId(),
    organization: generateId(),
    brand: generateId(),
    otherBrand: generateId(),
    location: generateId(),
    dish: generateId(),
    orgDish: generateId(),
  };
  await sql`
    INSERT INTO users (id, issuer, subject, email, display_name) VALUES
      (${ids.owner}, 'https://idp.example', 'owner', 'owner@example.test', 'Owner'),
      (${ids.editor}, 'https://idp.example', 'editor', null, null)`.execute(db);
  await sql`
    INSERT INTO organizations (id, name, slug, default_locale, default_currency)
    VALUES (${ids.organization}, 'Trattoria Group', 'trattoria', 'de', 'EUR')`.execute(db);
  await sql`
    INSERT INTO brands (id, organization_id, name, slug) VALUES
      (${ids.brand}, ${ids.organization}, 'Trattoria', 'trattoria'),
      (${ids.otherBrand}, ${ids.organization}, 'Sushi', 'sushi')`.execute(db);
  await sql`
    INSERT INTO locations (id, organization_id, brand_id, name, slug, time_zone, address, opening_hours)
    VALUES (${ids.location}, ${ids.organization}, ${ids.brand}, 'Mitte', 'mitte', 'Europe/Berlin',
      '{"line1":"Kastanienallee 7","line2":null,"postalCode":"10435","city":"Berlin","region":null,"countryCode":"DE"}'::jsonb,
      '[]'::jsonb)`.execute(db);
  await sql`
    INSERT INTO dishes (id, organization_id, brand_id, name, slug, allergens, dietary_tags,
      base_price_amount_minor, base_price_currency, status, published_at)
    VALUES
      (${ids.dish}, ${ids.organization}, ${ids.brand}, 'Tagliatelle', 'tagliatelle',
        ARRAY['gluten','eggs'], ARRAY['vegetarian'], 1450, 'EUR', 'published', now()),
      (${ids.orgDish}, ${ids.organization}, null, 'Tiramisu', 'tiramisu',
        ARRAY['milk'], ARRAY[]::text[], null, null, 'draft', null)`.execute(db);
  await sql`
    INSERT INTO role_assignments (id, user_id, role, organization_id, brand_id, location_id) VALUES
      (${generateId()}, ${ids.owner}, 'owner', ${ids.organization}, null, null),
      (${generateId()}, ${ids.editor}, 'editor', ${ids.organization}, ${ids.brand}, ${ids.location})`.execute(
    db,
  );
  return ids;
}

const count = async (db: Kysely<unknown>, table: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(table)}`.execute(db)).rows[0]
    ?.n;

describe('migration upgrade paths', () => {
  it('upgrades a Phase 1 database (0001) with data to the latest schema', async () => {
    const db = await databaseAt('0001_initial');
    const ids = await seedPhaseOne(db);

    expect(await migrateToLatest(db)).toEqual([
      'Up 0002_setup_auth_content',
      'Up 0003_published_slug',
      'Up 0004_media_scope',
      'Up 0005_platform_grants',
      'Up 0006_dish_publication',
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);
    // No installation row (setup never ran): nobody receives a platform grant.
    expect(await count(db, 'platform_grants')).toBe(0);

    // Phase 1 data is intact and readable through today's repositories.
    for (const [table, rows] of [
      ['users', 2],
      ['organizations', 1],
      ['brands', 2],
      ['locations', 1],
      ['dishes', 2],
      ['role_assignments', 2],
    ] as const) {
      expect(await count(db, table), table).toBe(rows);
    }
    const repos = createPostgresRepositories(database?.db as never);
    expect(await repos.gastronomy.dishes.findById(ids.organization, ids.dish)).toMatchObject({
      name: 'Tagliatelle',
      allergens: ['gluten', 'eggs'],
      basePrice: { amountMinor: 1450, currency: 'EUR' },
    });
    expect(await repos.gastronomy.locations.findById(ids.organization, ids.location)).toMatchObject(
      { brandId: ids.brand, timeZone: 'Europe/Berlin' },
    );

    // New Phase 2 capabilities work on the upgraded data.
    await sql`
      INSERT INTO role_assignments (id, user_id, role, organization_id, brand_id)
      VALUES (${generateId()}, ${ids.editor}, 'manager', ${ids.organization}, ${ids.brand})`.execute(
      db,
    );
    // No installation row is created, but the existing organizations mark the
    // upgraded database as set up, so the setup wizard can never run on it.
    expect(await count(db, 'installation')).toBe(0);
    expect(await repos.accounts.hasOrganizations()).toBe(true);
    await sql`
      INSERT INTO media_assets (id, organization_id, brand_id, location_id, storage_key, file_name,
        content_type, size_bytes)
      VALUES (${generateId()}, ${ids.organization}, ${ids.brand}, ${ids.location}, 'media/x.png',
        'x.png', 'image/png', 1)`.execute(db);
  });

  it('backfills published slugs from Phase 2 content without changing public URLs', async () => {
    const db = await databaseAt('0002_setup_auth_content');
    const ids = await seedPhaseOne(db);
    const entry = async (values: {
      slug: string | null;
      contentType?: string;
      brandId?: string | null;
      published?: { revision: number; slug: string | null } | undefined;
    }) => {
      const id = generateId();
      const published = values.published;
      await sql`
        INSERT INTO content_entries (id, organization_id, brand_id, content_type, document_id, locale,
          title, slug, data, schema_version, revision, status, published_data, published_title,
          published_revision, published_at)
        VALUES (${id}, ${ids.organization}, ${values.brandId ?? null}, ${values.contentType ?? 'page'},
          ${generateId()}, 'en', 'Title', ${values.slug}, '{}'::jsonb, 1, 3,
          ${published ? 'published' : 'draft'}, ${published ? sql`'{}'::jsonb` : null},
          ${published ? 'Title' : null}, ${published?.revision ?? null},
          ${published ? sql`now()` : null})`.execute(db);
      if (published) {
        await sql`
          INSERT INTO content_entry_versions (id, organization_id, entry_id, revision, schema_version,
            title, slug, data)
          VALUES (${generateId()}, ${ids.organization}, ${id}, ${published.revision}, 1, 'Title',
            ${published.slug}, '{}'::jsonb)`.execute(db);
      }
      return id;
    };
    // Before 0003, delivery looked entries up by the draft slug. So a published
    // entry renamed in its draft was already served under the new slug, and
    // another entry could take over and publish the old one.
    const renamed = await entry({ slug: 'speisekarte', published: { revision: 1, slug: 'menu' } });
    const takeover = await entry({ slug: 'menu', published: { revision: 2, slug: 'menu' } });
    const draftOnly = await entry({ slug: 'about' });
    const single = await entry({
      slug: null,
      contentType: 'siteSettings',
      published: { revision: 1, slug: null },
    });
    const otherScope = await entry({
      slug: 'menu',
      brandId: ids.brand,
      published: { revision: 1, slug: 'menu' },
    });

    expect(await migrateToLatest(db)).toEqual([
      'Up 0003_published_slug',
      'Up 0004_media_scope',
      'Up 0005_platform_grants',
      'Up 0006_dish_publication',
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);

    const rows = await sql<{ id: string; publishedSlug: string | null }>`
      SELECT id, published_slug FROM content_entries`.execute(db);
    const slugOf = new Map(rows.rows.map((row) => [row.id, row.publishedSlug]));
    // Public URLs stay what they were right before the upgrade.
    expect(slugOf.get(renamed)).toBe('speisekarte');
    expect(slugOf.get(takeover)).toBe('menu');
    expect(slugOf.get(draftOnly)).toBeNull();
    expect(slugOf.get(single)).toBeNull();
    expect(slugOf.get(otherScope)).toBe('menu');

    const repos = createPostgresRepositories(database?.db as never);
    const lookup = (slug: string | null, contentType = 'page', brandId: string | null = null) =>
      repos.contentEntries.findPublished(ids.organization, {
        contentType,
        locale: 'en',
        slug,
        brandId,
        locationId: null,
      });
    expect((await lookup('menu'))?.id).toBe(takeover);
    expect((await lookup('speisekarte'))?.id).toBe(renamed);
    expect((await lookup('menu', 'page', ids.brand))?.id).toBe(otherScope);
    expect((await lookup(null, 'siteSettings'))?.id).toBe(single);
  });

  it('rolls back 0004 and 0003 with data, and migrates up again', async () => {
    const db = await databaseAt('0002_setup_auth_content');
    const ids = await seedPhaseOne(db);
    await migrateToLatest(db);
    const asset = generateId();
    await sql`
      INSERT INTO media_assets (id, organization_id, brand_id, storage_key, file_name, content_type,
        size_bytes)
      VALUES (${asset}, ${ids.organization}, ${ids.brand}, 'media/a.png', 'a.png', 'image/png', 1)`.execute(
      db,
    );

    expect(await migrateDown(db)).toEqual(['Down 0009_rate_limit_counters']);

    expect(await migrateDown(db)).toEqual(['Down 0008_known_devices']);

    expect(await migrateDown(db)).toEqual(['Down 0007_hospitality_lifecycle']);
    expect(await migrateDown(db)).toEqual(['Down 0006_dish_publication']);
    expect(await migrateDown(db)).toEqual(['Down 0005_platform_grants']);
    expect(await migrateDown(db)).toEqual(['Down 0004_media_scope']);
    // The asset survives the rollback but loses its scope (organization-wide).
    expect(await count(db, 'media_assets')).toBe(1);
    expect(await migrateDown(db)).toEqual(['Down 0003_published_slug']);
    expect(await migrateToLatest(db)).toEqual([
      'Up 0003_published_slug',
      'Up 0004_media_scope',
      'Up 0005_platform_grants',
      'Up 0006_dish_publication',
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);
    const scope = await sql<{ brandId: string | null }>`
      SELECT brand_id FROM media_assets WHERE id = ${asset}`.execute(db);
    expect(scope.rows[0]?.brandId).toBeNull();
  });

  it('0005 grants platform permissions to the setup administrator only', async () => {
    const db = await databaseAt('0004_media_scope');
    const ids = await seedPhaseOne(db);
    await sql`
      INSERT INTO installation (deployment_mode, settings, completed_by)
      VALUES ('self-hosted', '{}'::jsonb, ${ids.owner})`.execute(db);
    expect(await migrateToLatest(db)).toEqual([
      'Up 0005_platform_grants',
      'Up 0006_dish_publication',
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);
    const grants = await sql<{ userId: string; permission: string; source: string }>`
      SELECT user_id, permission, source FROM platform_grants ORDER BY permission`.execute(db);
    expect(grants.rows).toEqual([
      { userId: ids.owner, permission: 'platform:create-organization', source: 'migration' },
      { userId: ids.owner, permission: 'platform:provision-membership', source: 'migration' },
    ]);
    // Unknown permissions are rejected by the schema.
    await expect(
      sql`INSERT INTO platform_grants (user_id, permission, source)
          VALUES (${ids.editor}, 'platform:everything', 'test')`.execute(db),
    ).rejects.toThrow();
    expect(await migrateDown(db)).toEqual(['Down 0009_rate_limit_counters']);
    expect(await migrateDown(db)).toEqual(['Down 0008_known_devices']);
    expect(await migrateDown(db)).toEqual(['Down 0007_hospitality_lifecycle']);
    expect(await migrateDown(db)).toEqual(['Down 0006_dish_publication']);
    expect(await migrateDown(db)).toEqual(['Down 0005_platform_grants']);
    expect(await migrateToLatest(db)).toEqual([
      'Up 0005_platform_grants',
      'Up 0006_dish_publication',
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);
  });

  it('0006 keeps delivering published dishes and invents no snapshot for others (GAS-02)', async () => {
    const db = await databaseAt('0005_platform_grants');
    const ids = await seedPhaseOne(db);
    const archived = generateId();
    await sql`
      INSERT INTO dishes (id, organization_id, brand_id, name, slug, status, published_at)
      VALUES (${archived}, ${ids.organization}, null, 'Old', 'old', 'archived', now())`.execute(db);
    expect(await migrateToLatest(db)).toEqual([
      'Up 0006_dish_publication',
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);

    const repos = createPostgresRepositories(database?.db as never);
    // The published dish is delivered unchanged, from snapshot 1.
    expect(await repos.gastronomy.dishes.findById(ids.organization, ids.dish)).toMatchObject({
      status: 'published',
      revision: 1,
      publishedVersion: 1,
      publishedRevision: 1,
    });
    const delivered = await repos.gastronomy.dishes.findPublishedByIds(ids.organization, [
      ids.dish,
      ids.orgDish,
      archived,
    ]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      id: ids.dish,
      version: 1,
      snapshot: {
        brandId: ids.brand,
        name: 'Tagliatelle',
        slug: 'tagliatelle',
        description: null,
        allergens: ['gluten', 'eggs'],
        dietaryTags: ['vegetarian'],
        basePrice: { amountMinor: 1450, currency: 'EUR' },
      },
    });
    // Drafts and archived dishes were not delivered and become drafts without snapshots.
    for (const id of [ids.orgDish, archived]) {
      expect(await repos.gastronomy.dishes.findById(ids.organization, id)).toMatchObject({
        status: 'draft',
        publishedVersion: null,
      });
    }
    expect(await count(db, 'dish_versions')).toBe(1);

    // Rolling back keeps the working copies; `unpublished` becomes `archived`.
    await sql`
      UPDATE dishes SET status = 'unpublished', revision = 2 WHERE id = ${ids.dish}`.execute(db);
    expect(await migrateDown(db)).toEqual(['Down 0009_rate_limit_counters']);
    expect(await migrateDown(db)).toEqual(['Down 0008_known_devices']);
    expect(await migrateDown(db)).toEqual(['Down 0007_hospitality_lifecycle']);
    expect(await migrateDown(db)).toEqual(['Down 0006_dish_publication']);
    const status = await sql<{ status: string }>`
      SELECT status FROM dishes WHERE id = ${ids.dish}`.execute(db);
    expect(status.rows[0]?.status).toBe('archived');
    expect(await migrateToLatest(db)).toEqual([
      'Up 0006_dish_publication',
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);
  });

  it('0007 keeps every organization, brand and location active at revision 1 (GAS-01)', async () => {
    // Phase 1 rows (seeded at 0005, since 0006 requires snapshots), then 0006.
    const db = await databaseAt('0005_platform_grants');
    const ids = await seedPhaseOne(db);
    expect((await createMigrator(db).migrateTo('0006_dish_publication')).error).toBeUndefined();
    expect(await migrateToLatest(db)).toEqual([
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);

    const repos = createPostgresRepositories(database?.db as never);
    expect(await repos.gastronomy.organizations.findById(ids.organization)).toMatchObject({
      name: 'Trattoria Group',
      revision: 1,
    });
    for (const id of [ids.brand, ids.otherBrand]) {
      expect(await repos.gastronomy.brands.findById(ids.organization, id)).toMatchObject({
        revision: 1,
        archivedAt: null,
      });
    }
    expect(await repos.gastronomy.locations.findById(ids.organization, ids.location)).toMatchObject(
      { name: 'Mitte', revision: 1, archivedAt: null },
    );
    // Nothing was hidden by the default (active-only) lists.
    const brands = await repos.gastronomy.brands.list(ids.organization, {}, { limit: 10 });
    expect(brands.items).toHaveLength(2);
    await expect(
      sql`UPDATE brands SET revision = 0 WHERE id = ${ids.brand}`.execute(db),
    ).rejects.toThrow();

    // Rolling back keeps every row; archived records simply become active again.
    await sql`UPDATE locations SET archived_at = now() WHERE id = ${ids.location}`.execute(db);
    expect(await migrateDown(db)).toEqual(['Down 0009_rate_limit_counters']);
    expect(await migrateDown(db)).toEqual(['Down 0008_known_devices']);
    expect(await migrateDown(db)).toEqual(['Down 0007_hospitality_lifecycle']);
    for (const [table, rows] of [
      ['organizations', 1],
      ['brands', 2],
      ['locations', 1],
      ['dishes', 2],
      ['role_assignments', 2],
    ] as const) {
      expect(await count(db, table)).toBe(rows);
    }
    expect(await migrateToLatest(db)).toEqual([
      'Up 0007_hospitality_lifecycle',
      'Up 0008_known_devices',
      'Up 0009_rate_limit_counters',
    ]);
  });
});
