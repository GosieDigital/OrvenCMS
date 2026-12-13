/**
 * D7 (P3-06, GAS-03, CNT-08): a dish or content entry that content references
 * cannot be deleted (409, no cascade), and the check is atomic against a
 * concurrent write that adds a reference. Runs against real PostgreSQL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ContentEntry } from '@orven/content';
import { generateId } from '@orven/core';
import type { Dish } from '@orven/gastronomy';
import { createPostgresRepositories, type PostgresRepositories } from '../index.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';

let database: TestDatabase;
let repos: PostgresRepositories;
let organizationId: string;

const DISH_IN_USE = 'This dish is used by content; remove it from the content first';
const ENTRY_IN_USE = 'This entry is used by other content; remove it from that content first';
const REFERENCE_GONE = 'A referenced record was deleted; reload and retry';

const now = () => new Date();

beforeAll(async () => {
  database = await createTestDatabase();
  repos = createPostgresRepositories(database.db);
  const owner = await repos.users.upsertFromIdentity({ issuer: 'test', subject: generateId() });
  const organization = await repos.gastronomy.organizations.create(
    {
      id: generateId(),
      name: 'Refs',
      slug: `refs-${generateId().slice(-8)}`,
      defaultLocale: 'en',
      defaultCurrency: 'EUR',
      revision: 1,
      createdAt: now(),
      updatedAt: now(),
    },
    { userId: owner.id },
  );
  organizationId = organization.id;
});

afterAll(async () => {
  await database.dispose();
});

async function newDish(): Promise<Dish> {
  const slug = `dish-${generateId().slice(-12)}`;
  return repos.gastronomy.dishes.create({
    id: generateId(),
    organizationId,
    brandId: null,
    name: slug,
    slug,
    description: null,
    allergens: [],
    dietaryTags: [],
    basePrice: null,
    status: 'draft',
    publishedAt: null,
    revision: 1,
    publishedVersion: null,
    publishedRevision: null,
    createdAt: now(),
    updatedAt: now(),
  });
}

function entryReferencing(ids: string[], overrides: Partial<ContentEntry> = {}): ContentEntry {
  return {
    id: generateId(),
    organizationId,
    brandId: null,
    locationId: null,
    contentType: 'page',
    documentId: generateId(),
    locale: 'en',
    template: null,
    title: 'Menu',
    slug: `menu-${generateId().slice(-12)}`,
    data: { layout: [{ data: { dishes: ids.map((id) => ({ id })) } }] },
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

const dishExists = async (id: string) =>
  (await repos.gastronomy.dishes.findById(organizationId, id)) !== null;

/** A transaction held open until `release()` is called. */
function heldTransaction(work: (trx: TestDatabase['db']) => Promise<void>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let ready!: () => void;
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const done = database.db.transaction().execute(async (trx) => {
    await work(trx);
    ready();
    await gate;
  });
  return { started, release, done };
}

/** Resolves to 'pending' when the promise has not settled within `ms`. */
async function settledWithin(promise: Promise<unknown>, ms: number) {
  const marker = Symbol('pending');
  const result = await Promise.race([
    promise.then(
      () => 'resolved',
      () => 'rejected',
    ),
    new Promise((resolve) => setTimeout(() => resolve(marker), ms)),
  ]);
  return result === marker ? 'pending' : result;
}

describe('deleting referenced dishes (D7)', () => {
  it('deletes an unreferenced dish', async () => {
    const dish = await newDish();
    await repos.gastronomy.dishes.delete(organizationId, dish.id, dish.revision);
    expect(await dishExists(dish.id)).toBe(false);
  });

  it('refuses a dish referenced by draft data and keeps it', async () => {
    const dish = await newDish();
    await repos.contentEntries.create(entryReferencing([dish.id]), [
      { target: 'dish', id: dish.id },
    ]);
    await expect(
      repos.gastronomy.dishes.delete(organizationId, dish.id, dish.revision),
    ).rejects.toMatchObject({
      code: 'conflict',
      reason: 'reference_conflict',
      message: DISH_IN_USE,
    });
    expect(await dishExists(dish.id)).toBe(true);
  });

  it('refuses a dish referenced only by published data', async () => {
    const dish = await newDish();
    await repos.contentEntries.create(
      entryReferencing([], {
        status: 'published',
        publishedData: { layout: [{ data: { dishes: [{ id: dish.id }] } }] },
        publishedTitle: 'Menu',
        publishedRevision: 1,
        publishedAt: now(),
      }),
    );
    await expect(
      repos.gastronomy.dishes.delete(organizationId, dish.id, dish.revision),
    ).rejects.toMatchObject({ message: DISH_IN_USE });
  });

  it('keeps the stale-revision conflict for unreferenced dishes', async () => {
    const dish = await newDish();
    await expect(
      repos.gastronomy.dishes.delete(organizationId, dish.id, dish.revision + 1),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await dishExists(dish.id)).toBe(true);
  });

  it('refuses to save content that references a dish that no longer exists', async () => {
    const dish = await newDish();
    await repos.gastronomy.dishes.delete(organizationId, dish.id, dish.revision);
    const entry = entryReferencing([dish.id]);
    await expect(
      repos.contentEntries.create(entry, [{ target: 'dish', id: dish.id }]),
    ).rejects.toMatchObject({ code: 'conflict', message: REFERENCE_GONE });
    expect(await repos.contentEntries.findById(organizationId, entry.id)).toBeNull();
  });

  it('waits for an in-flight reference and then refuses the delete', async () => {
    const dish = await newDish();
    const entry = entryReferencing([dish.id]);
    // The same protocol as the repository: lock the dish, then write the entry.
    const writer = heldTransaction(async (trx) => {
      await trx.selectFrom('dishes').select('id').where('id', '=', dish.id).forKeyShare().execute();
      await trx
        .insertInto('contentEntries')
        .values({
          ...entry,
          data: JSON.stringify(entry.data),
          publishedData: null,
        })
        .execute();
    });
    await writer.started;
    const deletion = repos.gastronomy.dishes.delete(organizationId, dish.id, dish.revision);
    expect(await settledWithin(deletion, 300)).toBe('pending');
    writer.release();
    await writer.done;
    await expect(deletion).rejects.toMatchObject({ message: DISH_IN_USE });
    expect(await dishExists(dish.id)).toBe(true);
  });

  it('makes a content write wait for an in-flight delete and then refuses it', async () => {
    const dish = await newDish();
    const deleter = heldTransaction(async (trx) => {
      await trx.selectFrom('dishes').select('id').where('id', '=', dish.id).forUpdate().execute();
      await trx.deleteFrom('dishes').where('id', '=', dish.id).execute();
    });
    await deleter.started;
    const entry = entryReferencing([dish.id]);
    const write = repos.contentEntries.create(entry, [{ target: 'dish', id: dish.id }]);
    expect(await settledWithin(write, 300)).toBe('pending');
    deleter.release();
    await deleter.done;
    await expect(write).rejects.toMatchObject({ message: REFERENCE_GONE });
    expect(await repos.contentEntries.findById(organizationId, entry.id)).toBeNull();
  });

  it('never leaves a reference to a deleted dish when saves and deletes race', async () => {
    for (let round = 0; round < 25; round += 1) {
      const dish = await newDish();
      const entry = entryReferencing([dish.id]);
      const [saved, deleted] = await Promise.allSettled([
        repos.contentEntries.create(entry, [{ target: 'dish', id: dish.id }]),
        repos.gastronomy.dishes.delete(organizationId, dish.id, dish.revision),
      ]);
      // Exactly one side wins, and the loser gets a conflict.
      expect([saved.status, deleted.status].sort()).toEqual(['fulfilled', 'rejected']);
      const loser = saved.status === 'rejected' ? saved : deleted;
      expect((loser as PromiseRejectedResult).reason).toMatchObject({ code: 'conflict' });
      const stored = await repos.contentEntries.findById(organizationId, entry.id);
      expect(stored !== null).toBe(await dishExists(dish.id));
    }
  });

  it('does not let ordinary dish updates wait for content writes', async () => {
    const dish = await newDish();
    const writer = heldTransaction(async (trx) => {
      await trx.selectFrom('dishes').select('id').where('id', '=', dish.id).forKeyShare().execute();
    });
    await writer.started;
    try {
      const update = repos.gastronomy.dishes.update(
        { ...dish, name: 'Renamed', revision: dish.revision + 1, updatedAt: now() },
        dish.revision,
      );
      expect(await settledWithin(update, 2000)).toBe('resolved');
    } finally {
      writer.release();
      await writer.done;
    }
  });
});

describe('deleting referenced content entries (D7)', () => {
  it('refuses an entry that another entry references, and allows it afterwards', async () => {
    const target = await repos.contentEntries.create(entryReferencing([]));
    const linking = await repos.contentEntries.create(entryReferencing([target.id]), [
      { target: 'entry', id: target.id },
    ]);
    await expect(repos.contentEntries.delete(organizationId, target.id)).rejects.toMatchObject({
      code: 'conflict',
      reason: 'reference_conflict',
      message: ENTRY_IN_USE,
    });
    expect(await repos.contentEntries.findById(organizationId, target.id)).not.toBeNull();
    await repos.contentEntries.update(
      { ...linking, data: {}, revision: linking.revision + 1 },
      linking.revision,
      [],
    );
    await repos.contentEntries.delete(organizationId, target.id);
    expect(await repos.contentEntries.findById(organizationId, target.id)).toBeNull();
  });

  it('ignores references from the entry itself', async () => {
    const id = generateId();
    await repos.contentEntries.create(entryReferencing([id], { id }), [{ target: 'entry', id }]);
    await repos.contentEntries.delete(organizationId, id);
    expect(await repos.contentEntries.findById(organizationId, id)).toBeNull();
  });

  it('never leaves a reference to a deleted entry when saves and deletes race', async () => {
    for (let round = 0; round < 25; round += 1) {
      const target = await repos.contentEntries.create(entryReferencing([]));
      const linking = await repos.contentEntries.create(entryReferencing([]));
      const [saved, deleted] = await Promise.allSettled([
        repos.contentEntries.update(
          {
            ...linking,
            data: { related: [{ id: target.id }] },
            revision: linking.revision + 1,
          },
          linking.revision,
          [{ target: 'entry', id: target.id }],
        ),
        repos.contentEntries.delete(organizationId, target.id),
      ]);
      expect([saved.status, deleted.status].sort()).toEqual(['fulfilled', 'rejected']);
      const targetStored = await repos.contentEntries.findById(organizationId, target.id);
      const linkingStored = await repos.contentEntries.findById(organizationId, linking.id);
      const references = JSON.stringify(linkingStored?.data ?? {}).includes(target.id);
      expect(references).toBe(targetStored !== null);
    }
  });
});
