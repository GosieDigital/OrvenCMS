import type { AccessDto } from '@orven/sdk';
import { describe, expect, it } from 'vitest';
import { levelsWith, permissionsAnywhere, permissionsFor } from './access';

const ORG = 'org';
const access = (scopes: AccessDto['scopes']): AccessDto => ({
  organizationId: ORG,
  brandId: null,
  locationId: null,
  roles: [],
  grants: [],
  permissions: scopes.find((entry) => entry.scope.level === 'organization')?.permissions ?? [],
  scopes,
  permissionsAnywhere: [...new Set(scopes.flatMap((entry) => entry.permissions))],
});

/** What the server reports for a brand manager of brand "b1" (organization entry empty). */
const brandManager = access([
  { scope: { level: 'organization', organizationId: ORG }, permissions: [] },
  {
    scope: { level: 'brand', organizationId: ORG, brandId: 'b1' },
    permissions: ['content:read', 'content:create', 'content:update', 'content:publish'],
  },
]);

/** A location editor of l1 (brand b1) who is also an organization viewer. */
const locationEditor = access([
  { scope: { level: 'organization', organizationId: ORG }, permissions: ['content:read'] },
  {
    scope: { level: 'location', organizationId: ORG, brandId: 'b1', locationId: 'l1' },
    permissions: ['content:read', 'content:create', 'content:update'],
  },
]);

describe('scoped admin permissions (ADM-01)', () => {
  it('grants a brand manager its brand and the brand’s locations', () => {
    expect(permissionsFor(brandManager, { brandId: 'b1' }).has('content:update')).toBe(true);
    expect(
      permissionsFor(brandManager, { brandId: 'b1', locationId: 'l1' }).has('content:publish'),
    ).toBe(true);
    expect(permissionsAnywhere(brandManager).has('content:read')).toBe(true);
  });

  it('never widens a brand grant to another brand or to the organization', () => {
    expect(permissionsFor(brandManager, { brandId: 'b2' }).size).toBe(0);
    expect(permissionsFor(brandManager, { brandId: 'b2', locationId: 'l9' }).size).toBe(0);
    expect(permissionsFor(brandManager, {}).size).toBe(0);
    expect(permissionsFor(brandManager).has('content:update')).toBe(false);
  });

  it('keeps a location grant at its location', () => {
    const at = (brandId: string, locationId?: string) =>
      permissionsFor(locationEditor, { brandId, locationId });
    expect(at('b1', 'l1').has('content:update')).toBe(true);
    expect(at('b1', 'l2').has('content:update')).toBe(false);
    expect(at('b1').has('content:update')).toBe(false);
    expect(at('b1', 'l2').has('content:read')).toBe(true);
    expect(permissionsFor(locationEditor, {}).has('content:update')).toBe(false);
  });

  it('offers only the creation levels the server accepts', () => {
    const all = ['organization', 'brand', 'location'] as const;
    expect(levelsWith(brandManager, 'content:create', all)).toEqual(['brand', 'location']);
    expect(levelsWith(locationEditor, 'content:create', all)).toEqual(['location']);
    expect(levelsWith(brandManager, 'content:create', ['organization'])).toEqual([]);
  });

  it('reports nothing while access is unknown', () => {
    expect(permissionsFor(undefined, { brandId: 'b1' }).size).toBe(0);
    expect(permissionsAnywhere(undefined).size).toBe(0);
    expect(levelsWith(undefined, 'content:create', ['organization'])).toEqual([]);
  });
});
