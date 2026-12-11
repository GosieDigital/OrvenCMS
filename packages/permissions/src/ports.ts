import type { ResourceScope } from '@orven/core';
import type { PlatformPermission, Role, RoleAssignment } from './rbac.js';

/** Persistence port for role assignments. Implemented by @orven/database. */
export interface RoleAssignmentRepository {
  listForUser(userId: string): Promise<RoleAssignment[]>;
  assign(input: { userId: string; role: Role; scope: ResourceScope }): Promise<RoleAssignment>;
  /** All assignments inside one organization. */
  listForOrganization(organizationId: string): Promise<RoleAssignment[]>;
  findById(organizationId: string, assignmentId: string): Promise<RoleAssignment | null>;
  /**
   * Removes an assignment. Implementations must refuse (ConflictError) to
   * remove the last organization-level owner, atomically.
   */
  revoke(organizationId: string, assignmentId: string): Promise<void>;
}

/** An explicit platform-level grant (ADR 0014). */
export interface PlatformGrant {
  userId: string;
  permission: PlatformPermission;
  /** User who granted it; null for the setup wizard, the operator CLI and the seed. */
  grantedBy: string | null;
  /** How the grant was made, e.g. `setup`, `operator-cli`, `seed`, `migration`. */
  source: string;
  grantedAt: Date;
}

/** Persistence port for platform grants. Implemented by @orven/database. */
export interface PlatformGrantRepository {
  listForUser(userId: string): Promise<PlatformPermission[]>;
  list(): Promise<PlatformGrant[]>;
  /** Idempotent: granting an existing permission keeps the original record. */
  grant(input: {
    userId: string;
    permission: PlatformPermission;
    grantedBy: string | null;
    source: string;
  }): Promise<void>;
  /** Returns false when the grant did not exist. */
  revoke(userId: string, permission: PlatformPermission): Promise<boolean>;
}
