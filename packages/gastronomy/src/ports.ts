import type { PublicationStatus } from '@orven/content';
import type { Page } from './common.js';
import type { Brand } from './brand.js';
import type { Dish } from './dish.js';
import type { Location } from './location.js';
import type { Organization } from './organization.js';

/**
 * Persistence ports of the gastronomy module. Every query is scoped by
 * `organizationId` – implementations must never return records of another
 * organization. @orven/database provides the PostgreSQL implementation.
 */

export interface PageRequest {
  limit: number;
  cursor?: string | undefined;
}

/** Restricts results to records the caller may see; `undefined` = no restriction. */
export interface AccessFilter {
  brandIds?: readonly string[] | undefined;
  locationIds?: readonly string[] | undefined;
}

export interface OrganizationRepository {
  /** Persists the organization and grants `ownerUserId` the owner role atomically. */
  create(organization: Organization, owner: { userId: string }): Promise<Organization>;
  findById(id: string): Promise<Organization | null>;
  listByIds(ids: readonly string[]): Promise<Organization[]>;
}

export interface BrandRepository {
  create(brand: Brand): Promise<Brand>;
  findById(organizationId: string, brandId: string): Promise<Brand | null>;
  list(organizationId: string, access: AccessFilter, page: PageRequest): Promise<Page<Brand>>;
}

export interface LocationRepository {
  create(location: Location): Promise<Location>;
  findById(organizationId: string, locationId: string): Promise<Location | null>;
  list(
    organizationId: string,
    filter: { brandId?: string | undefined },
    access: AccessFilter,
    page: PageRequest,
  ): Promise<Page<Location>>;
}

export interface DishRepository {
  create(dish: Dish): Promise<Dish>;
  findById(organizationId: string, dishId: string): Promise<Dish | null>;
  list(
    organizationId: string,
    filter: { brandId?: string | undefined; status?: PublicationStatus | undefined },
    access: AccessFilter,
    page: PageRequest,
  ): Promise<Page<Dish>>;
  update(dish: Dish): Promise<Dish>;
  delete(organizationId: string, dishId: string): Promise<void>;
}

export interface GastronomyRepositories {
  organizations: OrganizationRepository;
  brands: BrandRepository;
  locations: LocationRepository;
  dishes: DishRepository;
}
