import { transitionPublication } from '@orven/content';
import {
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
import { createBrandInputSchema, type Brand, type CreateBrandInput } from './brand.js';
import { idSchema, pageQuerySchema, slugify, type Page, type PageQuery } from './common.js';
import {
  createDishInputSchema,
  dishListFilterSchema,
  updateDishInputSchema,
  type CreateDishInput,
  type Dish,
  type DishListFilter,
  type UpdateDishInput,
} from './dish.js';
import type { GastronomyEvents } from './events.js';
import { createLocationInputSchema, type CreateLocationInput, type Location } from './location.js';
import {
  createOrganizationInputSchema,
  type CreateOrganizationInput,
  type Organization,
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
        createdAt: now,
        updatedAt: now,
      });
      await events?.emit('brand.created', { brand, actorUserId: tenant.userId });
      return brand;
    },

    async list(tenant: TenantContext, query?: Partial<PageQuery>): Promise<Page<Brand>> {
      assertTenantContext(tenant);
      const access = tenant.accessFilter('brand:read');
      // Location-scoped roles do not grant access to the brand record itself.
      return repositories.brands.list(
        tenant.organizationId,
        access.brandIds === undefined ? {} : { brandIds: access.brandIds },
        page(query),
      );
    },

    async get(tenant: TenantContext, brandId: string): Promise<Brand> {
      assertTenantContext(tenant);
      const brand = await requireBrand(tenant, brandId);
      tenant.require('brand:read', brandScope(tenant.organizationId, brand.id));
      return brand;
    },
  };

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
      const now = clock.now();
      const location = await repositories.locations.create({
        id: newId(),
        organizationId: tenant.organizationId,
        brandId: brand.id,
        name: data.name,
        slug: data.slug ?? slugify(data.name),
        timeZone: data.timeZone,
        address: data.address,
        openingHours: data.openingHours,
        createdAt: now,
        updatedAt: now,
      });
      await events?.emit('location.created', { location, actorUserId: tenant.userId });
      return location;
    },

    async list(
      tenant: TenantContext,
      filter: { brandId?: string | undefined } = {},
      query?: Partial<PageQuery>,
    ): Promise<Page<Location>> {
      assertTenantContext(tenant);
      const access = tenant.accessFilter('location:read');
      return repositories.locations.list(tenant.organizationId, filter, access, page(query));
    },

    async get(tenant: TenantContext, locationId: string): Promise<Location> {
      assertTenantContext(tenant);
      const location = await requireLocation(tenant, locationId);
      tenant.require(
        'location:read',
        locationScope(tenant.organizationId, location.brandId, location.id),
      );
      return location;
    },
  };

  const dishes = {
    async create(tenant: TenantContext, input: CreateDishInput): Promise<Dish> {
      assertTenantContext(tenant);
      const data = parseInput(createDishInputSchema, input, 'dish');
      if (data.brandId !== null) await requireBrand(tenant, data.brandId);
      tenant.require(
        'dish:create',
        dishScope({ organizationId: tenant.organizationId, brandId: data.brandId }),
      );
      const now = clock.now();
      const dish = await repositories.dishes.create({
        id: newId(),
        organizationId: tenant.organizationId,
        brandId: data.brandId,
        name: data.name,
        slug: data.slug ?? slugify(data.name),
        description: data.description,
        allergens: normalizeTags(data.allergens),
        dietaryTags: normalizeTags(data.dietaryTags),
        basePrice: data.basePrice,
        status: data.status,
        publishedAt: data.status === 'published' ? now : null,
        createdAt: now,
        updatedAt: now,
      });
      await events?.emit('dish.created', { dish, actorUserId: tenant.userId });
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

    async update(tenant: TenantContext, dishId: string, input: UpdateDishInput): Promise<Dish> {
      assertTenantContext(tenant);
      const patch = parseInput(updateDishInputSchema, input, 'dish update');
      const previous = await requireDish(tenant, dishId);
      tenant.require('dish:update', dishScope(previous));

      const brandId = patch.brandId === undefined ? previous.brandId : patch.brandId;
      if (brandId !== previous.brandId) {
        if (brandId !== null) await requireBrand(tenant, brandId);
        tenant.require(
          'dish:update',
          dishScope({ organizationId: tenant.organizationId, brandId }),
        );
      }

      const now = clock.now();
      const publication =
        patch.status === undefined
          ? { status: previous.status, publishedAt: previous.publishedAt }
          : transitionPublication(previous, patch.status, now);

      const dish = await repositories.dishes.update({
        ...previous,
        brandId,
        name: patch.name ?? previous.name,
        slug: patch.slug ?? previous.slug,
        description: patch.description === undefined ? previous.description : patch.description,
        allergens: patch.allergens ? normalizeTags(patch.allergens) : previous.allergens,
        dietaryTags: patch.dietaryTags ? normalizeTags(patch.dietaryTags) : previous.dietaryTags,
        basePrice: patch.basePrice === undefined ? previous.basePrice : patch.basePrice,
        ...publication,
        updatedAt: now,
      });
      await events?.emit('dish.updated', { dish, previous, actorUserId: tenant.userId });
      return dish;
    },

    async delete(tenant: TenantContext, dishId: string): Promise<void> {
      assertTenantContext(tenant);
      const dish = await requireDish(tenant, dishId);
      tenant.require('dish:delete', dishScope(dish));
      await repositories.dishes.delete(tenant.organizationId, dishId);
      await events?.emit('dish.deleted', { dish, actorUserId: tenant.userId });
    },
  };

  return { tenancy, organizations, brands, locations, dishes };
}
