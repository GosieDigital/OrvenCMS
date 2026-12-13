/**
 * In-memory implementations of the gastronomy repository ports. They follow
 * the same contract as the PostgreSQL adapter (tenant scoping, access filters,
 * cursor pagination, slug uniqueness) and are intended for fast unit tests.
 */
import { ConflictError, InvalidStateError, NotFoundError } from '@orven/core';
import type { Page } from '../common.js';
import type { Dish, DishVersion, PublishedDish } from '../dish.js';
import type { AccessFilter, GastronomyRepositories, PageRequest } from '../ports.js';

const STALE_DISH = 'The dish was changed by someone else; reload and retry';
const DISH_IN_USE = 'This dish is used by content; remove it from the content first';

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
  /**
   * Connects the content entries that may reference dishes, so `dishes.delete`
   * refuses referenced dishes like the PostgreSQL repository (D7).
   */
  useContentReferences(check: (organizationId: string, id: string) => Promise<boolean>): void;
}

export function createInMemoryGastronomyRepositories(): InMemoryGastronomyStore {
  const organizations = new Map<
    string,
    Parameters<GastronomyRepositories['organizations']['create']>[0]
  >();
  const brands = new Map<string, Parameters<GastronomyRepositories['brands']['create']>[0]>();
  const locations = new Map<string, Parameters<GastronomyRepositories['locations']['create']>[0]>();
  const dishes = new Map<string, Dish>();
  const dishVersions = new Map<string, DishVersion[]>();
  const ownerGrants: { organizationId: string; userId: string }[] = [];
  let contentReferences = (_organizationId: string, _id: string) => Promise.resolve(false);

  /** Compare-and-set and slug check shared by `update` and `publish`. */
  const saveDish = (dish: Dish, expectedRevision: number): ConflictError | null => {
    const existing = dishes.get(dish.id);
    if (
      existing?.organizationId !== dish.organizationId ||
      existing.revision !== expectedRevision
    ) {
      return new ConflictError(STALE_DISH, { reason: 'stale_revision' });
    }
    return slugConflict(
      dishes.values(),
      dish,
      (record) => record.organizationId === dish.organizationId,
    );
  };

  /** Compare-and-set lookup shared by organization, brand and location writes. */
  const current = <T extends Identified & { revision: number }>(
    records: Map<string, T>,
    candidate: T,
    expectedRevision: number,
  ): ConflictError | null => {
    const existing = records.get(candidate.id);
    return existing?.organizationId === candidate.organizationId &&
      existing.revision === expectedRevision
      ? null
      : new ConflictError('The record was changed by someone else; reload and retry', {
          reason: 'stale_revision',
        });
  };

  /** An active location needs an active brand (ADR 0017). */
  const activeBrandProblem = (organizationId: string, brandId: string): Error | null => {
    const brand = brands.get(brandId);
    if (brand?.organizationId !== organizationId) return new NotFoundError('Brand', brandId);
    return brand.archivedAt === null
      ? null
      : new InvalidStateError('Brand is archived; restore it first');
  };

  const brandVisible = (brandId: string | null, access: AccessFilter): boolean =>
    access.brandIds === undefined || (brandId !== null && access.brandIds.includes(brandId));

  return {
    ownerGrants,
    useContentReferences(check) {
      contentReferences = check;
    },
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
      update(organization, expectedRevision) {
        const existing = organizations.get(organization.id);
        if (existing?.revision !== expectedRevision) {
          return Promise.reject(
            new ConflictError('The record was changed by someone else; reload and retry', {
              reason: 'stale_revision',
            }),
          );
        }
        organizations.set(organization.id, structuredClone(organization));
        return Promise.resolve(structuredClone(organization));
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
      list(organizationId, access, page, filter = {}) {
        const items = [...brands.values()].filter(
          (brand) =>
            brand.organizationId === organizationId &&
            brandVisible(brand.id, access) &&
            (filter.includeArchived === true || brand.archivedAt === null),
        );
        return Promise.resolve(
          paginate(
            items.map((item) => structuredClone(item)),
            page,
          ),
        );
      },
      findByIds: (organizationId, ids) => byIds(brands, organizationId, ids),
      update(brand, expectedRevision) {
        const problem =
          current(brands, brand, expectedRevision) ??
          slugConflict(
            brands.values(),
            brand,
            (record) => record.organizationId === brand.organizationId,
          );
        if (problem) return Promise.reject(problem);
        brands.set(brand.id, structuredClone(brand));
        return Promise.resolve(structuredClone(brand));
      },
      archive(brand, expectedRevision) {
        const problem = current(brands, brand, expectedRevision);
        if (problem) return Promise.reject(problem);
        const active = [...locations.values()].some(
          (location) => location.brandId === brand.id && location.archivedAt === null,
        );
        if (active) {
          return Promise.reject(
            new InvalidStateError('The brand has active locations; archive them first'),
          );
        }
        brands.set(brand.id, structuredClone(brand));
        return Promise.resolve(structuredClone(brand));
      },
    },
    locations: {
      create(location) {
        const brandProblem = activeBrandProblem(location.organizationId, location.brandId);
        if (brandProblem) return Promise.reject(brandProblem);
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
            (filter.includeArchived === true || location.archivedAt === null) &&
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
      update(location, expectedRevision) {
        const problem =
          current(locations, location, expectedRevision) ??
          (location.archivedAt === null
            ? activeBrandProblem(location.organizationId, location.brandId)
            : null) ??
          slugConflict(
            locations.values(),
            location,
            (record) => record.brandId === location.brandId,
          );
        if (problem) return Promise.reject(problem);
        locations.set(location.id, structuredClone(location));
        return Promise.resolve(structuredClone(location));
      },
    },
    dishes: {
      create(dish, version) {
        const conflict = slugConflict(
          dishes.values(),
          dish,
          (record) => record.organizationId === dish.organizationId,
        );
        if (conflict) return Promise.reject(conflict);
        dishes.set(dish.id, structuredClone(dish));
        if (version) dishVersions.set(dish.id, [structuredClone(version)]);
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
      update(dish, expectedRevision) {
        const conflict = saveDish(dish, expectedRevision);
        if (conflict) return Promise.reject(conflict);
        dishes.set(dish.id, structuredClone(dish));
        return Promise.resolve(structuredClone(dish));
      },
      publish(dish, version, expectedRevision) {
        const conflict = saveDish(dish, expectedRevision);
        if (conflict) return Promise.reject(conflict);
        const history = dishVersions.get(dish.id) ?? [];
        if (history.some((existing) => existing.version === version.version)) {
          return Promise.reject(new ConflictError(STALE_DISH, { reason: 'stale_revision' }));
        }
        dishes.set(dish.id, structuredClone(dish));
        dishVersions.set(dish.id, [...history, structuredClone(version)]);
        return Promise.resolve(structuredClone(dish));
      },
      async delete(organizationId, dishId, expectedRevision) {
        const existing = dishes.get(dishId);
        if (
          existing?.organizationId === organizationId &&
          (await contentReferences(organizationId, dishId))
        ) {
          throw new ConflictError(DISH_IN_USE, { reason: 'reference_conflict' });
        }
        if (existing?.organizationId !== organizationId || existing.revision !== expectedRevision) {
          throw new ConflictError(STALE_DISH, { reason: 'stale_revision' });
        }
        dishes.delete(dishId);
        dishVersions.delete(dishId);
      },
      listVersions(organizationId, dishId) {
        const dish = dishes.get(dishId);
        if (dish?.organizationId !== organizationId) return Promise.resolve([]);
        return Promise.resolve(
          (dishVersions.get(dishId) ?? [])
            .map((version) => structuredClone(version))
            .sort((left, right) => right.version - left.version),
        );
      },
      findVersion(organizationId, dishId, versionNumber) {
        const dish = dishes.get(dishId);
        const version =
          dish?.organizationId === organizationId
            ? (dishVersions.get(dishId) ?? []).find(
                (candidate) => candidate.version === versionNumber,
              )
            : undefined;
        return Promise.resolve(version ? structuredClone(version) : null);
      },
      findPublishedBrands(organizationId, ids) {
        const brands = new Map<string, string | null>();
        for (const id of ids) {
          const dish = dishes.get(id);
          if (dish?.organizationId !== organizationId || dish.publishedVersion === null) continue;
          const version = (dishVersions.get(id) ?? []).find(
            (candidate) => candidate.version === dish.publishedVersion,
          );
          if (version) brands.set(id, version.snapshot.brandId);
        }
        return Promise.resolve(brands);
      },
      findPublishedByIds(organizationId, ids) {
        const published: PublishedDish[] = [];
        for (const id of ids) {
          const dish = dishes.get(id);
          if (dish?.organizationId !== organizationId || dish.status !== 'published') continue;
          const version = (dishVersions.get(id) ?? []).find(
            (candidate) => candidate.version === dish.publishedVersion,
          );
          if (!version) continue;
          published.push({
            id,
            organizationId,
            version: version.version,
            snapshot: structuredClone(version.snapshot),
            publishedAt: version.publishedAt,
          });
        }
        return Promise.resolve(published);
      },
    },
  };
}
