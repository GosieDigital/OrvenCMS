import { ConflictError, InvalidStateError, NotFoundError, generateId } from '@orven/core';
import type {
  Allergen,
  Brand,
  DietaryTag,
  Dish,
  DishSnapshot,
  DishVersion,
  GastronomyRepositories,
  Location,
  Organization,
} from '@orven/gastronomy';
import { sql, type Selectable } from 'kysely';
import type { OrvenKysely } from '../connection.js';
import { withErrorTranslation } from '../errors.js';
import type { DishVersionsTable, DishesTable, LocationsTable } from '../schema.js';
import { contentReferences } from './content.js';
import { paginate, uuidsOnly } from './shared.js';

function toLocation(row: Selectable<LocationsTable>): Location {
  return { ...row };
}

/** Column values for inserting a location (JSON columns serialized). */
export function locationColumns(location: Location) {
  return {
    ...location,
    address: JSON.stringify(location.address),
    openingHours: JSON.stringify(location.openingHours),
  };
}

function toDish(row: Selectable<DishesTable>): Dish {
  const { basePriceAmountMinor, basePriceCurrency, allergens, dietaryTags, ...rest } = row;
  return {
    ...rest,
    allergens: allergens as Allergen[],
    dietaryTags: dietaryTags as DietaryTag[],
    basePrice:
      basePriceAmountMinor === null || basePriceCurrency === null
        ? null
        : { amountMinor: basePriceAmountMinor, currency: basePriceCurrency },
  };
}

function dishColumns(dish: Dish) {
  return {
    id: dish.id,
    organizationId: dish.organizationId,
    brandId: dish.brandId,
    name: dish.name,
    slug: dish.slug,
    description: dish.description,
    allergens: dish.allergens,
    dietaryTags: dish.dietaryTags,
    basePriceAmountMinor: dish.basePrice?.amountMinor ?? null,
    basePriceCurrency: dish.basePrice?.currency ?? null,
    status: dish.status,
    publishedAt: dish.publishedAt,
    revision: dish.revision,
    publishedVersion: dish.publishedVersion,
    publishedRevision: dish.publishedRevision,
    createdAt: dish.createdAt,
    updatedAt: dish.updatedAt,
  };
}

const STALE_DISH = 'The dish was changed by someone else; reload and retry';
const DISH_IN_USE = 'This dish is used by content; remove it from the content first';
const STALE_RECORD = 'The record was changed by someone else; reload and retry';

/**
 * Locks the brand row against archiving (FOR SHARE) and requires it to be
 * active, so an active location never ends up under an archived brand
 * (ADR 0017). `brands.archive` takes FOR UPDATE on the same row.
 */
async function lockActiveBrand(
  trx: OrvenKysely,
  organizationId: string,
  brandId: string,
): Promise<void> {
  const brand = await trx
    .selectFrom('brands')
    .select(['id', 'archivedAt'])
    .where('organizationId', '=', organizationId)
    .where('id', '=', brandId)
    .forShare()
    .executeTakeFirst();
  if (!brand) throw new NotFoundError('Brand', brandId);
  if (brand.archivedAt !== null) {
    throw new InvalidStateError('Brand is archived; restore it first');
  }
}

function toDishVersion(row: Selectable<DishVersionsTable>): DishVersion {
  return { ...row, snapshot: row.snapshot as unknown as DishSnapshot };
}

function dishVersionColumns(version: DishVersion) {
  return { ...version, snapshot: JSON.stringify(version.snapshot) };
}

/** Returns a SQL predicate that matches nothing when an access list is empty. */
const nothing = sql<boolean>`false`;

/**
 * PostgreSQL implementation of the gastronomy repository ports. Every
 * statement filters by `organization_id`; access lists from RBAC are applied
 * in SQL so restricted users never receive rows they may not see.
 */
/** Compare-and-set write of a dish working copy (DB-03). */
async function saveDish(db: OrvenKysely, dish: Dish, expectedRevision: number): Promise<Dish> {
  const { id, organizationId, createdAt: _createdAt, ...changes } = dishColumns(dish);
  const row = await db
    .updateTable('dishes')
    .set(changes)
    .where('organizationId', '=', organizationId)
    .where('id', '=', id)
    .where('revision', '=', expectedRevision)
    .returningAll()
    .executeTakeFirst();
  if (!row)
    throw new ConflictError(STALE_DISH, {
      reason: 'stale_revision',
      details: { id, expectedRevision },
    });
  return toDish(row);
}

/** Compare-and-set write of a brand (GAS-01). */
async function saveRecord(
  db: OrvenKysely,
  table: 'brands',
  record: Brand,
  expectedRevision: number,
): Promise<Brand> {
  const { id, organizationId, createdAt: _createdAt, ...changes } = record;
  const row = await db
    .updateTable(table)
    .set(changes)
    .where('organizationId', '=', organizationId)
    .where('id', '=', id)
    .where('revision', '=', expectedRevision)
    .returningAll()
    .executeTakeFirst();
  if (!row)
    throw new ConflictError(STALE_RECORD, {
      reason: 'stale_revision',
      details: { id, expectedRevision },
    });
  return row;
}

export function createGastronomyRepositories(db: OrvenKysely): GastronomyRepositories {
  return {
    organizations: {
      create: (organization: Organization, owner) =>
        withErrorTranslation(() =>
          db.transaction().execute(async (trx) => {
            const created = await trx
              .insertInto('organizations')
              .values(organization)
              .returningAll()
              .executeTakeFirstOrThrow();
            await trx
              .insertInto('roleAssignments')
              .values({
                id: generateId(),
                userId: owner.userId,
                role: 'owner',
                organizationId: organization.id,
                brandId: null,
                locationId: null,
              })
              .execute();
            return created;
          }),
        ),
      findById: async (id) =>
        (await db
          .selectFrom('organizations')
          .selectAll()
          .where('id', '=', id)
          .executeTakeFirst()) ?? null,
      listByIds: async (ids) => {
        if (ids.length === 0) return [];
        return db
          .selectFrom('organizations')
          .selectAll()
          .where('id', 'in', ids)
          .orderBy('name')
          .execute();
      },
      update: (organization, expectedRevision) =>
        withErrorTranslation(async () => {
          const { id, createdAt: _createdAt, ...changes } = organization;
          const row = await db
            .updateTable('organizations')
            .set(changes)
            .where('id', '=', id)
            .where('revision', '=', expectedRevision)
            .returningAll()
            .executeTakeFirst();
          if (!row)
            throw new ConflictError(STALE_RECORD, {
              reason: 'stale_revision',
              details: { id, expectedRevision },
            });
          return row;
        }),
    },

    brands: {
      create: (brand: Brand) =>
        withErrorTranslation(() =>
          db.insertInto('brands').values(brand).returningAll().executeTakeFirstOrThrow(),
        ),
      findById: async (organizationId, brandId) =>
        (await db
          .selectFrom('brands')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('id', '=', brandId)
          .executeTakeFirst()) ?? null,
      list: (organizationId, access, page, filter = {}) => {
        let query = db
          .selectFrom('brands')
          .selectAll()
          .where('organizationId', '=', organizationId);
        if (filter.includeArchived !== true) query = query.where('archivedAt', 'is', null);
        if (access.brandIds !== undefined) {
          const brandIds = access.brandIds;
          query = brandIds.length === 0 ? query.where(nothing) : query.where('id', 'in', brandIds);
        }
        return paginate(query, 'id', page);
      },
      findByIds: async (organizationId, ids) => {
        const validIds = uuidsOnly(ids);
        if (validIds.length === 0) return [];
        return db
          .selectFrom('brands')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('id', 'in', validIds)
          .orderBy('id')
          .execute();
      },
      update: (brand, expectedRevision) =>
        withErrorTranslation(() => saveRecord(db, 'brands', brand, expectedRevision)),
      archive: (brand, expectedRevision) =>
        withErrorTranslation(() =>
          db.transaction().execute(async (trx) => {
            // Waits for location writes holding FOR SHARE on the brand, then
            // counts with a fresh snapshot (READ COMMITTED: new statement).
            const locked = await trx
              .selectFrom('brands')
              .select('revision')
              .where('organizationId', '=', brand.organizationId)
              .where('id', '=', brand.id)
              .forUpdate()
              .executeTakeFirst();
            if (locked?.revision !== expectedRevision) {
              throw new ConflictError(STALE_RECORD, {
                reason: 'stale_revision',
                details: { id: brand.id, expectedRevision },
              });
            }
            const active = await trx
              .selectFrom('locations')
              .select('id')
              .where('organizationId', '=', brand.organizationId)
              .where('brandId', '=', brand.id)
              .where('archivedAt', 'is', null)
              .limit(1)
              .executeTakeFirst();
            if (active) {
              throw new InvalidStateError('The brand has active locations; archive them first');
            }
            return saveRecord(trx, 'brands', brand, expectedRevision);
          }),
        ),
    },

    locations: {
      create: (location: Location) =>
        withErrorTranslation(() =>
          db.transaction().execute(async (trx) => {
            await lockActiveBrand(trx, location.organizationId, location.brandId);
            return toLocation(
              await trx
                .insertInto('locations')
                .values(locationColumns(location))
                .returningAll()
                .executeTakeFirstOrThrow(),
            );
          }),
        ),
      update: (location: Location, expectedRevision: number) =>
        withErrorTranslation(() =>
          db.transaction().execute(async (trx) => {
            if (location.archivedAt === null) {
              await lockActiveBrand(trx, location.organizationId, location.brandId);
            }
            const {
              id,
              organizationId,
              createdAt: _createdAt,
              ...changes
            } = locationColumns(location);
            const row = await trx
              .updateTable('locations')
              .set(changes)
              .where('organizationId', '=', organizationId)
              .where('id', '=', id)
              .where('revision', '=', expectedRevision)
              .returningAll()
              .executeTakeFirst();
            if (!row) {
              throw new ConflictError(STALE_RECORD, {
                reason: 'stale_revision',
                details: { id, expectedRevision },
              });
            }
            return toLocation(row);
          }),
        ),
      findById: async (organizationId, locationId) => {
        const row = await db
          .selectFrom('locations')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('id', '=', locationId)
          .executeTakeFirst();
        return row ? toLocation(row) : null;
      },
      list: async (organizationId, filter, access, page) => {
        let query = db
          .selectFrom('locations')
          .selectAll()
          .where('organizationId', '=', organizationId);
        if (filter.brandId !== undefined) query = query.where('brandId', '=', filter.brandId);
        if (filter.includeArchived !== true) query = query.where('archivedAt', 'is', null);
        if (access.brandIds !== undefined || access.locationIds !== undefined) {
          const brandIds = access.brandIds ?? [];
          const locationIds = access.locationIds ?? [];
          query = query.where((eb) =>
            eb.or([
              brandIds.length > 0 ? eb('brandId', 'in', brandIds) : nothing,
              locationIds.length > 0 ? eb('id', 'in', locationIds) : nothing,
            ]),
          );
        }
        const result = await paginate(query, 'id', page);
        return { ...result, items: result.items.map(toLocation) };
      },
      findByIds: async (organizationId, ids) => {
        const validIds = uuidsOnly(ids);
        if (validIds.length === 0) return [];
        const rows = await db
          .selectFrom('locations')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('id', 'in', validIds)
          .orderBy('id')
          .execute();
        return rows.map(toLocation);
      },
    },

    dishes: {
      create: (dish, version) =>
        withErrorTranslation(() =>
          db.transaction().execute(async (trx) => {
            const created = toDish(
              await trx
                .insertInto('dishes')
                .values(dishColumns(dish))
                .returningAll()
                .executeTakeFirstOrThrow(),
            );
            if (version) {
              await trx
                .insertInto('dishVersions')
                .values(
                  dishVersionColumns({
                    ...version,
                    organizationId: created.organizationId,
                    dishId: created.id,
                  }),
                )
                .execute();
            }
            return created;
          }),
        ),
      findById: async (organizationId, dishId) => {
        const row = await db
          .selectFrom('dishes')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('id', '=', dishId)
          .executeTakeFirst();
        return row ? toDish(row) : null;
      },
      list: async (organizationId, filter, access, page) => {
        let query = db
          .selectFrom('dishes')
          .selectAll()
          .where('organizationId', '=', organizationId);
        if (filter.brandId !== undefined) query = query.where('brandId', '=', filter.brandId);
        if (filter.status !== undefined) query = query.where('status', '=', filter.status);
        if (access.brandIds !== undefined) {
          const brandIds = access.brandIds;
          query =
            brandIds.length === 0 ? query.where(nothing) : query.where('brandId', 'in', brandIds);
        }
        const result = await paginate(query, 'id', page);
        return { ...result, items: result.items.map(toDish) };
      },
      findByIds: async (organizationId, ids) => {
        const validIds = uuidsOnly(ids);
        if (validIds.length === 0) return [];
        const rows = await db
          .selectFrom('dishes')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('id', 'in', validIds)
          .orderBy('id')
          .execute();
        return rows.map(toDish);
      },
      update: (dish, expectedRevision) =>
        withErrorTranslation(async () => saveDish(db, dish, expectedRevision)),
      publish: (dish, version, expectedRevision) =>
        withErrorTranslation(() =>
          db.transaction().execute(async (trx) => {
            const saved = await saveDish(trx, dish, expectedRevision);
            await trx
              .insertInto('dishVersions')
              .values(
                dishVersionColumns({
                  ...version,
                  // The snapshot always belongs to the saved dish's organization.
                  organizationId: saved.organizationId,
                  dishId: saved.id,
                }),
              )
              .execute();
            return saved;
          }),
        ),
      delete: (organizationId, dishId, expectedRevision) =>
        db.transaction().execute(async (trx) => {
          // D7: lock the dish, then look for content that references it. A
          // content write locks the dishes it references (FOR KEY SHARE), so a
          // reference committed meanwhile is seen here, and a later one finds
          // the dish gone. No cascade: a referenced dish is refused.
          if (uuidsOnly([dishId]).length === 0) {
            throw new ConflictError(STALE_DISH, {
              reason: 'stale_revision',
              details: { id: dishId, expectedRevision },
            });
          }
          const row = await trx
            .selectFrom('dishes')
            .select('id')
            .where('organizationId', '=', organizationId)
            .where('id', '=', dishId)
            .forUpdate()
            .executeTakeFirst();
          if (row && (await contentReferences(trx, organizationId, dishId))) {
            throw new ConflictError(DISH_IN_USE, {
              reason: 'reference_conflict',
              details: { id: dishId },
            });
          }
          // Snapshots are removed by the composite foreign key (ON DELETE CASCADE).
          const result = await trx
            .deleteFrom('dishes')
            .where('organizationId', '=', organizationId)
            .where('id', '=', dishId)
            .where('revision', '=', expectedRevision)
            .executeTakeFirst();
          if (result.numDeletedRows === 0n) {
            throw new ConflictError(STALE_DISH, {
              reason: 'stale_revision',
              details: { id: dishId, expectedRevision },
            });
          }
        }),
      listVersions: async (organizationId, dishId) => {
        if (uuidsOnly([dishId]).length === 0) return [];
        const rows = await db
          .selectFrom('dishVersions')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('dishId', '=', dishId)
          .orderBy('version', 'desc')
          .execute();
        return rows.map(toDishVersion);
      },
      findVersion: async (organizationId, dishId, version) => {
        if (uuidsOnly([dishId]).length === 0 || !Number.isSafeInteger(version)) return null;
        const row = await db
          .selectFrom('dishVersions')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .where('dishId', '=', dishId)
          .where('version', '=', version)
          .executeTakeFirst();
        return row ? toDishVersion(row) : null;
      },
      findPublishedBrands: async (organizationId, ids) => {
        const validIds = uuidsOnly(ids);
        const brands = new Map<string, string | null>();
        if (validIds.length === 0) return brands;
        const rows = await db
          .selectFrom('dishes')
          .innerJoin('dishVersions', (join) =>
            join
              .onRef('dishVersions.organizationId', '=', 'dishes.organizationId')
              .onRef('dishVersions.dishId', '=', 'dishes.id')
              .onRef('dishVersions.version', '=', 'dishes.publishedVersion'),
          )
          .select(['dishes.id', 'dishVersions.snapshot'])
          .where('dishes.organizationId', '=', organizationId)
          .where('dishes.id', 'in', validIds)
          .execute();
        for (const row of rows) {
          brands.set(row.id, (row.snapshot as unknown as DishSnapshot).brandId);
        }
        return brands;
      },
      findPublishedByIds: async (organizationId, ids) => {
        const validIds = uuidsOnly(ids);
        if (validIds.length === 0) return [];
        const rows = await db
          .selectFrom('dishes')
          .innerJoin('dishVersions', (join) =>
            join
              .onRef('dishVersions.organizationId', '=', 'dishes.organizationId')
              .onRef('dishVersions.dishId', '=', 'dishes.id')
              .onRef('dishVersions.version', '=', 'dishes.publishedVersion'),
          )
          .select([
            'dishes.id',
            'dishes.organizationId',
            'dishVersions.version',
            'dishVersions.snapshot',
            'dishVersions.publishedAt',
          ])
          .where('dishes.organizationId', '=', organizationId)
          .where('dishes.status', '=', 'published')
          .where('dishes.id', 'in', validIds)
          .orderBy('dishes.id')
          .execute();
        return rows.map((row) => ({ ...row, snapshot: row.snapshot as unknown as DishSnapshot }));
      },
    },
  };
}
