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

export interface DishActions {
  publish: boolean;
  unpublish: boolean;
  delete: boolean;
}

/**
 * Dish actions come from the capabilities the server computes for the caller
 * (P3-07): they include rules the admin cannot see, such as a published
 * snapshot that still belongs to the dish's previous brand. The admin only
 * hides "Publish" when there is nothing new to publish.
 */
export function dishActions(
  dish: Pick<DishDto, 'capabilities' | 'status' | 'hasUnpublishedChanges'>,
): DishActions {
  return {
    publish:
      dish.capabilities.publish && (dish.status !== 'published' || dish.hasUnpublishedChanges),
    unpublish: dish.capabilities.unpublish,
    delete: dish.capabilities.delete,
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
