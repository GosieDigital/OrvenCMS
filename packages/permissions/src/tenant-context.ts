import {
  ForbiddenError,
  NotFoundError,
  brandScope,
  locationScope,
  organizationScope,
  scopeContains,
  type ResourceScope,
} from '@orven/core';
import {
  PERMISSIONS,
  can,
  createAuthorizationSubject,
  freezeScope,
  resolveAccess,
  roleHasPermission,
  type AuthorizationSubject,
  type Permission,
  type PlatformPermission,
  type Role,
  type RoleAssignment,
} from './rbac.js';

/**
 * How the caller proved its identity. Authentication (who) stays separate from
 * authorization (what): this is informational and used for auditing and for
 * rules such as "CSRF checks apply to cookie sessions only".
 */
export interface AuthContext {
  method: 'session' | 'bearer' | 'cloud' | 'system';
  /** Identity provider issuer, for bearer and cloud tokens. */
  issuer?: string | undefined;
  /** Server-side session id (never the session secret). */
  sessionId?: string | undefined;
}

/**
 * Restriction of a query to the part of an organization a caller may see.
 * `undefined` lists mean "no restriction at that level"; empty lists match
 * nothing. Repositories must apply it in SQL.
 */
export interface AccessFilter {
  brandIds?: readonly string[] | undefined;
  locationIds?: readonly string[] | undefined;
}

/**
 * A read-only set view. A frozen `Set` can still be changed with `add`, so the
 * context exposes this wrapper instead: it has no mutating methods at all.
 */
function readonlySet<T>(values: Iterable<T>): ReadonlySet<T> {
  const inner = new Set(values);
  const view: ReadonlySet<T> = {
    get size() {
      return inner.size;
    },
    has: (value) => inner.has(value),
    forEach: (callback, thisArg?: unknown) => {
      inner.forEach((value) => {
        callback.call(thisArg, value, value, view);
      });
    },
    entries: () => inner.entries(),
    keys: () => inner.keys(),
    values: () => inner.values(),
    [Symbol.iterator]: () => inner.values(),
  };
  return Object.freeze(view);
}

/** A role the caller holds, with the permissions it grants at its scope. */
export interface TenantGrant {
  role: Role;
  scope: ResourceScope;
}

declare const tenantContextBrand: unique symbol;

/**
 * The verified tenant context of a request: who is calling, in which
 * organization (and optionally which brand or location), with which roles and
 * effective permissions.
 *
 * Instances can only be created by {@link createTenantContext}, which checks
 * membership against the caller's server-side role assignments. They are
 * frozen and registered internally, so a context cannot be forged from a plain
 * object or altered afterwards (for example to swap the organization id).
 * Application services must call {@link assertTenantContext} before use.
 */
export interface TenantContext {
  readonly [tenantContextBrand]: true;
  readonly userId: string;
  readonly organizationId: string;
  /** Active brand, verified to belong to the organization. */
  readonly brandId: string | null;
  /** Active location, verified to belong to the brand. */
  readonly locationId: string | null;
  /** The active scope (organization, brand or location). */
  readonly scope: ResourceScope;
  /** The caller's role assignments inside this organization only. */
  readonly grants: readonly TenantGrant[];
  /** Distinct roles held anywhere in the organization. */
  readonly roles: readonly Role[];
  /** Permissions effective at the active scope (inherited from parent scopes). */
  readonly permissions: ReadonlySet<Permission>;
  readonly auth: AuthContext;
  /** The authorization subject restricted to this organization (platform grants included). */
  readonly subject: AuthorizationSubject;
  /** Explicit platform grants of the caller (never derived from organization roles). */
  readonly platformPermissions: ReadonlySet<PlatformPermission>;
  /** True when the caller holds `permission` at `scope` (which must be in this organization). */
  can(permission: Permission, scope?: ResourceScope): boolean;
  /** Throws `ForbiddenError` unless `can(permission, scope)`; scopes of other organizations are `NotFoundError`. */
  require(permission: Permission, scope?: ResourceScope): void;
  /** Query restriction for listing resources with `permission`. Throws `ForbiddenError` when nothing is visible. */
  accessFilter(permission: Permission): AccessFilter;
  /** Permissions effective at a scope of this organization. */
  permissionsAt(scope: ResourceScope): Permission[];
}

const issued = new WeakSet<object>();

export interface CreateTenantContextOptions {
  auth: AuthContext;
  /**
   * Narrow the context to a brand or location. The caller (a tenant resolver
   * with database access) must have verified that the brand belongs to the
   * organization and the location to the brand.
   */
  scope?: ResourceScope;
}

function permissionsAt(subject: AuthorizationSubject, scope: ResourceScope): Permission[] {
  return PERMISSIONS.filter((permission) =>
    subject.assignments.some(
      (assignment) =>
        roleHasPermission(assignment.role, permission) && scopeContains(assignment.scope, scope),
    ),
  );
}

/** True for brand or location assignments that sit inside `scope` (or contain it). */
function touches(assignment: RoleAssignment, scope: ResourceScope): boolean {
  return scopeContains(assignment.scope, scope) || scopeContains(scope, assignment.scope);
}

/**
 * Creates the tenant context for `organizationId`. Callers without any role in
 * the organization get `NotFoundError`, so the existence of other tenants is
 * never disclosed. A narrowed scope additionally requires a role on that scope,
 * one of its parents or one of its children.
 */
export function createTenantContext(
  subject: AuthorizationSubject,
  organizationId: string,
  options: CreateTenantContextOptions,
): TenantContext {
  // Work on a deep, frozen copy (SEC-06): nothing the caller still holds can
  // change the context's decisions after it was created.
  const trusted = createAuthorizationSubject(subject);
  const assignments = trusted.assignments.filter(
    (assignment) => assignment.scope.organizationId === organizationId,
  );
  if (assignments.length === 0) throw new NotFoundError('Organization', organizationId);

  const scope = freezeScope(options.scope ?? organizationScope(organizationId));
  if (scope.organizationId !== organizationId) {
    throw new ForbiddenError('Scope does not belong to the organization');
  }
  if (
    scope.level !== 'organization' &&
    !assignments.some((assignment) => touches(assignment, scope))
  ) {
    // A member of the organization without any role near this brand/location.
    throw new ForbiddenError('No access to this part of the organization');
  }

  const platformPermissions = trusted.platformPermissions ?? [];
  const scoped: AuthorizationSubject = Object.freeze({
    userId: trusted.userId,
    assignments: Object.freeze(assignments),
    platformPermissions,
  });
  const ensureInOrganization = (target: ResourceScope): void => {
    if (target.organizationId !== organizationId) {
      throw new NotFoundError('Organization', target.organizationId);
    }
  };

  const context = {
    userId: subject.userId,
    organizationId,
    brandId: scope.level === 'organization' ? null : scope.brandId,
    locationId: scope.level === 'location' ? scope.locationId : null,
    scope,
    grants: Object.freeze(
      assignments.map(({ role, scope: grantScope }) => Object.freeze({ role, scope: grantScope })),
    ),
    roles: Object.freeze([...new Set(assignments.map((assignment) => assignment.role))]),
    permissions: readonlySet(permissionsAt(scoped, scope)),
    auth: Object.freeze({ ...options.auth }),
    subject: scoped,
    platformPermissions: readonlySet(platformPermissions),
    can(permission: Permission, target: ResourceScope = scope): boolean {
      return target.organizationId === organizationId && can(scoped, permission, target);
    },
    require(permission: Permission, target: ResourceScope = scope): void {
      ensureInOrganization(target);
      if (!can(scoped, permission, target)) {
        throw new ForbiddenError(`Missing permission "${permission}"`, {
          details: { permission, scope: target.level },
        });
      }
    },
    accessFilter(permission: Permission): AccessFilter {
      const access = resolveAccess(scoped, permission, organizationId);
      if (access.kind === 'none') {
        throw new ForbiddenError(`Missing permission "${permission}"`, { details: { permission } });
      }
      if (access.kind === 'organization') return {};
      return { brandIds: access.brandIds, locationIds: access.locationIds };
    },
    permissionsAt(target: ResourceScope): Permission[] {
      ensureInOrganization(target);
      return permissionsAt(scoped, target);
    },
  };
  Object.freeze(context);
  issued.add(context);
  return context as unknown as TenantContext;
}

/** True only for contexts created by {@link createTenantContext}. */
export function isTenantContext(value: unknown): value is TenantContext {
  return typeof value === 'object' && value !== null && issued.has(value);
}

/**
 * Guard for application services: rejects missing, hand-made or copied
 * contexts. Use it at the start of every tenant-scoped use case.
 */
export function assertTenantContext(value: unknown): asserts value is TenantContext {
  if (!isTenantContext(value)) {
    throw new ForbiddenError('A verified tenant context is required for this operation');
  }
}

/** Convenience for building scopes inside a tenant. */
export const tenantScopes = {
  organization: (tenant: TenantContext) => organizationScope(tenant.organizationId),
  brand: (tenant: TenantContext, brandId: string) => brandScope(tenant.organizationId, brandId),
  location: (tenant: TenantContext, brandId: string, locationId: string) =>
    locationScope(tenant.organizationId, brandId, locationId),
};

/**
 * Escalation guard for granting or revoking roles: the caller needs
 * `member:manage` at the target scope and must itself hold every permission
 * the role grants there. Nobody can hand out more than they have, so an admin
 * cannot create owners and a brand manager cannot create organization admins.
 */
export function assertCanManageRole(tenant: TenantContext, role: Role, scope: ResourceScope): void {
  assertTenantContext(tenant);
  tenant.require('member:manage', scope);
  const held = new Set(tenant.permissionsAt(scope));
  const missing = PERMISSIONS.filter(
    (permission) => roleHasPermission(role, permission) && !held.has(permission),
  );
  if (missing.length > 0) {
    throw new ForbiddenError(`Cannot manage the "${role}" role: it grants more than you hold`, {
      details: { role, missing },
    });
  }
}

/** Effective permissions at one scope of the organization. */
export interface ScopedPermissions {
  scope: ResourceScope;
  permissions: Permission[];
}

/**
 * The caller's effective permissions per scope, for clients that adapt their
 * UI (ADM-01). The list holds the organization scope and every scope the
 * caller has a grant at; each entry is `permissionsAt(scope)`, so it already
 * includes what grants at enclosing scopes give there. To find what the
 * caller may do with a resource, a client takes the entry of the resource's
 * location, else of its brand, else of the organization. No permission is
 * widened: brand and location entries never leak to other brands or the
 * organization. The server still authorizes every request.
 */
export function describeAccessByScope(tenant: TenantContext): {
  scopes: ScopedPermissions[];
  permissionsAnywhere: Permission[];
} {
  assertTenantContext(tenant);
  const seen = new Set<string>();
  const scopes: ScopedPermissions[] = [];
  for (const scope of [
    organizationScope(tenant.organizationId),
    ...tenant.grants.map((grant) => grant.scope),
  ]) {
    const key =
      scope.level === 'organization'
        ? scope.level
        : `${scope.level}:${scope.brandId}:${scope.level === 'location' ? scope.locationId : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    scopes.push({ scope, permissions: tenant.permissionsAt(scope) });
  }
  const anywhere = new Set(scopes.flatMap((entry) => entry.permissions));
  return {
    scopes,
    permissionsAnywhere: PERMISSIONS.filter((permission) => anywhere.has(permission)),
  };
}
