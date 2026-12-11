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
  describeAccessByScope,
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

describe('describeAccessByScope (ADM-01)', () => {
  const OTHER_LOCATION = '0190f1c2-7a8b-7c3d-8e9f-000000000022';

  it('reports a brand manager’s permissions at its brand, none at the organization', () => {
    const tenant = createTenantContext(
      subject({ role: 'manager', scope: brandScope(ORG, BRAND) }),
      ORG,
      { auth },
    );
    // The active (organization) scope shows nothing: the original ADM-01 symptom.
    expect([...tenant.permissions]).toEqual([]);
    const access = describeAccessByScope(tenant);
    expect(access.scopes.map((entry) => entry.scope)).toEqual([
      organizationScope(ORG),
      brandScope(ORG, BRAND),
    ]);
    expect(access.scopes[0]?.permissions).toEqual([]);
    expect(access.scopes[1]?.permissions).toEqual(
      expect.arrayContaining(['content:update', 'content:publish', 'member:manage']),
    );
    expect(access.permissionsAnywhere).toEqual(access.scopes[1]?.permissions);
    // No widening: nothing at the organization, and no entry for other brands.
    expect(
      access.scopes.some(
        (entry) => 'brandId' in entry.scope && entry.scope.brandId === OTHER_BRAND,
      ),
    ).toBe(false);
  });

  it('includes enclosing grants at each scope and keeps location grants at their location', () => {
    const tenant = createTenantContext(
      subject(
        { role: 'viewer', scope: organizationScope(ORG) },
        { role: 'editor', scope: locationScope(ORG, BRAND, LOCATION) },
        { role: 'editor', scope: locationScope(ORG, BRAND, LOCATION) },
      ),
      ORG,
      { auth },
    );
    const access = describeAccessByScope(tenant);
    // Duplicate grants at one scope produce one entry.
    expect(access.scopes).toHaveLength(2);
    const [organization, location] = access.scopes;
    expect(organization?.permissions).toContain('content:read');
    expect(organization?.permissions).not.toContain('content:update');
    expect(location?.scope).toEqual(locationScope(ORG, BRAND, LOCATION));
    expect(location?.permissions).toEqual(
      expect.arrayContaining(['content:read', 'content:update']),
    );
    expect(location?.permissions).not.toContain('content:publish');
    expect(tenant.can('content:update', locationScope(ORG, BRAND, OTHER_LOCATION))).toBe(false);
  });

  it('matches can() at every reported scope', () => {
    const tenant = createTenantContext(
      subject(
        { role: 'manager', scope: brandScope(ORG, BRAND) },
        { role: 'editor', scope: locationScope(ORG, OTHER_BRAND, LOCATION) },
      ),
      ORG,
      { auth },
    );
    for (const entry of describeAccessByScope(tenant).scopes) {
      for (const permission of entry.permissions) {
        expect(tenant.can(permission, entry.scope)).toBe(true);
      }
    }
  });

  it('requires a verified tenant context', () => {
    expect(() => describeAccessByScope({} as never)).toThrow(ForbiddenError);
  });
});

describe('SEC-06: the authorization context cannot be changed after verification', () => {
  const viewer = () => ({
    ...subject({ role: 'viewer', scope: brandScope(ORG, BRAND) }),
    platformPermissions: [] as const,
  });

  it('rejects pushing an assignment into the context (original reproduction)', () => {
    const tenant = createTenantContext(viewer(), ORG, { auth });
    expect(tenant.can('member:manage', organizationScope(ORG))).toBe(false);
    const assignments = tenant.subject.assignments as RoleAssignment[];
    expect(() =>
      assignments.push({
        id: 'x',
        userId: 'user-1',
        role: 'owner',
        scope: organizationScope(ORG),
      }),
    ).toThrow(TypeError);
    expect(tenant.can('member:manage', organizationScope(ORG))).toBe(false);
  });

  it('rejects changing roles, scopes, grants and the active scope in place', () => {
    const tenant = createTenantContext(viewer(), ORG, { auth, scope: brandScope(ORG, BRAND) });
    const [assignment] = tenant.subject.assignments as RoleAssignment[];
    const [grant] = tenant.grants as unknown as { role: string }[];
    expect(assignment).toBeDefined();
    expect(grant).toBeDefined();
    expect(() => {
      if (assignment) assignment.role = 'owner';
    }).toThrow(TypeError);
    expect(() => {
      if (assignment) (assignment.scope as { level: string }).level = 'organization';
    }).toThrow(TypeError);
    expect(() => {
      if (grant) grant.role = 'owner';
    }).toThrow(TypeError);
    expect(() => {
      (tenant.scope as { brandId: string }).brandId = OTHER_BRAND;
    }).toThrow(TypeError);
    expect(() => {
      (tenant as { subject: unknown }).subject = { userId: 'user-1', assignments: [] };
    }).toThrow(TypeError);
    expect(tenant.can('content:update', organizationScope(ORG))).toBe(false);
    expect(tenant.can('organization:read', brandScope(ORG, OTHER_BRAND))).toBe(false);
    expect(tenant.accessFilter('organization:read')).toEqual({
      brandIds: [BRAND],
      locationIds: [],
    });
  });

  it('is not affected by later changes to the objects it was created from', () => {
    const source = viewer();
    const activeScope = brandScope(ORG, BRAND);
    const tenant = createTenantContext(source, ORG, { auth, scope: activeScope });
    const [original] = source.assignments;
    if (original) {
      original.role = 'owner';
      original.scope = organizationScope(ORG);
    }
    source.assignments.push({
      id: 'x',
      userId: 'user-1',
      role: 'owner',
      scope: organizationScope(ORG),
    });
    (activeScope as { brandId: string }).brandId = OTHER_BRAND;
    expect(tenant.roles).toEqual(['viewer']);
    expect(tenant.scope).toEqual(brandScope(ORG, BRAND));
    expect(tenant.can('member:manage', organizationScope(ORG))).toBe(false);
    expect(tenant.permissionsAt(organizationScope(ORG))).toEqual([]);
    expect(tenant.accessFilter('organization:read')).toEqual({
      brandIds: [BRAND],
      locationIds: [],
    });
  });

  it('rejects unknown roles, malformed scopes and unknown platform permissions', () => {
    const malformed = (assignment: unknown, platformPermissions: unknown[] = []) =>
      ({
        userId: 'user-1',
        assignments: [{ id: 'a', userId: 'user-1', ...(assignment as object) }],
        platformPermissions,
      }) as unknown as Parameters<typeof createTenantContext>[0];
    expect(() =>
      createTenantContext(malformed({ role: 'superuser', scope: organizationScope(ORG) }), ORG, {
        auth,
      }),
    ).toThrow(TypeError);
    expect(() =>
      createTenantContext(
        malformed({ role: 'owner', scope: { level: 'galaxy', organizationId: ORG } }),
        ORG,
        { auth },
      ),
    ).toThrow(TypeError);
    expect(() =>
      createTenantContext(
        malformed({ role: 'owner', scope: { level: 'brand', organizationId: ORG } }),
        ORG,
        { auth },
      ),
    ).toThrow(TypeError);
    expect(() =>
      createTenantContext(
        malformed({ role: 'viewer', scope: organizationScope(ORG) }, ['platform:everything']),
        ORG,
        { auth },
      ),
    ).toThrow(TypeError);
  });
});
