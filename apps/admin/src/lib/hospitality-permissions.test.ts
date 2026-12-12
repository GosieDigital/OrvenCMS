import type { AccessDto, BrandDto, DishDto } from '@orven/sdk';
import { describe, expect, it } from 'vitest';
import { permissionsFor, type ResourceLocation } from './access';
import {
  brandActions,
  canCreateBrand,
  canUpdateOrganization,
  dishActions,
  dishCreateTargets,
  locationActions,
  locationCreateBrands,
  type CanAt,
} from './hospitality-permissions';

const ORG = 'org';

/**
 * The hospitality-relevant part of the built-in roles' permissions
 * (packages/permissions/src/rbac.ts), as the server reports them per scope.
 */
const READ = [
  'organization:read',
  'brand:read',
  'location:read',
  'dish:read',
  'menu:read',
  'media:read',
  'content:read',
];
const MANAGER = [
  ...READ,
  'member:manage',
  'brand:update',
  'location:create',
  'location:update',
  'dish:create',
  'dish:update',
  'dish:delete',
  'dish:publish',
];
const EDITOR = [...READ, 'location:update', 'dish:create', 'dish:update', 'dish:delete'];
/** Admin: every permission except organization:delete (hospitality-relevant ones listed). */
const ADMIN = [...MANAGER, 'organization:update', 'brand:create'];

const canAtFor = (scopes: AccessDto['scopes']): CanAt => {
  const access: AccessDto = {
    organizationId: ORG,
    brandId: null,
    locationId: null,
    roles: [],
    grants: [],
    permissions: [],
    scopes,
    permissionsAnywhere: [...new Set(scopes.flatMap((entry) => entry.permissions))],
  };
  return (permission: string, resource?: ResourceLocation) =>
    permissionsFor(access, resource).has(permission);
};
const organization = (permissions: string[]): AccessDto['scopes'][number] => ({
  scope: { level: 'organization', organizationId: ORG },
  permissions,
});
const brand = (brandId: string, permissions: string[]): AccessDto['scopes'][number] => ({
  scope: { level: 'brand', organizationId: ORG, brandId },
  permissions,
});

const orgAdmin = canAtFor([organization(ADMIN)]);
const orgEditor = canAtFor([organization(EDITOR)]);
const orgViewer = canAtFor([organization(READ)]);
/** Manager of brand b1 only (organization entry: nothing). */
const brandManager = canAtFor([organization([]), brand('b1', MANAGER)]);

const dish = (overrides: Partial<DishDto> = {}): DishDto =>
  ({
    id: 'd1',
    organizationId: ORG,
    brandId: 'b1',
    status: 'draft',
    hasUnpublishedChanges: false,
    publishedVersion: null,
    revision: 1,
    ...overrides,
  }) as DishDto;
const brands = [{ id: 'b1' }, { id: 'b2' }] as BrandDto[];

const NONE = {
  update: false,
  publish: false,
  unpublish: false,
  delete: false,
  restoreVersion: false,
};
const ALL = { update: true, publish: true, unpublish: true, delete: true, restoreVersion: true };

describe('dish actions (ADM-04, P3-07: from server capabilities)', () => {
  it('offers exactly the actions the server reports', () => {
    expect(dishActions(dish({ capabilities: ALL }))).toEqual({
      publish: true,
      unpublish: true,
      delete: true,
    });
    expect(dishActions(dish({ capabilities: NONE }))).toEqual({
      publish: false,
      unpublish: false,
      delete: false,
    });
  });

  it('does not offer publishing an unchanged published dish', () => {
    const published = dish({ status: 'published', publishedVersion: 1, capabilities: ALL });
    expect(dishActions(published).publish).toBe(false);
    expect(dishActions({ ...published, hasUnpublishedChanges: true }).publish).toBe(true);
  });

  it('follows the server when local permissions would suggest otherwise (moved brand)', () => {
    // A brand-b1 manager holds dish:publish at the working brand, but the server
    // reports publish false because the delivered snapshot is still brand b2's.
    expect(brandManager('dish:publish', { brandId: 'b1' })).toBe(true);
    const moved = dish({
      brandId: 'b1',
      status: 'published',
      publishedVersion: 1,
      hasUnpublishedChanges: true,
      capabilities: { ...NONE, update: true },
    });
    expect(dishActions(moved)).toEqual({ publish: false, unpublish: false, delete: false });
  });

  it('limits dish creation targets to scopes with dish:create', () => {
    expect(dishCreateTargets(orgEditor, brands)).toEqual({ organization: true, brands });
    expect(dishCreateTargets(brandManager, brands)).toEqual({
      organization: false,
      brands: [{ id: 'b1' }],
    });
  });
});

describe('brand, location and organization actions (ADM-04)', () => {
  it('requires organization-wide grants for brands and the organization', () => {
    expect(canCreateBrand(orgAdmin)).toBe(true);
    expect(canCreateBrand(brandManager)).toBe(false);
    expect(canUpdateOrganization(orgAdmin)).toBe(true);
    expect(canUpdateOrganization(orgEditor)).toBe(false);
    expect(canUpdateOrganization(brandManager)).toBe(false);
  });

  it('lets a brand manager edit its brand but not archive it or touch others', () => {
    expect(brandActions(brandManager, { id: 'b1' })).toEqual({ update: true, archive: false });
    expect(brandActions(brandManager, { id: 'b2' })).toEqual({ update: false, archive: false });
    expect(brandActions(orgAdmin, { id: 'b2' })).toEqual({ update: true, archive: true });
    expect(brandActions(orgEditor, { id: 'b1' })).toEqual({ update: false, archive: false });
  });

  it('follows the location rules: editors edit, managers of the brand also archive', () => {
    const location = { id: 'l1', brandId: 'b1' };
    // Editors may edit locations (ADR 0017: changes are public immediately) but not archive.
    expect(locationActions(orgEditor, location)).toEqual({ update: true, archive: false });
    expect(locationActions(brandManager, location)).toEqual({ update: true, archive: true });
    expect(locationActions(brandManager, { id: 'l2', brandId: 'b2' })).toEqual({
      update: false,
      archive: false,
    });
    expect(locationActions(orgViewer, location)).toEqual({ update: false, archive: false });
  });

  it('offers only brands with location:create for new locations', () => {
    expect(locationCreateBrands(brandManager, brands)).toEqual([{ id: 'b1' }]);
    expect(locationCreateBrands(orgAdmin, brands)).toEqual(brands);
    expect(locationCreateBrands(orgEditor, brands)).toEqual([]);
  });
});
