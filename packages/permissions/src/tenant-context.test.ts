import { describe, expect, it } from 'vitest';
import {
  ForbiddenError,
  NotFoundError,
  brandScope,
  locationScope,
  organizationScope,
} from '@orven/core';
import type { RoleAssignment } from './rbac.js';
import {
  assertCanManageRole,
  assertTenantContext,
  createTenantContext,
  isTenantContext,
} from './tenant-context.js';

const ORG = '0190f1c2-7a8b-7c3d-8e9f-000000000001';
const OTHER_ORG = '0190f1c2-7a8b-7c3d-8e9f-000000000002';
const BRAND = '0190f1c2-7a8b-7c3d-8e9f-000000000011';
const OTHER_BRAND = '0190f1c2-7a8b-7c3d-8e9f-000000000012';
const LOCATION = '0190f1c2-7a8b-7c3d-8e9f-000000000021';
const auth = { method: 'session' as const };

function subject(...assignments: Omit<RoleAssignment, 'id' | 'userId'>[]) {
  return {
    userId: 'user-1',
    assignments: assignments.map((assignment, index) => ({
      ...assignment,
      id: `a${String(index)}`,
      userId: 'user-1',
    })),
  };
}

describe('createTenantContext', () => {
  it('rejects non-members with NotFoundError (no disclosure)', () => {
    expect(() =>
      createTenantContext(subject({ role: 'owner', scope: organizationScope(OTHER_ORG) }), ORG, {
        auth,
      }),
    ).toThrow(NotFoundError);
    expect(() => createTenantContext(subject(), ORG, { auth })).toThrow(NotFoundError);
  });

  it('only keeps grants of the requested organization', () => {
    const tenant = createTenantContext(
      subject(
        { role: 'editor', scope: brandScope(ORG, BRAND) },
        { role: 'owner', scope: organizationScope(OTHER_ORG) },
      ),
      ORG,
      { auth },
    );
    expect(tenant.grants).toEqual([{ role: 'editor', scope: brandScope(ORG, BRAND) }]);
    expect(tenant.roles).toEqual(['editor']);
    // Owner rights in another organization never leak in.
    expect(tenant.can('organization:delete', organizationScope(ORG))).toBe(false);
  });

  it('refuses scopes of other organizations and unrelated brands', () => {
    const member = subject({ role: 'editor', scope: brandScope(ORG, BRAND) });
    expect(() =>
      createTenantContext(member, ORG, { auth, scope: brandScope(OTHER_ORG, BRAND) }),
    ).toThrow(ForbiddenError);
    expect(() =>
      createTenantContext(member, ORG, { auth, scope: brandScope(ORG, OTHER_BRAND) }),
    ).toThrow(ForbiddenError);
    const narrowed = createTenantContext(member, ORG, {
      auth,
      scope: locationScope(ORG, BRAND, LOCATION),
    });
    expect(narrowed).toMatchObject({ brandId: BRAND, locationId: LOCATION });
  });

  it('checks permissions at the target scope and treats foreign scopes as not found', () => {
    const tenant = createTenantContext(
      subject({ role: 'editor', scope: brandScope(ORG, BRAND) }),
      ORG,
      { auth },
    );
    expect(tenant.can('content:update', brandScope(ORG, BRAND))).toBe(true);
    expect(tenant.can('content:update', locationScope(ORG, BRAND, LOCATION))).toBe(true);
    expect(tenant.can('content:publish', brandScope(ORG, BRAND))).toBe(false);
    expect(() => tenant.require('content:update', brandScope(ORG, OTHER_BRAND))).toThrow(
      ForbiddenError,
    );
    expect(() => tenant.require('content:update', brandScope(OTHER_ORG, BRAND))).toThrow(
      NotFoundError,
    );
    expect(tenant.can('content:update', brandScope(OTHER_ORG, BRAND))).toBe(false);
    expect(tenant.accessFilter('content:read')).toEqual({ brandIds: [BRAND], locationIds: [] });
  });

  it('cannot be forged or modified', () => {
    const tenant = createTenantContext(
      subject({ role: 'viewer', scope: organizationScope(ORG) }),
      ORG,
      { auth },
    );
    expect(isTenantContext(tenant)).toBe(true);
    expect(() => assertTenantContext(tenant)).not.toThrow();
    // A look-alike object (e.g. built from request input) is rejected.
    const forged = { ...tenant, organizationId: OTHER_ORG };
    expect(isTenantContext(forged)).toBe(false);
    expect(() => assertTenantContext(forged)).toThrow(ForbiddenError);
    expect(() => assertTenantContext(undefined)).toThrow(ForbiddenError);
    expect(() => {
      (tenant as { organizationId: string }).organizationId = OTHER_ORG;
    }).toThrow(TypeError);
    expect(tenant.organizationId).toBe(ORG);
  });
});

describe('assertCanManageRole (escalation guard)', () => {
  const managerTenant = createTenantContext(
    subject({ role: 'manager', scope: brandScope(ORG, BRAND) }),
    ORG,
    { auth },
  );

  it('lets a brand manager grant editor and viewer within the brand', () => {
    expect(() =>
      assertCanManageRole(managerTenant, 'editor', brandScope(ORG, BRAND)),
    ).not.toThrow();
    expect(() =>
      assertCanManageRole(managerTenant, 'viewer', locationScope(ORG, BRAND, LOCATION)),
    ).not.toThrow();
  });

  it('refuses roles above the caller, outside its scope or in other organizations', () => {
    expect(() => assertCanManageRole(managerTenant, 'admin', brandScope(ORG, BRAND))).toThrow(
      ForbiddenError,
    );
    expect(() => assertCanManageRole(managerTenant, 'editor', organizationScope(ORG))).toThrow(
      ForbiddenError,
    );
    expect(() =>
      assertCanManageRole(managerTenant, 'editor', brandScope(ORG, OTHER_BRAND)),
    ).toThrow(ForbiddenError);
    expect(() =>
      assertCanManageRole(managerTenant, 'viewer', brandScope(OTHER_ORG, BRAND)),
    ).toThrow(NotFoundError);
  });

  it('prevents admins from creating owners and editors from managing members', () => {
    const admin = createTenantContext(
      subject({ role: 'admin', scope: organizationScope(ORG) }),
      ORG,
      { auth },
    );
    expect(() => assertCanManageRole(admin, 'owner', organizationScope(ORG))).toThrow(
      ForbiddenError,
    );
    expect(() => assertCanManageRole(admin, 'manager', brandScope(ORG, BRAND))).not.toThrow();
    const editor = createTenantContext(
      subject({ role: 'editor', scope: organizationScope(ORG) }),
      ORG,
      { auth },
    );
    expect(() => assertCanManageRole(editor, 'viewer', organizationScope(ORG))).toThrow(
      ForbiddenError,
    );
  });
});

describe('tenant context permission sets', () => {
  it('cannot be extended at runtime (platform and organization permissions)', () => {
    const tenant = createTenantContext(
      { ...subject({ role: 'viewer', scope: organizationScope(ORG) }), platformPermissions: [] },
      ORG,
      { auth },
    );
    const platform = tenant.platformPermissions as unknown as Set<string>;
    const permissions = tenant.permissions as unknown as Set<string>;
    expect(() => platform.add('platform:provision-membership')).toThrow(TypeError);
    expect(() => permissions.add('member:manage')).toThrow(TypeError);
    expect(tenant.platformPermissions.has('platform:provision-membership')).toBe(false);
    expect(tenant.permissions.has('member:manage')).toBe(false);
    expect(tenant.permissions.has('organization:read')).toBe(true);
    expect([...tenant.permissions]).toContain('organization:read');
  });
});
