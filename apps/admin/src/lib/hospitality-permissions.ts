import type { BrandDto, DishDto, LocationDto } from '@orven/sdk';
import type { ResourceLocation } from './access';

/** `canAt` from `useOrganizations`: the server-reported permissions at a resource's scope. */
export type CanAt = (permission: string, resource?: ResourceLocation) => boolean;

/**
 * Which hospitality actions to offer (ADM-04). Each rule mirrors the check the
 * server makes for that action (packages/gastronomy/src/service.ts), at the
 * same scope. The server still authorizes every request: these only keep the
 * admin from offering actions it would reject.
 */

/** Dishes live at a brand, or organization-wide when `brandId` is null. */
const dishScope = (dish: Pick<DishDto, 'brandId'>): ResourceLocation => ({
  brandId: dish.brandId,
});

export interface DishActions {
  publish: boolean;
  unpublish: boolean;
  delete: boolean;
}

export function dishActions(canAt: CanAt, dish: DishDto): DishActions {
  const scope = dishScope(dish);
  const publish = canAt('dish:publish', scope);
  return {
    publish: publish && (dish.status !== 'published' || dish.hasUnpublishedChanges),
    unpublish: publish && dish.status === 'published',
    // Deleting a dish that has been published takes it offline: also `dish:publish` (GAS-02).
    delete: canAt('dish:delete', scope) && (dish.publishedVersion === null || publish),
  };
}

/** Where the caller may create a dish: organization-wide and/or these brands. */
export function dishCreateTargets(
  canAt: CanAt,
  brands: readonly BrandDto[],
): { organization: boolean; brands: BrandDto[] } {
  return {
    organization: canAt('dish:create'),
    brands: brands.filter((brand) => canAt('dish:create', { brandId: brand.id })),
  };
}

export interface RecordActions {
  /** Edit the record's fields. */
  update: boolean;
  /** Archive or restore (ADR 0017). */
  archive: boolean;
}

/** Brands: edit with `brand:update` at the brand; archive/restore with `brand:create` organization-wide. */
export function brandActions(canAt: CanAt, brand: Pick<BrandDto, 'id'>): RecordActions {
  return {
    update: canAt('brand:update', { brandId: brand.id }),
    archive: canAt('brand:create'),
  };
}

/** Locations: edit with `location:update` at the location; archive/restore with `location:create` at its brand. */
export function locationActions(
  canAt: CanAt,
  location: Pick<LocationDto, 'id' | 'brandId'>,
): RecordActions {
  return {
    update: canAt('location:update', { brandId: location.brandId, locationId: location.id }),
    archive: canAt('location:create', { brandId: location.brandId }),
  };
}

/** Brands under which the caller may create a location (`location:create` at the brand). */
export function locationCreateBrands(canAt: CanAt, brands: readonly BrandDto[]): BrandDto[] {
  return brands.filter((brand) => canAt('location:create', { brandId: brand.id }));
}

/** New brands need `brand:create` organization-wide. */
export function canCreateBrand(canAt: CanAt): boolean {
  return canAt('brand:create');
}

/** The current organization's settings need `organization:update` organization-wide. */
export function canUpdateOrganization(canAt: CanAt): boolean {
  return canAt('organization:update');
}
