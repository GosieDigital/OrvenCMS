/* eslint-disable @typescript-eslint/require-await -- synchronous in-memory fakes implement async ports */
import type { AuthenticatedIdentity, OrvenUser, UserRepository } from '@orven/auth';
import { ConflictError, NotFoundError, generateId, organizationScope } from '@orven/core';
import type { GastronomyRepositories } from '@orven/gastronomy';
import type { RoleAssignment, RoleAssignmentRepository } from '@orven/permissions';
import {
  LOCAL_ISSUER,
  type AccountRepository,
  type AccountSession,
  type Installation,
  type LocalAccount,
  type SessionRepository,
} from '../ports.js';

/**
 * In-memory identity store for unit tests: users, role assignments, local
 * accounts, sessions and installation state, with the same rules as the
 * PostgreSQL implementation (unique emails, last-owner guard, one setup).
 *
 * Owner grants recorded by the in-memory gastronomy store (organizations
 * created through the API) are imported as owner assignments.
 */
export function createInMemoryIdentityStore(
  gastronomy: GastronomyRepositories & {
    ownerGrants?: readonly { organizationId: string; userId: string }[];
  },
) {
  const users = new Map<string, OrvenUser>();
  const accounts = new Map<string, LocalAccount>();
  const sessions = new Map<string, AccountSession>();
  const assignments: RoleAssignment[] = [];
  const imported = new Set<string>();
  let installation: Installation | null = null;

  const syncOwnerGrants = () => {
    for (const grant of gastronomy.ownerGrants ?? []) {
      const key = `${grant.organizationId}|${grant.userId}`;
      if (imported.has(key)) continue;
      imported.add(key);
      assignments.push({
        id: generateId(),
        userId: grant.userId,
        role: 'owner',
        scope: organizationScope(grant.organizationId),
      });
    }
  };

  const byEmail = (email: string) =>
    [...users.values()].find((user) => user.email?.toLowerCase() === email.toLowerCase()) ?? null;

  const createLocalUser = (
    user: { id: string; email: string; displayName: string },
    passwordHash: string,
  ) => {
    if (byEmail(user.email)) throw new ConflictError('A user with this email already exists');
    const created: OrvenUser = {
      id: user.id,
      issuer: LOCAL_ISSUER,
      subject: user.id,
      email: user.email.toLowerCase(),
      displayName: user.displayName,
    };
    users.set(created.id, created);
    accounts.set(created.id, {
      userId: created.id,
      email: user.email.toLowerCase(),
      displayName: user.displayName,
      passwordHash,
      failedLoginCount: 0,
      lockedUntil: null,
    });
    return created;
  };

  const userRepository: UserRepository = {
    async upsertFromIdentity(identity: AuthenticatedIdentity) {
      const existing = [...users.values()].find(
        (user) => user.issuer === identity.issuer && user.subject === identity.subject,
      );
      if (existing) return existing;
      const user: OrvenUser = {
        id: generateId(),
        issuer: identity.issuer,
        subject: identity.subject,
        email: identity.email ?? null,
        displayName: identity.name ?? null,
      };
      users.set(user.id, user);
      return user;
    },
  };

  const roleAssignments: RoleAssignmentRepository = {
    async listForUser(userId) {
      syncOwnerGrants();
      return assignments.filter((assignment) => assignment.userId === userId);
    },
    async assign({ userId, role, scope }) {
      syncOwnerGrants();
      const assignment: RoleAssignment = { id: generateId(), userId, role, scope };
      assignments.push(assignment);
      return assignment;
    },
    async listForOrganization(organizationId) {
      syncOwnerGrants();
      return assignments.filter((assignment) => assignment.scope.organizationId === organizationId);
    },
    async findById(organizationId, id) {
      syncOwnerGrants();
      return (
        assignments.find(
          (assignment) =>
            assignment.id === id && assignment.scope.organizationId === organizationId,
        ) ?? null
      );
    },
    async revoke(organizationId, id) {
      syncOwnerGrants();
      const index = assignments.findIndex(
        (assignment) => assignment.id === id && assignment.scope.organizationId === organizationId,
      );
      const assignment = assignments[index];
      if (!assignment) throw new NotFoundError('Member', id);
      if (assignment.role === 'owner' && assignment.scope.level === 'organization') {
        const owners = assignments.filter(
          (candidate) =>
            candidate.role === 'owner' &&
            candidate.scope.level === 'organization' &&
            candidate.scope.organizationId === organizationId,
        );
        if (owners.length <= 1) throw new ConflictError('The last owner cannot be removed');
      }
      assignments.splice(index, 1);
    },
  };

  const accountRepository: AccountRepository = {
    async getInstallation() {
      return installation;
    },
    async hasOrganizations() {
      return (gastronomy.ownerGrants ?? []).length > 0;
    },
    async completeSetup(record) {
      if (installation || (gastronomy.ownerGrants ?? []).length > 0) {
        throw new ConflictError('OrvenCMS is already set up');
      }
      createLocalUser(record.user, record.passwordHash);
      await gastronomy.organizations.create(record.organization, { userId: record.user.id });
      if (record.brand) await gastronomy.brands.create(record.brand);
      if (record.location) await gastronomy.locations.create(record.location);
      syncOwnerGrants();
      if (!assignments.some((assignment) => assignment.userId === record.user.id)) {
        assignments.push({
          id: generateId(),
          userId: record.user.id,
          role: 'owner',
          scope: organizationScope(record.organization.id),
        });
      }
      installation = record.installation;
    },
    async findLocalAccountByEmail(email) {
      return (
        [...accounts.values()].find((account) => account.email === email.toLowerCase()) ?? null
      );
    },
    async findLocalAccountByUserId(userId) {
      return accounts.get(userId) ?? null;
    },
    async recordLoginFailure(userId, policy) {
      const account = accounts.get(userId);
      if (account) {
        const expired = account.lockedUntil !== null && account.lockedUntil <= policy.now;
        account.failedLoginCount = expired ? 1 : account.failedLoginCount + 1;
        if (account.failedLoginCount >= policy.maxFailures) {
          account.lockedUntil = new Date(policy.now.getTime() + policy.lockMs);
        } else if (expired) {
          account.lockedUntil = null;
        }
      }
    },
    async recordLoginSuccess(userId) {
      const account = accounts.get(userId);
      if (account) {
        account.failedLoginCount = 0;
        account.lockedUntil = null;
      }
    },
    async setPassword(userId, passwordHash) {
      const account = accounts.get(userId);
      if (!account) throw new NotFoundError('Local account', userId);
      account.passwordHash = passwordHash;
      account.failedLoginCount = 0;
      account.lockedUntil = null;
    },
    async createLocalUser(user, passwordHash) {
      return createLocalUser(user, passwordHash);
    },
    async findUserById(id) {
      return users.get(id) ?? null;
    },
    async findUserByEmail(email) {
      return byEmail(email);
    },
    async findUsersByIds(ids) {
      return ids.map((id) => users.get(id)).filter((user): user is OrvenUser => user !== undefined);
    },
  };

  const sessionRepository: SessionRepository = {
    async create(session) {
      sessions.set(session.id, { ...session });
      return { ...session };
    },
    async findByTokenHash(tokenHash) {
      const session = [...sessions.values()].find((candidate) => candidate.tokenHash === tokenHash);
      return session ? { ...session } : null;
    },
    async touch(id, lastSeenAt, idleExpiresAt) {
      const session = sessions.get(id);
      if (session) Object.assign(session, { lastSeenAt, idleExpiresAt });
    },
    async delete(id) {
      sessions.delete(id);
    },
    async deleteForUser(userId, exceptSessionId) {
      for (const [id, session] of sessions) {
        if (session.userId === userId && id !== exceptSessionId) sessions.delete(id);
      }
    },
    async deleteExpired(now) {
      let count = 0;
      for (const [id, session] of sessions) {
        if (session.expiresAt <= now || session.idleExpiresAt <= now) {
          sessions.delete(id);
          count += 1;
        }
      }
      return count;
    },
  };

  return {
    users: userRepository,
    roleAssignments,
    accounts: accountRepository,
    sessions: sessionRepository,
    /** Raw state for assertions. */
    state: { users, accounts, sessions, assignments },
  };
}
