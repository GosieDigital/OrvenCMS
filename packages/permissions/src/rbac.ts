import { ForbiddenError, scopeContains, type ResourceScope } from '@orven/core';

/**
 * Permissions are `<resource>:<action>` strings owned by OrvenCMS. They are
 * independent of any identity provider: an IdP tells us *who* a user is, Orven
 * decides *what* they may do.
 */
export const PERMISSIONS = [
  'organization:read',
  'organization:update',
  'organization:delete',
  'member:manage',
  'brand:read',
  'brand:create',
  'brand:update',
  'location:read',
  'location:create',
  'location:update',
  'dish:read',
  'dish:create',
  'dish:update',
  'dish:delete',
  'dish:publish',
  'menu:read',
  'menu:write',
  'media:read',
  'media:write',
  'content:read',
  'content:create',
  'content:update',
  'content:delete',
  'content:publish',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const READ_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter((permission) =>
  permission.endsWith(':read'),
);

/**
 * Built-in roles. A role means nothing on its own: it is always granted at a
 * scope (organization, brand or location), so "Brand Manager" is the `manager`
 * role at a brand scope and "Location Manager" the same role at a location.
 *
 * | Role      | Typical use                                   |
 * | --------- | --------------------------------------------- |
 * | `owner`   | Organization owner, everything                |
 * | `admin`   | Organization admin, everything but deletion   |
 * | `manager` | Brand or location manager                     |
 * | `editor`  | Content editor (no publishing, no members)    |
 *
 * Publishing dishes (`dish:publish`, ADR 0015) is separate from publishing
 * content (`content:publish`): allergen data and pages are published
 * independently. `editor` and `viewer` publish neither.
 * | `viewer`  | Read-only user                                |
 *
 * Custom roles are planned (see ADR 0007).
 */
export const ROLE_PERMISSIONS = {
  owner: PERMISSIONS,
  admin: PERMISSIONS.filter((permission) => permission !== 'organization:delete'),
  manager: [
    ...READ_PERMISSIONS,
    'member:manage',
    'brand:update',
    'location:create',
    'location:update',
    'dish:create',
    'dish:update',
    'dish:delete',
    'dish:publish',
    'menu:write',
    'media:write',
    'content:create',
    'content:update',
    'content:delete',
    'content:publish',
  ],
  editor: [
    ...READ_PERMISSIONS,
    'location:update',
    'dish:create',
    'dish:update',
    'dish:delete',
    'menu:write',
    'media:write',
    'content:create',
    'content:update',
    'content:delete',
  ],
  viewer: READ_PERMISSIONS,
} as const satisfies Record<string, readonly Permission[]>;

export type Role = keyof typeof ROLE_PERMISSIONS;

export const ROLES = Object.keys(ROLE_PERMISSIONS) as Role[];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && Object.hasOwn(ROLE_PERMISSIONS, value);
}

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return (ROLE_PERMISSIONS[role] as readonly Permission[]).includes(permission);
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (PERMISSIONS as readonly string[]).includes(value);
}

/** A role granted to a user at a position in the tenant hierarchy. */
export interface RoleAssignment {
  id: string;
  userId: string;
  role: Role;
  scope: ResourceScope;
}

/**
 * Platform-level permissions (ADR 0014). They are not part of any organization
 * role and are never implied by one: holding `member:manage` or the owner role
 * in an organization does not let anyone create organizations or provision
 * existing accounts. They are granted explicitly (setup wizard, operator CLI or
 * development seed) and stored in `platform_grants`.
 *
 * - `platform:create-organization`: create additional organizations.
 * - `platform:provision-membership`: grant a role to an existing account by its
 *   user id without an invitation (the caller still needs `member:manage` in
 *   the target organization and may not escalate).
 */
export const PLATFORM_PERMISSIONS = [
  'platform:create-organization',
  'platform:provision-membership',
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export function isPlatformPermission(value: unknown): value is PlatformPermission {
  return typeof value === 'string' && (PLATFORM_PERMISSIONS as readonly string[]).includes(value);
}

/** The authenticated user together with all of their role assignments. */
export interface AuthorizationSubject {
  userId: string;
  assignments: readonly RoleAssignment[];
  /** Explicit platform grants loaded from the server-side store. Absent means none. */
  platformPermissions?: readonly PlatformPermission[] | undefined;
}

/**
 * A deep, frozen copy of a resource scope. Only the fields of the scope's level
 * are kept, and they must be non-empty strings; anything else is rejected, so a
 * malformed scope can never widen an authorization check.
 */
export function freezeScope(scope: ResourceScope): ResourceScope {
  const id = (value: unknown, field: string): string => {
    if (typeof value !== 'string' || value === '') {
      throw new TypeError(`Invalid scope: ${field} must be a non-empty string`);
    }
    return value;
  };
  const source = scope as Partial<Record<string, unknown>>;
  switch (source.level) {
    case 'organization':
      return Object.freeze({
        level: 'organization',
        organizationId: id(source.organizationId, 'organizationId'),
      });
    case 'brand':
      return Object.freeze({
        level: 'brand',
        organizationId: id(source.organizationId, 'organizationId'),
        brandId: id(source.brandId, 'brandId'),
      });
    case 'location':
      return Object.freeze({
        level: 'location',
        organizationId: id(source.organizationId, 'organizationId'),
        brandId: id(source.brandId, 'brandId'),
        locationId: id(source.locationId, 'locationId'),
      });
    default:
      throw new TypeError('Invalid scope level');
  }
}

/**
 * Builds the immutable authorization subject of a request (SEC-06). The input
 * must come from trusted, server-side data (role assignments and platform
 * grants loaded from the database), never from request input.
 *
 * Everything is copied and frozen at runtime, not just typed `readonly`: the
 * subject, its assignment list, every assignment and every scope. Later changes
 * to the source objects do not reach it, and changes to the result throw in
 * strict mode. Unknown roles, platform permissions and malformed scopes are
 * rejected, so a corrupted record cannot turn into a grant.
 *
 * This protects verified authorization data from being altered after the fact
 * (by a bug or by in-process code). It is not a sandbox: in-process code such
 * as plugins is trusted (ADR 0008) and could call this function itself.
 */
export function createAuthorizationSubject(subject: AuthorizationSubject): AuthorizationSubject {
  if (typeof subject.userId !== 'string' || subject.userId === '') {
    throw new TypeError('Invalid subject: userId must be a non-empty string');
  }
  const assignments = Object.freeze(
    [...subject.assignments].map((assignment) => {
      if (!isRole(assignment.role)) throw new TypeError('Invalid role assignment: unknown role');
      return Object.freeze({
        id: assignment.id,
        userId: assignment.userId,
        role: assignment.role,
        scope: freezeScope(assignment.scope),
      });
    }),
  );
  const platformPermissions = Object.freeze(
    [...(subject.platformPermissions ?? [])].map((permission) => {
      if (!isPlatformPermission(permission)) {
        throw new TypeError('Invalid platform permission');
      }
      return permission;
    }),
  );
  return Object.freeze({ userId: subject.userId, assignments, platformPermissions });
}

/** True when the subject and everything it contains is frozen (see {@link createAuthorizationSubject}). */
export function isFrozenSubject(subject: AuthorizationSubject): boolean {
  return (
    Object.isFrozen(subject) &&
    Object.isFrozen(subject.assignments) &&
    subject.assignments.every(
      (assignment) => Object.isFrozen(assignment) && Object.isFrozen(assignment.scope),
    ) &&
    (subject.platformPermissions === undefined || Object.isFrozen(subject.platformPermissions))
  );
}

/** True when the subject holds the platform permission through an explicit grant. */
export function hasPlatformPermission(
  subject: AuthorizationSubject,
  permission: PlatformPermission,
): boolean {
  return subject.platformPermissions?.includes(permission) ?? false;
}

/** Throws `ForbiddenError` unless the subject holds the platform permission. */
export function requirePlatformPermission(
  subject: AuthorizationSubject,
  permission: PlatformPermission,
): void {
  if (!hasPlatformPermission(subject, permission)) {
    throw new ForbiddenError(`Missing platform permission "${permission}"`, {
      details: { permission },
    });
  }
}

/**
 * True when one of the subject's assignments grants `permission` at a scope
 * that contains `resource` (organization ⊇ brand ⊇ location).
 */
export function can(
  subject: AuthorizationSubject,
  permission: Permission,
  resource: ResourceScope,
): boolean {
  return subject.assignments.some(
    (assignment) =>
      roleHasPermission(assignment.role, permission) && scopeContains(assignment.scope, resource),
  );
}

/** Throws `ForbiddenError` unless `can(...)` holds. */
export function authorize(
  subject: AuthorizationSubject,
  permission: Permission,
  resource: ResourceScope,
): void {
  if (!can(subject, permission, resource)) {
    throw new ForbiddenError(`Missing permission "${permission}"`, {
      details: { permission, scope: resource.level },
    });
  }
}

/** True when the subject holds any role inside the organization. */
export function isMemberOf(subject: AuthorizationSubject, organizationId: string): boolean {
  return subject.assignments.some(
    (assignment) => assignment.scope.organizationId === organizationId,
  );
}

export function organizationIdsOf(subject: AuthorizationSubject): string[] {
  return [...new Set(subject.assignments.map((assignment) => assignment.scope.organizationId))];
}

/**
 * Describes which part of an organization a subject may access with a
 * permission. Used to build server-side query filters for list endpoints.
 */
export type ScopeAccess =
  | { kind: 'organization' }
  | { kind: 'partial'; brandIds: readonly string[]; locationIds: readonly string[] }
  | { kind: 'none' };

export function resolveAccess(
  subject: AuthorizationSubject,
  permission: Permission,
  organizationId: string,
): ScopeAccess {
  const brandIds = new Set<string>();
  const locationIds = new Set<string>();
  for (const assignment of subject.assignments) {
    const { scope } = assignment;
    if (scope.organizationId !== organizationId) continue;
    if (!roleHasPermission(assignment.role, permission)) continue;
    if (scope.level === 'organization') return { kind: 'organization' };
    if (scope.level === 'brand') brandIds.add(scope.brandId);
    else locationIds.add(scope.locationId);
  }
  if (brandIds.size === 0 && locationIds.size === 0) return { kind: 'none' };
  return { kind: 'partial', brandIds: [...brandIds], locationIds: [...locationIds] };
}
