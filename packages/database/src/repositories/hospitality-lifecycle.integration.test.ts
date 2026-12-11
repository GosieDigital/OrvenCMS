import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, InvalidStateError, NotFoundError, generateId } from '@orven/core';
import type { Brand, Location } from '@orven/gastronomy';
import { createPostgresRepositories, type PostgresRepositories } from '../index.js';
import { locationColumns } from './gastronomy.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';

/**
 * Organization, brand and location lifecycle on PostgreSQL (GAS-01, ADR 0017):
 * compare-and-set updates, archive filters, the "no active location under an
 * archived brand" invariant under concurrency, and tenant boundaries.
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
const everything = {};
const page = { limit: 100 };

async function organization(label: string) {
  const user = await repos.users.upsertFromIdentity({ issuer: 'test', subject: label });
  return repos.gastronomy.organizations.create(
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
}

function brand(organizationId: string, slug: string): Brand {
  return {
    id: generateId(),
    organizationId,
    name: slug,
    slug,
    description: null,
    revision: 1,
    archivedAt: null,
    createdAt: now(),
    updatedAt: now(),
  };
}

function location(organizationId: string, brandId: string, slug: string): Location {
  return {
    id: generateId(),
    organizationId,
    brandId,
    name: slug,
    slug,
    timeZone: 'Europe/Berlin',
    address: {
      line1: 'Hauptstraße 1',
      line2: null,
      postalCode: '10115',
      city: 'Berlin',
      region: null,
      countryCode: 'DE',
    },
    openingHours: [],
    revision: 1,
    archivedAt: null,
    createdAt: now(),
    updatedAt: now(),
  };
}

/** The values the service writes for the next revision of `record`. */
function next<T extends { revision: number; updatedAt: Date }>(record: T, changes: Partial<T>): T {
  return { ...record, ...changes, revision: record.revision + 1, updatedAt: now() };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves when `promise` settles, or reports `'pending'` after `ms`. */
async function stateAfter(promise: Promise<unknown>, ms: number) {
  return Promise.race([
    promise.then(
      () => 'settled',
      () => 'settled',
    ),
    pause(ms).then(() => 'pending'),
  ]);
}

describe('compare-and-set updates (GAS-01)', () => {
  it('updates an organization only from its current revision', async () => {
    const org = await organization('cas-org');
    const renamed = await repos.gastronomy.organizations.update(next(org, { name: 'Renamed' }), 1);
    expect(renamed).toMatchObject({ name: 'Renamed', revision: 2 });
    await expect(
      repos.gastronomy.organizations.update(next(org, { name: 'Stale' }), 1),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await repos.gastronomy.organizations.findById(org.id)).toMatchObject({
      name: 'Renamed',
      revision: 2,
    });
  });

  it('updates brands and locations only from their current revision', async () => {
    const org = await organization('cas-records');
    const b = await repos.gastronomy.brands.create(brand(org.id, 'b'));
    const l = await repos.gastronomy.locations.create(location(org.id, b.id, 'l'));

    const hours = [{ day: 'monday' as const, opens: '18:00', closes: '02:00' }];
    expect(
      await repos.gastronomy.locations.update(next(l, { openingHours: hours }), 1),
    ).toMatchObject({ openingHours: hours, revision: 2 });
    await expect(
      repos.gastronomy.locations.update(next(l, { name: 'stale' }), 1),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(await repos.gastronomy.brands.update(next(b, { name: 'B2' }), 1)).toMatchObject({
      name: 'B2',
      revision: 2,
    });
    await expect(
      repos.gastronomy.brands.update(next(b, { name: 'stale' }), 1),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('lets exactly one of many concurrent brand updates from the same revision win', async () => {
    const org = await organization('cas-race');
    const b = await repos.gastronomy.brands.create(brand(org.id, 'race'));
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        repos.gastronomy.brands.update(next(b, { name: `writer-${i}` }), 1),
      ),
    );
    const won = results.filter((result) => result.status === 'fulfilled');
    expect(won).toHaveLength(1);
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(ConflictError);
    }
    expect((await repos.gastronomy.brands.findById(org.id, b.id))?.revision).toBe(2);
  });

  it('keeps slugs unique per organization on update', async () => {
    const org = await organization('cas-slug');
    await repos.gastronomy.brands.create(brand(org.id, 'taken'));
    const b = await repos.gastronomy.brands.create(brand(org.id, 'free'));
    await expect(
      repos.gastronomy.brands.update(next(b, { slug: 'taken' }), 1),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe('tenant boundaries (GAS-01)', () => {
  it('never updates or archives a record through another organization', async () => {
    const mine = await organization('tenant-mine');
    const theirs = await organization('tenant-theirs');
    const b = await repos.gastronomy.brands.create(brand(theirs.id, 'theirs'));
    const l = await repos.gastronomy.locations.create(location(theirs.id, b.id, 'theirs'));

    const foreign = { organizationId: mine.id };
    await expect(
      repos.gastronomy.brands.update(next({ ...b, ...foreign }, { name: 'x' }), 1),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      repos.gastronomy.brands.archive(next({ ...b, ...foreign }, { archivedAt: now() }), 1),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      repos.gastronomy.locations.update(next({ ...l, ...foreign }, { name: 'x' }), 1),
    ).rejects.toBeInstanceOf(NotFoundError);
    // A location in my organization cannot attach to a brand of another one.
    await expect(
      repos.gastronomy.locations.create(location(mine.id, b.id, 'smuggled')),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(await repos.gastronomy.brands.findById(theirs.id, b.id)).toMatchObject({
      name: 'theirs',
      revision: 1,
      archivedAt: null,
    });
    expect(await repos.gastronomy.locations.findById(theirs.id, l.id)).toMatchObject({
      name: 'theirs',
      revision: 1,
    });
  });
});

describe('archive (GAS-01)', () => {
  it('hides archived brands and locations from lists unless asked for', async () => {
    const org = await organization('archive-lists');
    const active = await repos.gastronomy.brands.create(brand(org.id, 'active'));
    const retired = await repos.gastronomy.brands.create(brand(org.id, 'retired'));
    const open = await repos.gastronomy.locations.create(location(org.id, active.id, 'open'));
    const closed = await repos.gastronomy.locations.create(location(org.id, active.id, 'closed'));
    await repos.gastronomy.locations.update(next(closed, { archivedAt: now() }), 1);
    await repos.gastronomy.brands.archive(next(retired, { archivedAt: now() }), 1);

    const brandIds = async (includeArchived?: boolean) =>
      (await repos.gastronomy.brands.list(org.id, everything, page, { includeArchived })).items.map(
        (item) => item.id,
      );
    expect(await brandIds()).toEqual([active.id]);
    expect((await brandIds(true)).sort()).toEqual([active.id, retired.id].sort());

    const locationIds = async (includeArchived?: boolean) =>
      (
        await repos.gastronomy.locations.list(org.id, { includeArchived }, everything, page)
      ).items.map((item) => item.id);
    expect(await locationIds()).toEqual([open.id]);
    expect((await locationIds(true)).sort()).toEqual([open.id, closed.id].sort());

    // Archived records stay readable by id (and keep their slug reserved).
    expect((await repos.gastronomy.brands.findById(org.id, retired.id))?.archivedAt).toBeInstanceOf(
      Date,
    );
    await expect(repos.gastronomy.brands.create(brand(org.id, 'retired'))).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it('refuses to archive a brand with active locations, and allows it once they are archived', async () => {
    const org = await organization('archive-brand');
    const b = await repos.gastronomy.brands.create(brand(org.id, 'b'));
    const l = await repos.gastronomy.locations.create(location(org.id, b.id, 'l'));

    await expect(
      repos.gastronomy.brands.archive(next(b, { archivedAt: now() }), 1),
    ).rejects.toBeInstanceOf(InvalidStateError);
    expect((await repos.gastronomy.brands.findById(org.id, b.id))?.archivedAt).toBeNull();

    await repos.gastronomy.locations.update(next(l, { archivedAt: now() }), 1);
    const archived = await repos.gastronomy.brands.archive(next(b, { archivedAt: now() }), 1);
    expect(archived).toMatchObject({ revision: 2 });
    expect(archived.archivedAt).toBeInstanceOf(Date);
    // Stale archive attempts are conflicts, not silent overwrites.
    await expect(
      repos.gastronomy.brands.archive(next(b, { archivedAt: now() }), 1),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('refuses new or restored active locations under an archived brand', async () => {
    const org = await organization('archive-children');
    const b = await repos.gastronomy.brands.create(brand(org.id, 'b'));
    const l = await repos.gastronomy.locations.create(location(org.id, b.id, 'l'));
    const archivedLocation = await repos.gastronomy.locations.update(
      next(l, { archivedAt: now() }),
      1,
    );
    await repos.gastronomy.brands.archive(next(b, { archivedAt: now() }), 1);

    await expect(
      repos.gastronomy.locations.create(location(org.id, b.id, 'new')),
    ).rejects.toBeInstanceOf(InvalidStateError);
    await expect(
      repos.gastronomy.locations.update(next(archivedLocation, { archivedAt: null }), 2),
    ).rejects.toBeInstanceOf(InvalidStateError);
    // Archived locations under it can still be written as archived (e.g. by a migration).
    expect(
      await repos.gastronomy.locations.update(next(archivedLocation, { name: 'kept' }), 2),
    ).toMatchObject({ name: 'kept', revision: 3 });
  });

  it('a brand archive waits for an in-flight location create, then refuses', async () => {
    const org = await organization('race-create-first');
    const b = await repos.gastronomy.brands.create(brand(org.id, 'b'));

    // A location create that has taken its FOR SHARE lock but not committed.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const hasLock = new Promise<void>((resolve) => (locked = resolve));
    const creating = database.db.transaction().execute(async (trx) => {
      await trx
        .selectFrom('brands')
        .select('id')
        .where('organizationId', '=', org.id)
        .where('id', '=', b.id)
        .forShare()
        .execute();
      locked();
      await gate;
      await trx
        .insertInto('locations')
        .values(locationColumns(location(org.id, b.id, 'in-flight')))
        .execute();
    });
    await hasLock;

    const archiving = repos.gastronomy.brands.archive(next(b, { archivedAt: now() }), 1);
    expect(await stateAfter(archiving, 300)).toBe('pending');
    release();
    await creating;
    await expect(archiving).rejects.toBeInstanceOf(InvalidStateError);
    expect((await repos.gastronomy.brands.findById(org.id, b.id))?.archivedAt).toBeNull();
  });

  it('a location create waits for an in-flight brand archive, then refuses', async () => {
    const org = await organization('race-archive-first');
    const b = await repos.gastronomy.brands.create(brand(org.id, 'b'));

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const hasLock = new Promise<void>((resolve) => (locked = resolve));
    const archiving = database.db.transaction().execute(async (trx) => {
      await trx
        .selectFrom('brands')
        .select('id')
        .where('organizationId', '=', org.id)
        .where('id', '=', b.id)
        .forUpdate()
        .execute();
      locked();
      await gate;
      await trx
        .updateTable('brands')
        .set({ archivedAt: now(), revision: 2 })
        .where('id', '=', b.id)
        .execute();
    });
    await hasLock;

    const creating = repos.gastronomy.locations.create(location(org.id, b.id, 'late'));
    expect(await stateAfter(creating, 300)).toBe('pending');
    release();
    await archiving;
    await expect(creating).rejects.toBeInstanceOf(InvalidStateError);
    const all = await repos.gastronomy.locations.list(
      org.id,
      { brandId: b.id, includeArchived: true },
      everything,
      page,
    );
    expect(all.items).toHaveLength(0);
  });

  it('never leaves an active location under an archived brand when both race', async () => {
    const org = await organization('race-many');
    for (let round = 0; round < 10; round += 1) {
      const b = await repos.gastronomy.brands.create(brand(org.id, `b-${round}`));
      const [archived, created] = await Promise.allSettled([
        repos.gastronomy.brands.archive(next(b, { archivedAt: now() }), 1),
        repos.gastronomy.locations.create(location(org.id, b.id, `l-${round}`)),
      ]);
      // Exactly one of them wins; the other is refused as an invalid state.
      expect([archived.status, created.status].sort()).toEqual(['fulfilled', 'rejected']);
      const loser = archived.status === 'rejected' ? archived : created;
      if (loser.status === 'rejected') expect(loser.reason).toBeInstanceOf(InvalidStateError);

      const stored = await repos.gastronomy.brands.findById(org.id, b.id);
      const active = await repos.gastronomy.locations.list(
        org.id,
        { brandId: b.id },
        everything,
        page,
      );
      expect(stored?.archivedAt !== null && active.items.length > 0).toBe(false);
    }
  });
});
