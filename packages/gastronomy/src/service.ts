import { transitionPublication } from '@orven/content';
import {
  ForbiddenError,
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
  authorize,
  isMemberOf,
  organizationIdsOf,
  resolveAccess,
  type AuthorizationSubject,
  type Permission,
} from '@orven/permissions';
import type { z } from 'zod';
import { normalizeTags } from './allergens.js';
import { createBrandInputSchema, type Brand, type CreateBrandInput } from './brand.js';
import { pageQuerySchema, slugify, type Page, type PageQuery } from './common.js';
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
import type { AccessFilter, GastronomyRepositories } from './ports.js';

/** The authenticated caller of a use case. */
export type Actor = AuthorizationSubject;

export interface GastronomyServiceOptions {
  repositories: GastronomyRepositories;
  /** Receives domain events after successful changes; omit to disable events. */
  events?: EventBus<GastronomyEvents>;
  clock?: Clock;
  generateId?: () => string;
}

function parseInput<TSchema extends z.ZodType>(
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

/**
 * Callers that hold no role in an organization get "not found" rather than
 * "forbidden", so tenant existence is never disclosed across organizations.
 */
function requireMembership(actor: Actor, organizationId: string): void {
  if (!isMemberOf(actor, organizationId)) throw new NotFoundError('Organization', organizationId);
}

function accessFilter(actor: Actor, permission: Permission, organizationId: string): AccessFilter {
  const access = resolveAccess(actor, permission, organizationId);
  if (access.kind === 'none') {
    throw new ForbiddenError(`Missing permission "${permission}"`, { details: { permission } });
  }
  if (access.kind === 'organization') return {};
  return { brandIds: access.brandIds, locationIds: access.locationIds };
}

function dishScope(dish: Pick<Dish, 'organizationId' | 'brandId'>): ResourceScope {
  return dish.brandId === null
    ? organizationScope(dish.organizationId)
    : brandScope(dish.organizationId, dish.brandId);
}

export type GastronomyService = ReturnType<typeof createGastronomyService>;

/**
 * Use cases of the hospitality domain. Every operation receives the acting
 * user and enforces tenant membership and RBAC permissions server-side, so
 * any transport (REST today, others later) inherits the same guarantees.
 */
export function createGastronomyService(options: GastronomyServiceOptions) {
  const { repositories } = options;
  const events = options.events;
  const clock = options.clock ?? systemClock;
  const newId = options.generateId ?? (() => generateId());

  const requireBrand = async (organizationId: string, brandId: string): Promise<Brand> => {
    const brand = await repositories.brands.findById(organizationId, brandId);
    if (!brand) throw new NotFoundError('Brand', brandId);
    return brand;
  };

  const requireDish = async (organizationId: string, dishId: string): Promise<Dish> => {
    const dish = await repositories.dishes.findById(organizationId, dishId);
    if (!dish) throw new NotFoundError('Dish', dishId);
    return dish;
  };

  const page = (query: Partial<PageQuery> | undefined): PageQuery =>
    parseInput(pageQuerySchema, query ?? {}, 'pagination');

  const organizations = {
    async create(actor: Actor, input: CreateOrganizationInput): Promise<Organization> {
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

    async get(actor: Actor, organizationId: string): Promise<Organization> {
      requireMembership(actor, organizationId);
      const organization = await repositories.organizations.findById(organizationId);
      if (!organization) throw new NotFoundError('Organization', organizationId);
      return organization;
    },
  };

  const brands = {
    async create(actor: Actor, organizationId: string, input: CreateBrandInput): Promise<Brand> {
      requireMembership(actor, organizationId);
      authorize(actor, 'brand:create', organizationScope(organizationId));
      const data = parseInput(createBrandInputSchema, input, 'brand');
      const now = clock.now();
      const brand = await repositories.brands.create({
        id: newId(),
        organizationId,
        name: data.name,
        slug: data.slug ?? slugify(data.name),
        description: data.description ?? null,
        createdAt: now,
        updatedAt: now,
      });
      await events?.emit('brand.created', { brand, actorUserId: actor.userId });
      return brand;
    },

    async list(
      actor: Actor,
      organizationId: string,
      query?: Partial<PageQuery>,
    ): Promise<Page<Brand>> {
      requireMembership(actor, organizationId);
      const access = accessFilter(actor, 'brand:read', organizationId);
      // Location-scoped roles do not grant access to the brand record itself.
      return repositories.brands.list(
        organizationId,
        access.brandIds === undefined ? {} : { brandIds: access.brandIds },
        page(query),
      );
    },

    async get(actor: Actor, organizationId: string, brandId: string): Promise<Brand> {
      requireMembership(actor, organizationId);
      const brand = await requireBrand(organizationId, brandId);
      authorize(actor, 'brand:read', brandScope(organizationId, brand.id));
      return brand;
    },
  };

  const locations = {
    async create(
      actor: Actor,
      organizationId: string,
      brandId: string,
      input: CreateLocationInput,
    ): Promise<Location> {
      requireMembership(actor, organizationId);
      const brand = await requireBrand(organizationId, brandId);
      authorize(actor, 'location:create', brandScope(organizationId, brand.id));
      const data = parseInput(createLocationInputSchema, input, 'location');
      const now = clock.now();
      const location = await repositories.locations.create({
        id: newId(),
        organizationId,
        brandId: brand.id,
        name: data.name,
        slug: data.slug ?? slugify(data.name),
        timeZone: data.timeZone,
        address: data.address,
        openingHours: data.openingHours,
        createdAt: now,
        updatedAt: now,
      });
      await events?.emit('location.created', { location, actorUserId: actor.userId });
      return location;
    },

    async list(
      actor: Actor,
      organizationId: string,
      filter: { brandId?: string | undefined } = {},
      query?: Partial<PageQuery>,
    ): Promise<Page<Location>> {
      requireMembership(actor, organizationId);
      const access = accessFilter(actor, 'location:read', organizationId);
      return repositories.locations.list(organizationId, filter, access, page(query));
    },

    async get(actor: Actor, organizationId: string, locationId: string): Promise<Location> {
      requireMembership(actor, organizationId);
      const location = await repositories.locations.findById(organizationId, locationId);
      if (!location) throw new NotFoundError('Location', locationId);
      authorize(
        actor,
        'location:read',
        locationScope(organizationId, location.brandId, location.id),
      );
      return location;
    },
  };

  const dishes = {
    async create(actor: Actor, organizationId: string, input: CreateDishInput): Promise<Dish> {
      requireMembership(actor, organizationId);
      const data = parseInput(createDishInputSchema, input, 'dish');
      if (data.brandId !== null) await requireBrand(organizationId, data.brandId);
      authorize(actor, 'dish:create', dishScope({ organizationId, brandId: data.brandId }));
      const now = clock.now();
      const dish = await repositories.dishes.create({
        id: newId(),
        organizationId,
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
      await events?.emit('dish.created', { dish, actorUserId: actor.userId });
      return dish;
    },

    async list(
      actor: Actor,
      organizationId: string,
      filter: Partial<DishListFilter> = {},
      query?: Partial<PageQuery>,
    ): Promise<Page<Dish>> {
      requireMembership(actor, organizationId);
      const parsedFilter = parseInput(dishListFilterSchema, filter, 'dish filter');
      const access = accessFilter(actor, 'dish:read', organizationId);
      // Dishes live at organization or brand level; location roles do not widen access.
      return repositories.dishes.list(
        organizationId,
        parsedFilter,
        access.brandIds === undefined ? {} : { brandIds: access.brandIds },
        page(query),
      );
    },

    async get(actor: Actor, organizationId: string, dishId: string): Promise<Dish> {
      requireMembership(actor, organizationId);
      const dish = await requireDish(organizationId, dishId);
      authorize(actor, 'dish:read', dishScope(dish));
      return dish;
    },

    async update(
      actor: Actor,
      organizationId: string,
      dishId: string,
      input: UpdateDishInput,
    ): Promise<Dish> {
      requireMembership(actor, organizationId);
      const patch = parseInput(updateDishInputSchema, input, 'dish update');
      const previous = await requireDish(organizationId, dishId);
      authorize(actor, 'dish:update', dishScope(previous));

      const brandId = patch.brandId === undefined ? previous.brandId : patch.brandId;
      if (brandId !== previous.brandId) {
        if (brandId !== null) await requireBrand(organizationId, brandId);
        authorize(actor, 'dish:update', dishScope({ organizationId, brandId }));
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
      await events?.emit('dish.updated', { dish, previous, actorUserId: actor.userId });
      return dish;
    },

    async delete(actor: Actor, organizationId: string, dishId: string): Promise<void> {
      requireMembership(actor, organizationId);
      const dish = await requireDish(organizationId, dishId);
      authorize(actor, 'dish:delete', dishScope(dish));
      await repositories.dishes.delete(organizationId, dishId);
      await events?.emit('dish.deleted', { dish, actorUserId: actor.userId });
    },
  };

  return { organizations, brands, locations, dishes };
}
