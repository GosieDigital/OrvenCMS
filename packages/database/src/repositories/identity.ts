import type { AuthenticatedIdentity, OrvenUser, UserRepository } from '@orven/auth';
import { generateId, type ResourceScope } from '@orven/core';
import type { RoleAssignment, RoleAssignmentRepository } from '@orven/permissions';
import type { Selectable } from 'kysely';
import type { OrvenKysely } from '../connection.js';
import { withErrorTranslation } from '../errors.js';
import type { RoleAssignmentsTable } from '../schema.js';

export function createUserRepository(db: OrvenKysely): UserRepository {
  return {
    upsertFromIdentity: (identity: AuthenticatedIdentity): Promise<OrvenUser> =>
      withErrorTranslation(async () => {
        const now = new Date();
        const row = await db
          .insertInto('users')
          .values({
            id: generateId(),
            issuer: identity.issuer,
            subject: identity.subject,
            email: identity.email ?? null,
            displayName: identity.name ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflict((conflict) =>
            conflict.columns(['issuer', 'subject']).doUpdateSet((eb) => ({
              // Keep existing profile data when the token omits it.
              email: eb.fn.coalesce(eb.ref('excluded.email'), eb.ref('users.email')),
              displayName: eb.fn.coalesce(
                eb.ref('excluded.displayName'),
                eb.ref('users.displayName'),
              ),
              updatedAt: now,
            })),
          )
          .returning(['id', 'issuer', 'subject', 'email', 'displayName'])
          .executeTakeFirstOrThrow();
        return row;
      }),
  };
}

function toScope(row: Selectable<RoleAssignmentsTable>): ResourceScope {
  if (row.locationId !== null && row.brandId !== null) {
    return {
      level: 'location',
      organizationId: row.organizationId,
      brandId: row.brandId,
      locationId: row.locationId,
    };
  }
  if (row.brandId !== null) {
    return { level: 'brand', organizationId: row.organizationId, brandId: row.brandId };
  }
  return { level: 'organization', organizationId: row.organizationId };
}

function toAssignment(row: Selectable<RoleAssignmentsTable>): RoleAssignment {
  return { id: row.id, userId: row.userId, role: row.role, scope: toScope(row) };
}

export function createRoleAssignmentRepository(db: OrvenKysely): RoleAssignmentRepository {
  return {
    listForUser: async (userId) =>
      (
        await db
          .selectFrom('roleAssignments')
          .selectAll()
          .where('userId', '=', userId)
          .orderBy('id')
          .execute()
      ).map(toAssignment),
    assign: ({ userId, role, scope }) =>
      withErrorTranslation(async () =>
        toAssignment(
          await db
            .insertInto('roleAssignments')
            .values({
              id: generateId(),
              userId,
              role,
              organizationId: scope.organizationId,
              brandId: scope.level === 'organization' ? null : scope.brandId,
              locationId: scope.level === 'location' ? scope.locationId : null,
            })
            .returningAll()
            .executeTakeFirstOrThrow(),
        ),
      ),
  };
}
