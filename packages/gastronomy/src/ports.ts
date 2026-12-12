import type { AccessFilter } from '@orven/permissions';
import type { Page } from './common.js';
import type { Brand } from './brand.js';
import type { Dish, DishStatus, DishVersion, PublishedDish } from './dish.js';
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

export type { AccessFilter };

export interface OrganizationRepository {
  /** Persists the organization and grants `ownerUserId` the owner role atomically. */
  create(organization: Organization, owner: { userId: string }): Promise<Organization>;
  findById(id: string): Promise<Organization | null>;
  listByIds(ids: readonly string[]): Promise<Organization[]>;
  /**
   * Compare-and-set write: stores `organization` only if the stored revision
   * is still `expectedRevision`, otherwise throws `ConflictError`.
   */
  update(organization: Organization, expectedRevision: number): Promise<Organization>;
}

/** List filter shared by brands and locations (GAS-01). */
export interface ArchiveFilter {
  /** Include archived records (default: active only). */
  includeArchived?: boolean | undefined;
}

export interface BrandRepository {
  create(brand: Brand): Promise<Brand>;
  findById(organizationId: string, brandId: string): Promise<Brand | null>;
  list(
    organizationId: string,
    access: AccessFilter,
    page: PageRequest,
    filter?: ArchiveFilter,
  ): Promise<Page<Brand>>;
  /** Compare-and-set write (`ConflictError` on a revision mismatch). */
  update(brand: Brand, expectedRevision: number): Promise<Brand>;
  /**
   * Compare-and-set write of an archived brand (`archivedAt` set). Atomically
   * refuses (`InvalidStateError`) while the brand has active locations, so a
   * location created concurrently cannot end up under an archived brand.
   */
  archive(brand: Brand, expectedRevision: number): Promise<Brand>;
  /** Batch lookup inside one organization (unknown ids are simply absent). */
  findByIds(organizationId: string, ids: readonly string[]): Promise<Brand[]>;
}

export interface LocationRepository {
  /**
   * Inserts a location. Atomically refuses (`InvalidStateError`) when its
   * brand is archived (`NotFoundError` when the brand is gone).
   */
  create(location: Location): Promise<Location>;
  findById(organizationId: string, locationId: string): Promise<Location | null>;
  /** Compare-and-set write (`ConflictError` on a revision mismatch). */
  update(location: Location, expectedRevision: number): Promise<Location>;
  list(
    organizationId: string,
    filter: { brandId?: string | undefined } & ArchiveFilter,
    access: AccessFilter,
    page: PageRequest,
  ): Promise<Page<Location>>;
  findByIds(organizationId: string, ids: readonly string[]): Promise<Location[]>;
}

/**
 * Dish working copies and their published snapshots (ADR 0015). Writes are
 * compare-and-set on `revision`: `update`, `publish` and `delete` throw a
 * `ConflictError` when the stored revision is not `expectedRevision` (or the
 * row is gone).
 */
export interface DishRepository {
  /** Inserts a dish; with `version`, its first snapshot in the same transaction. */
  create(dish: Dish, version?: DishVersion): Promise<Dish>;
  findById(organizationId: string, dishId: string): Promise<Dish | null>;
  list(
    organizationId: string,
    filter: { brandId?: string | undefined; status?: DishStatus | undefined },
    access: AccessFilter,
    page: PageRequest,
  ): Promise<Page<Dish>>;
  findByIds(organizationId: string, ids: readonly string[]): Promise<Dish[]>;
  update(dish: Dish, expectedRevision: number): Promise<Dish>;
  /** Saves the working copy and inserts its snapshot atomically. */
  publish(dish: Dish, version: DishVersion, expectedRevision: number): Promise<Dish>;
  /**
   * Deletes the dish with its snapshots when the stored revision equals
   * `expectedRevision` (else `ConflictError`). Throws `ConflictError` while
   * the draft or published data of any content entry references the dish (D7:
   * no cascade); the check and the delete must be atomic against a concurrent
   * content write that adds a reference.
   */
  delete(organizationId: string, dishId: string, expectedRevision: number): Promise<void>;
  /** Snapshots of a dish, newest first. */
  listVersions(organizationId: string, dishId: string): Promise<DishVersion[]>;
  findVersion(organizationId: string, dishId: string, version: number): Promise<DishVersion | null>;
  /**
   * For each given dish that has a published snapshot (`publishedVersion`, any
   * status), the brand of that snapshot. Dishes without one are absent.
   */
  findPublishedBrands(
    organizationId: string,
    ids: readonly string[],
  ): Promise<Map<string, string | null>>;
  /** The delivered snapshots of the given dishes: only dishes with status `published`. */
  findPublishedByIds(organizationId: string, ids: readonly string[]): Promise<PublishedDish[]>;
}

export interface GastronomyRepositories {
  organizations: OrganizationRepository;
  brands: BrandRepository;
  locations: LocationRepository;
  dishes: DishRepository;
}
