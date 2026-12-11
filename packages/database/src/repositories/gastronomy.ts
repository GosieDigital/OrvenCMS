import { generateId } from '@orven/core';
import type {
  Allergen,
  Brand,
  DietaryTag,
  Dish,
  GastronomyRepositories,
  Location,
  Organization,
} from '@orven/gastronomy';
import { sql, type Selectable } from 'kysely';
import type { OrvenKysely } from '../connection.js';
import { withErrorTranslation } from '../errors.js';
import type { DishesTable, LocationsTable } from '../schema.js';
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
    createdAt: dish.createdAt,
    updatedAt: dish.updatedAt,
  };
}

/** Returns a SQL predicate that matches nothing when an access list is empty. */
const nothing = sql<boolean>`false`;

/**
 * PostgreSQL implementation of the gastronomy repository ports. Every
 * statement filters by `organization_id`; access lists from RBAC are applied
 * in SQL so restricted users never receive rows they may not see.
 */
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
      list: (organizationId, access, page) => {
        let query = db
          .selectFrom('brands')
          .selectAll()
          .where('organizationId', '=', organizationId);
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
    },

    locations: {
      create: (location: Location) =>
        withErrorTranslation(async () =>
          toLocation(
            await db
              .insertInto('locations')
              .values(locationColumns(location))
              .returningAll()
              .executeTakeFirstOrThrow(),
          ),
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
      create: (dish: Dish) =>
        withErrorTranslation(async () =>
          toDish(
            await db
              .insertInto('dishes')
              .values(dishColumns(dish))
              .returningAll()
              .executeTakeFirstOrThrow(),
          ),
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
      update: (dish: Dish) =>
        withErrorTranslation(async () => {
          const { id, organizationId, createdAt: _createdAt, ...changes } = dishColumns(dish);
          const row = await db
            .updateTable('dishes')
            .set(changes)
            .where('organizationId', '=', organizationId)
            .where('id', '=', id)
            .returningAll()
            .executeTakeFirst();
          if (!row) throw new Error(`Dish ${id} disappeared during update`);
          return toDish(row);
        }),
      delete: async (organizationId, dishId) => {
        await db
          .deleteFrom('dishes')
          .where('organizationId', '=', organizationId)
          .where('id', '=', dishId)
          .execute();
      },
    },
  };
}
