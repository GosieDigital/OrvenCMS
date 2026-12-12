import {
  PreconditionFailedError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
  brandScope,
  generateId,
  locationScope,
  organizationScope,
  systemClock,
  toValidationIssues,
  type Clock,
  type EventBus,
  type ResourceScope,
} from '@orven/core';
import {
  assertTenantContext,
  createAuthorizationSubject,
  createTenantContext,
  organizationIdsOf,
  requirePlatformPermission,
  type AuthContext,
  type AuthorizationSubject,
  type TenantContext,
} from '@orven/permissions';
import type { z } from 'zod';
import { normalizeTags } from './allergens.js';
import {
  createBrandInputSchema,
  updateBrandInputSchema,
  type Brand,
  type CreateBrandInput,
  type UpdateBrandInput,
} from './brand.js';
import { idSchema, pageQuerySchema, slugify, type Page, type PageQuery } from './common.js';
import {
  createDishInputSchema,
  dishListFilterSchema,
  hasUnpublishedChanges,
  snapshotOf,
  updateDishInputSchema,
  type CreateDishInput,
  type Dish,
  type DishCapabilities,
  type DishListFilter,
  type DishSnapshot,
  type DishVersion,
  type RequestedDishStatus,
  type UpdateDishInput,
} from './dish.js';
import type { GastronomyEvents } from './events.js';
import {
  createLocationInputSchema,
  updateLocationInputSchema,
  type CreateLocationInput,
  type Location,
  type UpdateLocationInput,
} from './location.js';
import {
  createOrganizationInputSchema,
  updateOrganizationInputSchema,
  type CreateOrganizationInput,
  type Organization,
  type UpdateOrganizationInput,
} from './organization.js';
import type { GastronomyRepositories } from './ports.js';

/** The authenticated caller before a tenant has been selected. */
export type Actor = AuthorizationSubject;

export interface GastronomyServiceOptions {
  repositories: GastronomyRepositories;
  /** Receives domain events after successful changes; omit to disable events. */
  events?: EventBus<GastronomyEvents>;
  clock?: Clock;
  generateId?: () => string;
}

export interface ResolveTenantOptions {
  auth: AuthContext;
  /** Narrow to a brand; verified to belong to the organization. */
  brandId?: string | undefined;
  /** Narrow to a location; verified to belong to the organization (and brand, if given). */
  locationId?: string | undefined;
}

export function parseInput<TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown,
  what: string,
): z.output<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(`Invalid ${what}`, toValidationIssues(result.error.issues));
  }
  return result.data;
}

function dishScope(dish: Pick<Dish, 'organizationId' | 'brandId'>): ResourceScope {
  return dish.brandId === null
    ? organizationScope(dish.organizationId)
    : brandScope(dish.organizationId, dish.brandId);
}

/**
 * The scopes a publication decision on `dish` affects (ADR 0015): the working
 * copy's scope and, if a snapshot is delivered or kept under another brand,
 * that snapshot's scope (the working copy may have moved since it was
 * published). `snapshotBrandId` is `undefined` when the dish has no snapshot.
 * Enforcement and capabilities both use this function.
 */
function publicationScopesFor(
  dish: Dish,
  snapshotBrandId: string | null | undefined,
): ResourceScope[] {
  const scopes = [dishScope(dish)];
  if (snapshotBrandId !== undefined && snapshotBrandId !== dish.brandId) {
    scopes.push(dishScope({ organizationId: dish.organizationId, brandId: snapshotBrandId }));
  }
  return scopes;
}

/** Options of dish writes. */
export interface DishWriteOptions {
  /**
   * The revision the caller last read (`If-Match`). A mismatch is a 409, so a
   * stale client cannot overwrite someone else's change (DB-03). Every write
   * also compares against the revision it loaded, whether or not this is set.
   */
  expectedRevision?: number | undefined;
}

const STALE_DISH = 'The dish was changed by someone else; reload and retry';

/** Options of organization, brand and location writes (GAS-01): as {@link DishWriteOptions}. */
export interface WriteOptions {
  /** The revision the caller last read (`If-Match`); a mismatch is a 412. */
  expectedRevision?: number | undefined;
}

/** 412 when the caller stated a revision that is no longer current. */
function checkExpectedRevision(
  current: { revision: number },
  expectedRevision: number | undefined,
  what: string,
): void {
  if (expectedRevision !== undefined && expectedRevision !== current.revision) {
    throw new PreconditionFailedError(`The ${what} was changed by someone else; reload and retry`, {
      details: { currentRevision: current.revision },
    });
  }
}

/** Archived brands and locations are read-only and take nothing new (ADR 0017). */
function assertActive(record: { archivedAt: Date | null }, what: 'Brand' | 'Location'): void {
  if (record.archivedAt !== null) {
    throw new InvalidStateError(`${what} is archived; restore it first`);
  }
}

function checkRevision(dish: Dish, expectedRevision: number | undefined): void {
  if (expectedRevision !== undefined && expectedRevision !== dish.revision) {
    throw new PreconditionFailedError(STALE_DISH, {
      details: { currentRevision: dish.revision },
    });
  }
}

const sameSnapshot = (left: DishSnapshot, right: DishSnapshot): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * Maps a requested status (including the deprecated `archived` and `draft`
 * values of the pre-ADR-0015 API) to a publication operation on `current`.
 */
function requestedTransition(
  current: Dish['status'],
  requested: RequestedDishStatus | undefined,
): 'publish' | 'unpublish' | undefined {
  if (requested === undefined) return undefined;
  if (requested === 'published') return 'publish';
  if (current === 'published') return 'unpublish';
  if (requested === 'unpublished' && current === 'draft') {
    throw new InvalidStateError('A draft dish has never been published', {
      details: { from: current, to: requested },
    });
  }
  // `draft`, `archived` or `unpublished` on a dish that is not delivered: nothing to do.
  return undefined;
}

export type GastronomyService = ReturnType<typeof createGastronomyService>;

/**
 * Use cases of the hospitality domain.
 *
 * Every tenant-scoped use case takes a {@link TenantContext}, which only
 * {@link GastronomyService.tenancy.resolve} (or `createTenantContext`) can
 * produce after checking membership. The organization id always comes from
 * that context, never from a separate argument, so a caller cannot combine a
 * valid context with a foreign tenant id. Repositories are always called with
 * `tenant.organizationId` and, for lists, the access filter derived from the
 * context.
 */
export function createGastronomyService(options: GastronomyServiceOptions) {
  const { repositories } = options;
  const events = options.events;
  const clock = options.clock ?? systemClock;
  const newId = options.generateId ?? (() => generateId());

  const requireBrand = async (tenant: TenantContext, brandId: string): Promise<Brand> => {
    const brand = idSchema.safeParse(brandId).success
      ? await repositories.brands.findById(tenant.organizationId, brandId)
      : null;
    if (!brand) throw new NotFoundError('Brand', brandId);
    return brand;
  };

  const requireLocation = async (tenant: TenantContext, locationId: string): Promise<Location> => {
    const location = idSchema.safeParse(locationId).success
      ? await repositories.locations.findById(tenant.organizationId, locationId)
      : null;
    if (!location) throw new NotFoundError('Location', locationId);
    return location;
  };

  const requireDish = async (tenant: TenantContext, dishId: string): Promise<Dish> => {
    const dish = idSchema.safeParse(dishId).success
      ? await repositories.dishes.findById(tenant.organizationId, dishId)
      : null;
    if (!dish) throw new NotFoundError('Dish', dishId);
    return dish;
  };

  const page = (query: Partial<PageQuery> | undefined): PageQuery =>
    parseInput(pageQuerySchema, query ?? {}, 'pagination');

  /**
   * Central factory for tenant contexts: membership from the caller's
   * server-side role assignments, brand and location verified against the
   * database. Used by the HTTP middleware and by any other entry point.
   */
  const tenancy = {
    async resolve(
      untrustedActor: Actor,
      organizationId: string,
      resolveOptions: ResolveTenantOptions,
    ): Promise<TenantContext> {
      if (!idSchema.safeParse(organizationId).success) {
        throw new NotFoundError('Organization', organizationId);
      }
      // One snapshot for the whole resolution (SEC-06): the base and the scoped
      // context are derived from the same frozen subject, across the awaits below.
      const actor = createAuthorizationSubject(untrustedActor);
      // Membership first: non-members learn nothing about brands or locations.
      const base = createTenantContext(actor, organizationId, { auth: resolveOptions.auth });
      const { brandId, locationId } = resolveOptions;
      if (locationId !== undefined) {
        const location = await requireLocation(base, locationId);
        if (brandId !== undefined && location.brandId !== brandId) {
          throw new NotFoundError('Location', locationId);
        }
        return createTenantContext(actor, organizationId, {
          auth: resolveOptions.auth,
          scope: locationScope(organizationId, location.brandId, location.id),
        });
      }
      if (brandId !== undefined) {
        const brand = await requireBrand(base, brandId);
        return createTenantContext(actor, organizationId, {
          auth: resolveOptions.auth,
          scope: brandScope(organizationId, brand.id),
        });
      }
      return base;
    },
  };

  const organizations = {
    /**
     * Creating an organization is a platform operation (ADR 0014): it needs the
     * explicit grant `platform:create-organization`. Being signed in, or
     * holding any organization role, is not enough.
     */
    async create(actor: Actor, input: CreateOrganizationInput): Promise<Organization> {
      requirePlatformPermission(actor, 'platform:create-organization');
      const data = parseInput(createOrganizationInputSchema, input, 'organization');
      const now = clock.now();
      const organization = await repositories.organizations.create(
        {
          id: newId(),
          name: data.name,
          slug: data.slug ?? slugify(data.name),
          defaultLocale: data.defaultLocale,
          defaultCurrency: data.defaultCurrency,
          revision: 1,
          createdAt: now,
          updatedAt: now,
        },
        { userId: actor.userId },
      );
      await events?.emit('organization.created', { organization, actorUserId: actor.userId });
      return organization;
    },

    /** Organizations in which the actor holds any role. */
    async list(actor: Actor): Promise<Organization[]> {
      return repositories.organizations.listByIds(organizationIdsOf(actor));
    },

    async get(tenant: TenantContext): Promise<Organization> {
      assertTenantContext(tenant);
      tenant.require('organization:read', organizationScope(tenant.organizationId));
      const organization = await repositories.organizations.findById(tenant.organizationId);
      if (!organization) throw new NotFoundError('Organization', tenant.organizationId);
      return organization;
    },

    /** Name, default locale and currency (GAS-01); needs `organization:update`. */
    async update(
      tenant: TenantContext,
      input: UpdateOrganizationInput,
      options: WriteOptions = {},
    ): Promise<Organization> {
      assertTenantContext(tenant);
      tenant.require('organization:update', organizationScope(tenant.organizationId));
      const data = parseInput(updateOrganizationInputSchema, input, 'organization');
      const previous = await repositories.organizations.findById(tenant.organizationId);
      if (!previous) throw new NotFoundError('Organization', tenant.organizationId);
      checkExpectedRevision(previous, options.expectedRevision, 'organization');
      const organization = await repositories.organizations.update(
        {
          ...previous,
          name: data.name ?? previous.name,
          defaultLocale: data.defaultLocale ?? previous.defaultLocale,
          defaultCurrency: data.defaultCurrency ?? previous.defaultCurrency,
          revision: previous.revision + 1,
          updatedAt: clock.now(),
        },
        previous.revision,
      );
      await events?.emit('organization.updated', {
        organization,
        previous,
        actorUserId: tenant.userId,
      });
      return organization;
    },
  };

  const brands = {
    async create(tenant: TenantContext, input: CreateBrandInput): Promise<Brand> {
      assertTenantContext(tenant);
      tenant.require('brand:create', organizationScope(tenant.organizationId));
      const data = parseInput(createBrandInputSchema, input, 'brand');
      const now = clock.now();
      const brand = await repositories.brands.create({
        id: newId(),
        organizationId: tenant.organizationId,
        name: data.name,
        slug: data.slug ?? slugify(data.name),
        description: data.description ?? null,
        revision: 1,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      await events?.emit('brand.created', { brand, actorUserId: tenant.userId });
      return brand;
    },

    /** Active brands; `includeArchived` adds archived ones. */
    async list(
      tenant: TenantContext,
      query?: Partial<PageQuery>,
      filter: { includeArchived?: boolean | undefined } = {},
    ): Promise<Page<Brand>> {
      assertTenantContext(tenant);
      const access = tenant.accessFilter('brand:read');
      // Location-scoped roles do not grant access to the brand record itself.
      return repositories.brands.list(
        tenant.organizationId,
        access.brandIds === undefined ? {} : { brandIds: access.brandIds },
        page(query),
        { includeArchived: filter.includeArchived === true },
      );
    },

    async get(tenant: TenantContext, brandId: string): Promise<Brand> {
      assertTenantContext(tenant);
      const brand = await requireBrand(tenant, brandId);
      tenant.require('brand:read', brandScope(tenant.organizationId, brand.id));
      return brand;
    },

    /** Name, slug and description (GAS-01); needs `brand:update` at the brand. */
    async update(
      tenant: TenantContext,
      brandId: string,
      input: UpdateBrandInput,
      options: WriteOptions = {},
    ): Promise<Brand> {
      assertTenantContext(tenant);
      const previous = await requireBrand(tenant, brandId);
      tenant.require('brand:update', brandScope(tenant.organizationId, previous.id));
      const data = parseInput(updateBrandInputSchema, input, 'brand');
      checkExpectedRevision(previous, options.expectedRevision, 'brand');
      assertActive(previous, 'Brand');
      const brand = await repositories.brands.update(
        {
          ...previous,
          name: data.name ?? previous.name,
          slug: data.slug ?? previous.slug,
          description: data.description === undefined ? previous.description : data.description,
          revision: previous.revision + 1,
          updatedAt: clock.now(),
        },
        previous.revision,
      );
      await events?.emit('brand.updated', { brand, previous, actorUserId: tenant.userId });
      return brand;
    },

    /**
     * Archives a brand instead of deleting it (GAS-01, ADR 0017): nothing is
     * removed, the brand becomes read-only and takes no new locations, dishes,
     * content or media. Refused while it has active locations (archive those
     * first). Needs `brand:create`, the right to manage the set of brands.
     */
    async archive(tenant: TenantContext, brandId: string, options: WriteOptions = {}) {
      assertTenantContext(tenant);
      const previous = await requireBrand(tenant, brandId);
      tenant.require('brand:create', organizationScope(tenant.organizationId));
      checkExpectedRevision(previous, options.expectedRevision, 'brand');
      assertActive(previous, 'Brand');
      const now = clock.now();
      const brand = await repositories.brands.archive(
        { ...previous, archivedAt: now, revision: previous.revision + 1, updatedAt: now },
        previous.revision,
      );
      await events?.emit('brand.archived', { brand, actorUserId: tenant.userId });
      return brand;
    },

    /** Makes an archived brand active again; needs `brand:create`. */
    async restore(tenant: TenantContext, brandId: string, options: WriteOptions = {}) {
      assertTenantContext(tenant);
      const previous = await requireBrand(tenant, brandId);
      tenant.require('brand:create', organizationScope(tenant.organizationId));
      checkExpectedRevision(previous, options.expectedRevision, 'brand');
      if (previous.archivedAt === null) throw new InvalidStateError('Brand is not archived');
      const brand = await repositories.brands.update(
        { ...previous, archivedAt: null, revision: previous.revision + 1, updatedAt: clock.now() },
        previous.revision,
      );
      await events?.emit('brand.restored', { brand, actorUserId: tenant.userId });
      return brand;
    },
  };

  const locationScopeOf = (location: Location): ResourceScope =>
    locationScope(location.organizationId, location.brandId, location.id);

  const locations = {
    async create(
      tenant: TenantContext,
      brandId: string,
      input: CreateLocationInput,
    ): Promise<Location> {
      assertTenantContext(tenant);
      const brand = await requireBrand(tenant, brandId);
      tenant.require('location:create', brandScope(tenant.organizationId, brand.id));
      const data = parseInput(createLocationInputSchema, input, 'location');
      assertActive(brand, 'Brand');
      const now = clock.now();
      // The repository re-checks the brand atomically (it may be archived meanwhile).
      const location = await repositories.locations.create({
        id: newId(),
        organizationId: tenant.organizationId,
        brandId: brand.id,
        name: data.name,
        slug: data.slug ?? slugify(data.name),
        timeZone: data.timeZone,
        address: data.address,
        openingHours: data.openingHours,
        revision: 1,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      await events?.emit('location.created', { location, actorUserId: tenant.userId });
      return location;
    },

    /** Active locations; `includeArchived` adds archived ones. */
    async list(
      tenant: TenantContext,
      filter: { brandId?: string | undefined; includeArchived?: boolean | undefined } = {},
      query?: Partial<PageQuery>,
    ): Promise<Page<Location>> {
      assertTenantContext(tenant);
      const access = tenant.accessFilter('location:read');
      return repositories.locations.list(
        tenant.organizationId,
        { brandId: filter.brandId, includeArchived: filter.includeArchived === true },
        access,
        page(query),
      );
    },

    async get(tenant: TenantContext, locationId: string): Promise<Location> {
      assertTenantContext(tenant);
      const location = await requireLocation(tenant, locationId);
      tenant.require('location:read', locationScopeOf(location));
      return location;
    },

    /**
     * Name, slug, time zone, address and opening hours (GAS-01); needs
     * `location:update` at the location. The brand is fixed. Location data is
     * not versioned: delivery shows the change immediately.
     */
    async update(
      tenant: TenantContext,
      locationId: string,
      input: UpdateLocationInput,
      options: WriteOptions = {},
    ): Promise<Location> {
      assertTenantContext(tenant);
      const previous = await requireLocation(tenant, locationId);
      tenant.require('location:update', locationScopeOf(previous));
      const data = parseInput(updateLocationInputSchema, input, 'location');
      checkExpectedRevision(previous, options.expectedRevision, 'location');
      assertActive(previous, 'Location');
      const location = await repositories.locations.update(
        {
          ...previous,
          name: data.name ?? previous.name,
          slug: data.slug ?? previous.slug,
          timeZone: data.timeZone ?? previous.timeZone,
          address: data.address ?? previous.address,
          openingHours: data.openingHours ?? previous.openingHours,
          revision: previous.revision + 1,
          updatedAt: clock.now(),
        },
        previous.revision,
      );
      await events?.emit('location.updated', { location, previous, actorUserId: tenant.userId });
      return location;
    },

    /**
     * Archives a location instead of deleting it (ADR 0017): read-only, no new
     * content or media. Needs `location:create` at the brand, the right to
     * manage the brand's set of locations.
     */
    async archive(tenant: TenantContext, locationId: string, options: WriteOptions = {}) {
      assertTenantContext(tenant);
      const previous = await requireLocation(tenant, locationId);
      tenant.require('location:read', locationScopeOf(previous));
      tenant.require('location:create', brandScope(tenant.organizationId, previous.brandId));
      checkExpectedRevision(previous, options.expectedRevision, 'location');
      assertActive(previous, 'Location');
      const now = clock.now();
      const location = await repositories.locations.update(
        { ...previous, archivedAt: now, revision: previous.revision + 1, updatedAt: now },
        previous.revision,
      );
      await events?.emit('location.archived', { location, actorUserId: tenant.userId });
      return location;
    },

    /** Makes an archived location active again; its brand must be active. */
    async restore(tenant: TenantContext, locationId: string, options: WriteOptions = {}) {
      assertTenantContext(tenant);
      const previous = await requireLocation(tenant, locationId);
      tenant.require('location:read', locationScopeOf(previous));
      tenant.require('location:create', brandScope(tenant.organizationId, previous.brandId));
      checkExpectedRevision(previous, options.expectedRevision, 'location');
      if (previous.archivedAt === null) throw new InvalidStateError('Location is not archived');
      const brand = await requireBrand(tenant, previous.brandId);
      assertActive(brand, 'Brand');
      const location = await repositories.locations.update(
        { ...previous, archivedAt: null, revision: previous.revision + 1, updatedAt: clock.now() },
        previous.revision,
      );
      await events?.emit('location.restored', { location, actorUserId: tenant.userId });
      return location;
    },
  };

  /** {@link publicationScopesFor} with the snapshot brand loaded from the repository. */
  const publicationScopes = async (dish: Dish): Promise<ResourceScope[]> => {
    const version =
      dish.publishedVersion === null
        ? null
        : await repositories.dishes.findVersion(
            dish.organizationId,
            dish.id,
            dish.publishedVersion,
          );
    return publicationScopesFor(dish, version?.snapshot.brandId);
  };

  const requirePublish = async (tenant: TenantContext, dish: Dish): Promise<void> => {
    for (const scope of await publicationScopes(dish)) tenant.require('dish:publish', scope);
  };

  /** Keeps "no unpublished changes" when a write does not change the delivered fields. */
  const nextPublishedRevision = (previous: Dish, next: Dish): number | null =>
    previous.publishedRevision !== null &&
    previous.publishedRevision === previous.revision &&
    sameSnapshot(snapshotOf(previous), snapshotOf(next))
      ? next.revision
      : previous.publishedRevision;

  /** Writes `working` as a new published snapshot (one transaction, compare-and-set). */
  const publishWorkingCopy = async (
    tenant: TenantContext,
    working: Dish,
    previous: Dish,
  ): Promise<Dish> => {
    const now = working.updatedAt;
    const versionNumber = (previous.publishedVersion ?? 0) + 1;
    const next: Dish = {
      ...working,
      status: 'published',
      publishedAt: now,
      publishedVersion: versionNumber,
      publishedRevision: working.revision,
    };
    const version: DishVersion = {
      organizationId: next.organizationId,
      dishId: next.id,
      version: versionNumber,
      snapshot: snapshotOf(next),
      publishedBy: tenant.userId,
      publishedAt: now,
    };
    const dish = await repositories.dishes.publish(next, version, previous.revision);
    await events?.emit('dish.published', { dish, version, actorUserId: tenant.userId });
    return dish;
  };

  /**
   * Dishes follow ADR 0015: the record is a working copy, publishing creates an
   * immutable snapshot, and delivery reads only the latest snapshot.
   *
   * - `dish:update` edits the working copy and never changes what is delivered;
   * - `dish:publish` publishes, unpublishes, restores, and is also required to
   *   delete a dish that has been published;
   * - every write is compare-and-set on `revision` (409 on a stale revision).
   */
  const dishes = {
    async create(tenant: TenantContext, input: CreateDishInput): Promise<Dish> {
      assertTenantContext(tenant);
      const data = parseInput(createDishInputSchema, input, 'dish');
      const brand = data.brandId === null ? null : await requireBrand(tenant, data.brandId);
      const scope = dishScope({ organizationId: tenant.organizationId, brandId: data.brandId });
      tenant.require('dish:create', scope);
      if (brand) assertActive(brand, 'Brand');
      if (data.status === 'unpublished') {
        throw new InvalidStateError('A new dish cannot be unpublished');
      }
      const publishNow = data.status === 'published';
      if (publishNow) tenant.require('dish:publish', scope);
      const now = clock.now();
      const draft: Dish = {
        id: newId(),
        organizationId: tenant.organizationId,
        brandId: data.brandId,
        name: data.name,
        slug: data.slug ?? slugify(data.name),
        description: data.description,
        allergens: normalizeTags(data.allergens),
        dietaryTags: normalizeTags(data.dietaryTags),
        basePrice: data.basePrice,
        status: 'draft',
        publishedAt: null,
        revision: 1,
        publishedVersion: null,
        publishedRevision: null,
        createdAt: now,
        updatedAt: now,
      };
      if (!publishNow) {
        const dish = await repositories.dishes.create(draft);
        await events?.emit('dish.created', { dish, actorUserId: tenant.userId });
        return dish;
      }
      const published: Dish = {
        ...draft,
        status: 'published',
        publishedAt: now,
        publishedVersion: 1,
        publishedRevision: 1,
      };
      const version: DishVersion = {
        organizationId: published.organizationId,
        dishId: published.id,
        version: 1,
        snapshot: snapshotOf(published),
        publishedBy: tenant.userId,
        publishedAt: now,
      };
      const dish = await repositories.dishes.create(published, version);
      await events?.emit('dish.created', { dish, actorUserId: tenant.userId });
      await events?.emit('dish.published', { dish, version, actorUserId: tenant.userId });
      return dish;
    },

    async list(
      tenant: TenantContext,
      filter: Partial<DishListFilter> = {},
      query?: Partial<PageQuery>,
    ): Promise<Page<Dish>> {
      assertTenantContext(tenant);
      const parsedFilter = parseInput(dishListFilterSchema, filter, 'dish filter');
      const access = tenant.accessFilter('dish:read');
      // Dishes live at organization or brand level; location roles do not widen access.
      return repositories.dishes.list(
        tenant.organizationId,
        parsedFilter,
        access.brandIds === undefined ? {} : { brandIds: access.brandIds },
        page(query),
      );
    },

    async get(tenant: TenantContext, dishId: string): Promise<Dish> {
      assertTenantContext(tenant);
      const dish = await requireDish(tenant, dishId);
      tenant.require('dish:read', dishScope(dish));
      return dish;
    },

    /**
     * Edits the working copy. What guests see changes only when someone with
     * `dish:publish` publishes. The deprecated `status` field maps to publish
     * or unpublish and requires `dish:publish`.
     */
    async update(
      tenant: TenantContext,
      dishId: string,
      input: UpdateDishInput,
      options: DishWriteOptions = {},
    ): Promise<Dish> {
      assertTenantContext(tenant);
      const patch = parseInput(updateDishInputSchema, input, 'dish update');
      const previous = await requireDish(tenant, dishId);
      tenant.require('dish:update', dishScope(previous));
      checkRevision(previous, options.expectedRevision);

      const brandId = patch.brandId === undefined ? previous.brandId : patch.brandId;
      if (brandId !== previous.brandId) {
        const target = brandId === null ? null : await requireBrand(tenant, brandId);
        tenant.require(
          'dish:update',
          dishScope({ organizationId: tenant.organizationId, brandId }),
        );
        if (target) assertActive(target, 'Brand');
      }

      const transition = requestedTransition(previous.status, patch.status);
      if (transition !== undefined) {
        await requirePublish(tenant, previous);
        // Publishing the moved working copy also affects its new scope.
        tenant.require(
          'dish:publish',
          dishScope({ organizationId: tenant.organizationId, brandId }),
        );
      }

      const now = clock.now();
      const working: Dish = {
        ...previous,
        brandId,
        name: patch.name ?? previous.name,
        slug: patch.slug ?? previous.slug,
        description: patch.description === undefined ? previous.description : patch.description,
        allergens: patch.allergens ? normalizeTags(patch.allergens) : previous.allergens,
        dietaryTags: patch.dietaryTags ? normalizeTags(patch.dietaryTags) : previous.dietaryTags,
        basePrice: patch.basePrice === undefined ? previous.basePrice : patch.basePrice,
        revision: previous.revision + 1,
        updatedAt: now,
      };

      if (transition === 'publish') {
        const dish = await publishWorkingCopy(tenant, working, previous);
        await events?.emit('dish.updated', { dish, previous, actorUserId: tenant.userId });
        return dish;
      }
      const next: Dish = {
        ...working,
        status: transition === 'unpublish' ? 'unpublished' : previous.status,
        publishedRevision: nextPublishedRevision(previous, working),
      };
      const dish = await repositories.dishes.update(next, previous.revision);
      await events?.emit('dish.updated', { dish, previous, actorUserId: tenant.userId });
      if (transition === 'unpublish') {
        await events?.emit('dish.unpublished', { dish, previous, actorUserId: tenant.userId });
      }
      return dish;
    },

    /**
     * Publishes the working copy as a new immutable snapshot. Publishing an
     * already published dish without changes is a no-op.
     */
    async publish(
      tenant: TenantContext,
      dishId: string,
      options: DishWriteOptions = {},
    ): Promise<Dish> {
      assertTenantContext(tenant);
      const previous = await requireDish(tenant, dishId);
      await requirePublish(tenant, previous);
      checkRevision(previous, options.expectedRevision);
      if (previous.status === 'published' && !hasUnpublishedChanges(previous)) return previous;
      return publishWorkingCopy(
        tenant,
        { ...previous, revision: previous.revision + 1, updatedAt: clock.now() },
        previous,
      );
    },

    /** Stops delivery. The working copy and all snapshots are kept. */
    async unpublish(
      tenant: TenantContext,
      dishId: string,
      options: DishWriteOptions = {},
    ): Promise<Dish> {
      assertTenantContext(tenant);
      const previous = await requireDish(tenant, dishId);
      await requirePublish(tenant, previous);
      checkRevision(previous, options.expectedRevision);
      if (previous.status !== 'published') {
        throw new InvalidStateError('The dish is not published', {
          details: { status: previous.status },
        });
      }
      const working: Dish = {
        ...previous,
        status: 'unpublished',
        revision: previous.revision + 1,
        updatedAt: clock.now(),
      };
      const dish = await repositories.dishes.update(
        { ...working, publishedRevision: nextPublishedRevision(previous, working) },
        previous.revision,
      );
      await events?.emit('dish.unpublished', { dish, previous, actorUserId: tenant.userId });
      return dish;
    },

    /**
     * What `tenant` may do with each dish (P3-07), in input order. Uses the
     * same scope rules as the write operations above; the snapshot brands of
     * all dishes are loaded in one query.
     */
    async capabilities(tenant: TenantContext, list: readonly Dish[]): Promise<DishCapabilities[]> {
      assertTenantContext(tenant);
      const withSnapshot = list
        .filter((dish) => dish.publishedVersion !== null)
        .map((dish) => dish.id);
      const snapshotBrands =
        withSnapshot.length === 0
          ? new Map<string, string | null>()
          : await repositories.dishes.findPublishedBrands(tenant.organizationId, withSnapshot);
      return list.map((dish) => {
        const scope = dishScope(dish);
        const snapshotBrandId = snapshotBrands.has(dish.id)
          ? (snapshotBrands.get(dish.id) ?? null)
          : undefined;
        const publish = publicationScopesFor(dish, snapshotBrandId).every((target) =>
          tenant.can('dish:publish', target),
        );
        const update = tenant.can('dish:update', scope);
        return {
          update,
          publish,
          unpublish: publish && dish.status === 'published',
          delete: tenant.can('dish:delete', scope) && (dish.publishedVersion === null || publish),
          // A snapshot exists once the dish has been published (kept after unpublish).
          restoreVersion: update && publish && dish.publishedVersion !== null,
        };
      });
    },

    /** Published snapshots, newest first. */
    async versions(tenant: TenantContext, dishId: string): Promise<DishVersion[]> {
      assertTenantContext(tenant);
      const dish = await requireDish(tenant, dishId);
      tenant.require('dish:read', dishScope(dish));
      return repositories.dishes.listVersions(tenant.organizationId, dish.id);
    },

    /**
     * Copies a published snapshot into the working copy (publish it to make it
     * live again). Requires `dish:update` and, per ADR 0015, `dish:publish`.
     */
    async restoreVersion(
      tenant: TenantContext,
      dishId: string,
      versionNumber: number,
      options: DishWriteOptions = {},
    ): Promise<Dish> {
      assertTenantContext(tenant);
      const previous = await requireDish(tenant, dishId);
      tenant.require('dish:update', dishScope(previous));
      await requirePublish(tenant, previous);
      checkRevision(previous, options.expectedRevision);
      const version = Number.isInteger(versionNumber)
        ? await repositories.dishes.findVersion(tenant.organizationId, previous.id, versionNumber)
        : null;
      if (!version) throw new NotFoundError('Dish version', String(versionNumber));
      const { snapshot } = version;
      if (snapshot.brandId !== previous.brandId) {
        const brand =
          snapshot.brandId === null ? null : await requireBrand(tenant, snapshot.brandId);
        const target = dishScope({
          organizationId: tenant.organizationId,
          brandId: snapshot.brandId,
        });
        tenant.require('dish:update', target);
        tenant.require('dish:publish', target);
        if (brand) assertActive(brand, 'Brand');
      }
      const working: Dish = {
        ...previous,
        ...snapshot,
        allergens: [...snapshot.allergens],
        dietaryTags: [...snapshot.dietaryTags],
        revision: previous.revision + 1,
        updatedAt: clock.now(),
      };
      const dish = await repositories.dishes.update(
        { ...working, publishedRevision: nextPublishedRevision(previous, working) },
        previous.revision,
      );
      await events?.emit('dish.updated', { dish, previous, actorUserId: tenant.userId });
      return dish;
    },

    /**
     * Deletes a dish with its snapshots. A dish that has been published can only
     * be deleted with `dish:publish` as well: it takes public content offline
     * and removes its publication history.
     */
    async delete(
      tenant: TenantContext,
      dishId: string,
      options: DishWriteOptions = {},
    ): Promise<void> {
      assertTenantContext(tenant);
      const dish = await requireDish(tenant, dishId);
      tenant.require('dish:delete', dishScope(dish));
      if (dish.publishedVersion !== null) await requirePublish(tenant, dish);
      checkRevision(dish, options.expectedRevision);
      // Compare-and-set: a dish published after the checks above is not deleted.
      await repositories.dishes.delete(tenant.organizationId, dish.id, dish.revision);
      if (dish.status === 'published') {
        await events?.emit('dish.unpublished', {
          dish: { ...dish, status: 'unpublished' },
          previous: dish,
          actorUserId: tenant.userId,
        });
      }
      await events?.emit('dish.deleted', { dish, actorUserId: tenant.userId });
    },
  };

  return { tenancy, organizations, brands, locations, dishes };
}
