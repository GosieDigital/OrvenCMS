/**
 * In-memory implementations of the gastronomy repository ports. They follow
 * the same contract as the PostgreSQL adapter (tenant scoping, access filters,
 * cursor pagination, slug uniqueness) and are intended for fast unit tests.
 */
import { ConflictError, NotFoundError } from '@orven/core';
import type { Page } from '../common.js';
import type { AccessFilter, GastronomyRepositories, PageRequest } from '../ports.js';

interface Identified {
  id: string;
  organizationId: string;
}

function paginate<T extends { id: string }>(items: T[], page: PageRequest): Page<T> {
  const sorted = [...items].sort((left, right) => left.id.localeCompare(right.id));
  const start =
    page.cursor === undefined ? sorted : sorted.filter((item) => item.id > (page.cursor ?? ''));
  const slice = start.slice(0, page.limit);
  const hasMore = start.length > page.limit;
  return { items: slice, nextCursor: hasMore ? (slice.at(-1)?.id ?? null) : null };
}

function slugConflict<T extends Identified & { slug: string }>(
  records: Iterable<T>,
  candidate: T,
  sameNamespace: (record: T) => boolean,
): ConflictError | null {
  for (const record of records) {
    if (record.id !== candidate.id && sameNamespace(record) && record.slug === candidate.slug) {
      return new ConflictError(`Slug "${candidate.slug}" is already in use`, {
        reason: 'slug_taken',
        details: { field: 'slug' },
      });
    }
  }
  return null;
}

function byIds<T extends Identified>(
  records: Map<string, T>,
  organizationId: string,
  ids: readonly string[],
): Promise<T[]> {
  return Promise.resolve(
    ids
      .map((id) => records.get(id))
      .filter((record): record is T => record?.organizationId === organizationId)
      .map((record) => structuredClone(record)),
  );
}

export interface InMemoryGastronomyStore extends GastronomyRepositories {
  /** Owner grants recorded by `organizations.create`. */
  readonly ownerGrants: { organizationId: string; userId: string }[];
}

export function createInMemoryGastronomyRepositories(): InMemoryGastronomyStore {
  const organizations = new Map<
    string,
    Parameters<GastronomyRepositories['organizations']['create']>[0]
  >();
  const brands = new Map<string, Parameters<GastronomyRepositories['brands']['create']>[0]>();
  const locations = new Map<string, Parameters<GastronomyRepositories['locations']['create']>[0]>();
  const dishes = new Map<string, Parameters<GastronomyRepositories['dishes']['create']>[0]>();
  const ownerGrants: { organizationId: string; userId: string }[] = [];

  const brandVisible = (brandId: string | null, access: AccessFilter): boolean =>
    access.brandIds === undefined || (brandId !== null && access.brandIds.includes(brandId));

  return {
    ownerGrants,
    organizations: {
      create(organization, owner) {
        for (const existing of organizations.values()) {
          if (existing.slug === organization.slug) {
            return Promise.reject(
              new ConflictError(`Slug "${organization.slug}" is already in use`, {
                reason: 'slug_taken',
                details: { field: 'slug' },
              }),
            );
          }
        }
        organizations.set(organization.id, structuredClone(organization));
        ownerGrants.push({ organizationId: organization.id, userId: owner.userId });
        return Promise.resolve(structuredClone(organization));
      },
      findById(id) {
        const found = organizations.get(id);
        return Promise.resolve(found ? structuredClone(found) : null);
      },
      listByIds(ids) {
        return Promise.resolve(
          [...organizations.values()]
            .filter((organization) => ids.includes(organization.id))
            .sort((left, right) => left.name.localeCompare(right.name))
            .map((organization) => structuredClone(organization)),
        );
      },
    },
    brands: {
      create(brand) {
        const conflict = slugConflict(
          brands.values(),
          brand,
          (record) => record.organizationId === brand.organizationId,
        );
        if (conflict) return Promise.reject(conflict);
        brands.set(brand.id, structuredClone(brand));
        return Promise.resolve(structuredClone(brand));
      },
      findById(organizationId, brandId) {
        const found = brands.get(brandId);
        return Promise.resolve(
          found?.organizationId === organizationId ? structuredClone(found) : null,
        );
      },
      list(organizationId, access, page) {
        const items = [...brands.values()].filter(
          (brand) => brand.organizationId === organizationId && brandVisible(brand.id, access),
        );
        return Promise.resolve(
          paginate(
            items.map((item) => structuredClone(item)),
            page,
          ),
        );
      },
      findByIds: (organizationId, ids) => byIds(brands, organizationId, ids),
    },
    locations: {
      create(location) {
        const conflict = slugConflict(
          locations.values(),
          location,
          (record) => record.brandId === location.brandId,
        );
        if (conflict) return Promise.reject(conflict);
        locations.set(location.id, structuredClone(location));
        return Promise.resolve(structuredClone(location));
      },
      findById(organizationId, locationId) {
        const found = locations.get(locationId);
        return Promise.resolve(
          found?.organizationId === organizationId ? structuredClone(found) : null,
        );
      },
      list(organizationId, filter, access, page) {
        const restricted = access.brandIds !== undefined || access.locationIds !== undefined;
        const items = [...locations.values()].filter(
          (location) =>
            location.organizationId === organizationId &&
            (filter.brandId === undefined || location.brandId === filter.brandId) &&
            (!restricted ||
              (access.brandIds ?? []).includes(location.brandId) ||
              (access.locationIds ?? []).includes(location.id)),
        );
        return Promise.resolve(
          paginate(
            items.map((item) => structuredClone(item)),
            page,
          ),
        );
      },
      findByIds: (organizationId, ids) => byIds(locations, organizationId, ids),
    },
    dishes: {
      create(dish) {
        const conflict = slugConflict(
          dishes.values(),
          dish,
          (record) => record.organizationId === dish.organizationId,
        );
        if (conflict) return Promise.reject(conflict);
        dishes.set(dish.id, structuredClone(dish));
        return Promise.resolve(structuredClone(dish));
      },
      findById(organizationId, dishId) {
        const found = dishes.get(dishId);
        return Promise.resolve(
          found?.organizationId === organizationId ? structuredClone(found) : null,
        );
      },
      list(organizationId, filter, access, page) {
        const items = [...dishes.values()].filter(
          (dish) =>
            dish.organizationId === organizationId &&
            (filter.brandId === undefined || dish.brandId === filter.brandId) &&
            (filter.status === undefined || dish.status === filter.status) &&
            brandVisible(dish.brandId, access),
        );
        return Promise.resolve(
          paginate(
            items.map((item) => structuredClone(item)),
            page,
          ),
        );
      },
      findByIds: (organizationId, ids) => byIds(dishes, organizationId, ids),
      update(dish) {
        const existing = dishes.get(dish.id);
        if (existing?.organizationId !== dish.organizationId) {
          return Promise.reject(new NotFoundError('Dish', dish.id));
        }
        const conflict = slugConflict(
          dishes.values(),
          dish,
          (record) => record.organizationId === dish.organizationId,
        );
        if (conflict) return Promise.reject(conflict);
        dishes.set(dish.id, structuredClone(dish));
        return Promise.resolve(structuredClone(dish));
      },
      delete(organizationId, dishId) {
        const existing = dishes.get(dishId);
        if (existing?.organizationId !== organizationId) {
          return Promise.reject(new NotFoundError('Dish', dishId));
        }
        dishes.delete(dishId);
        return Promise.resolve();
      },
    },
  };
}
