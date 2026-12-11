import type { ResourceScope } from '@orven/core';
import type { Role, RoleAssignment } from './rbac.js';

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
