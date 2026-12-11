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
