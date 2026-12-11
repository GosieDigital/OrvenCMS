import type { AuthenticatedIdentity, OrvenUser, UserRepository } from '@orven/auth';
import { ConflictError, NotFoundError, generateId, type ResourceScope } from '@orven/core';
import type { RoleAssignment, RoleAssignmentRepository } from '@orven/permissions';
import type { Selectable } from 'kysely';
import type { OrvenKysely } from '../connection.js';
import { withErrorTranslation } from '../errors.js';
import { isUuid } from './shared.js';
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
    listForOrganization: async (organizationId) =>
      (
        await db
          .selectFrom('roleAssignments')
          .selectAll()
          .where('organizationId', '=', organizationId)
          .orderBy('id')
          .execute()
      ).map(toAssignment),
    findById: async (organizationId, assignmentId) => {
      if (!isUuid(assignmentId)) return null;
      const row = await db
        .selectFrom('roleAssignments')
        .selectAll()
        .where('organizationId', '=', organizationId)
        .where('id', '=', assignmentId)
        .executeTakeFirst();
      return row ? toAssignment(row) : null;
    },
    revoke: (organizationId, assignmentId) =>
      withErrorTranslation(async () => {
        if (!isUuid(assignmentId)) throw new NotFoundError('Role assignment', assignmentId);
        await db.transaction().execute(async (trx) => {
          const target = await trx
            .selectFrom('roleAssignments')
            .selectAll()
            .where('organizationId', '=', organizationId)
            .where('id', '=', assignmentId)
            .executeTakeFirst();
          if (!target) throw new NotFoundError('Role assignment', assignmentId);

          if (target.role === 'owner' && target.brandId === null && target.locationId === null) {
            // Lock every organization-level owner row (in a stable order, so
            // concurrent revokes queue instead of deadlocking) and count them.
            // A concurrent revoke that committed first has removed its row,
            // which the re-evaluated FOR UPDATE no longer returns.
            const owners = await trx
              .selectFrom('roleAssignments')
              .select('id')
              .where('organizationId', '=', organizationId)
              .where('role', '=', 'owner')
              .where('brandId', 'is', null)
              .where('locationId', 'is', null)
              .orderBy('id')
              .forUpdate()
              .execute();
            if (!owners.some((owner) => owner.id === assignmentId)) {
              throw new NotFoundError('Role assignment', assignmentId);
            }
            if (owners.length <= 1) {
              throw new ConflictError('The last owner of an organization cannot be removed', {
                details: { organizationId },
              });
            }
          }

          const deleted = await trx
            .deleteFrom('roleAssignments')
            .where('organizationId', '=', organizationId)
            .where('id', '=', assignmentId)
            .executeTakeFirst();
          if (deleted.numDeletedRows === 0n) {
            throw new NotFoundError('Role assignment', assignmentId);
          }
        });
      }),
  };
}
