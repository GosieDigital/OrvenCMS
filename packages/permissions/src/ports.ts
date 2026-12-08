import type { ResourceScope } from '@orven/core';
import type { Role, RoleAssignment } from './rbac.js';

/** Persistence port for role assignments. Implemented by @orven/database. */
export interface RoleAssignmentRepository {
  listForUser(userId: string): Promise<RoleAssignment[]>;
  assign(input: { userId: string; role: Role; scope: ResourceScope }): Promise<RoleAssignment>;
}
