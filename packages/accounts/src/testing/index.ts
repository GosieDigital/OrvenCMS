/* eslint-disable @typescript-eslint/require-await -- synchronous in-memory fakes implement async ports */
import type { AuthenticatedIdentity, OrvenUser, UserRepository } from '@orven/auth';
import { ConflictError, NotFoundError, generateId, organizationScope } from '@orven/core';
import type { GastronomyRepositories } from '@orven/gastronomy';
import type {
  PlatformGrant,
  PlatformGrantRepository,
  RoleAssignment,
  RoleAssignmentRepository,
} from '@orven/permissions';
import { scopeKey } from './scope-key.js';
import {
  LOCAL_ISSUER,
  type AccountRepository,
  type AccountSession,
  type Installation,
  type LocalAccount,
  type KnownDevice,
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
  const devices = new Map<string, KnownDevice>();
  const assignments: RoleAssignment[] = [];
  const platformGrants: PlatformGrant[] = [];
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

  const usersByEmail = (email: string) =>
    [...users.values()].filter((user) => user.email?.toLowerCase() === email.toLowerCase());

  /** Mirrors the UNIQUE (user, role, organization, brand, location) constraint. */
  const addAssignment = (assignment: RoleAssignment) => {
    const key = `${assignment.userId}|${assignment.role}|${scopeKey(assignment.scope)}`;
    if (
      assignments.some(
        (existing) => `${existing.userId}|${existing.role}|${scopeKey(existing.scope)}` === key,
      )
    ) {
      throw new ConflictError('The role is already assigned');
    }
    assignments.push(assignment);
    return assignment;
  };

  const createLocalUser = (
    user: { id: string; email: string; displayName: string },
    passwordHash: string,
    membership?: Pick<RoleAssignment, 'role' | 'scope'>,
  ) => {
    if (usersByEmail(user.email).length > 0) {
      throw new ConflictError('A user with this email already exists', {
        reason: 'already_exists',
        details: { field: 'email' },
      });
    }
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
    if (membership) addAssignment({ id: generateId(), userId: created.id, ...membership });
    return created;
  };

  const userRepository: UserRepository = {
    async upsertFromIdentity(identity: AuthenticatedIdentity) {
      const existing = [...users.values()].find(
        (user) => user.issuer === identity.issuer && user.subject === identity.subject,
      );
      if (existing) {
        // Same rules as the PostgreSQL repository (SEC-07): `null` clears, absent keeps.
        if (identity.email !== undefined) existing.email = identity.email;
        if (identity.name !== undefined) existing.displayName = identity.name;
        return existing;
      }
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
      return addAssignment({ id: generateId(), userId, role, scope });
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
      for (const permission of [
        'platform:create-organization',
        'platform:provision-membership',
      ] as const) {
        platformGrants.push({
          userId: record.user.id,
          permission,
          grantedBy: null,
          source: 'setup',
          grantedAt: new Date(),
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
    async reserveLoginAttempt(userId, policy) {
      const account = accounts.get(userId);
      if (!account) return false;
      if (account.lockedUntil !== null && account.lockedUntil > policy.now) return false;
      const expired = account.lockedUntil !== null;
      account.failedLoginCount = expired ? 1 : account.failedLoginCount + 1;
      if (account.failedLoginCount >= policy.maxFailures) {
        account.lockedUntil = new Date(policy.now.getTime() + policy.lockMs);
      } else if (expired) {
        account.lockedUntil = null;
      }
      return true;
    },
    async recordLoginSuccess(userId, keepLockActiveAt) {
      const account = accounts.get(userId);
      const lockedUntil = account?.lockedUntil ?? null;
      const keep =
        keepLockActiveAt !== undefined && lockedUntil !== null && lockedUntil > keepLockActiveAt;
      if (account && !keep) {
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
    async createLocalUser(user, passwordHash, membership) {
      syncOwnerGrants();
      return createLocalUser(user, passwordHash, membership);
    },
    async findUserById(id) {
      return users.get(id) ?? null;
    },
    async findUsersByEmail(email) {
      return usersByEmail(email);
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
      for (const [id, device] of devices) if (device.expiresAt <= now) devices.delete(id);
      return count;
    },
    async createDevice(device, keepPerUser) {
      devices.set(device.id, { ...device });
      const own = [...devices.values()]
        .filter((candidate) => candidate.userId === device.userId)
        .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
      for (const old of own.slice(keepPerUser)) devices.delete(old.id);
    },
    async findDeviceByTokenHash(tokenHash) {
      const device = [...devices.values()].find((candidate) => candidate.tokenHash === tokenHash);
      return device ? { ...device } : null;
    },
    async touchDevice(id, lastUsedAt) {
      const device = devices.get(id);
      if (device) Object.assign(device, { lastUsedAt, failedCount: 0 });
    },
    async reserveDeviceAttempt(id, maxAttempts) {
      const device = devices.get(id);
      if (!device || device.failedCount >= maxAttempts) return null;
      device.failedCount += 1;
      return device.failedCount;
    },
    async deleteDevice(id) {
      devices.delete(id);
    },
    async deleteDevicesForUser(userId) {
      for (const [id, device] of devices) if (device.userId === userId) devices.delete(id);
    },
  };

  const platformGrantRepository: PlatformGrantRepository = {
    async listForUser(userId) {
      return platformGrants
        .filter((grant) => grant.userId === userId)
        .map((grant) => grant.permission)
        .sort();
    },
    async list() {
      return platformGrants.map((grant) => ({ ...grant }));
    },
    async grant({ userId, permission, grantedBy, source }) {
      if (!users.has(userId)) throw new NotFoundError('User', userId);
      if (platformGrants.some((g) => g.userId === userId && g.permission === permission)) return;
      platformGrants.push({ userId, permission, grantedBy, source, grantedAt: new Date() });
    },
    async revoke(userId, permission) {
      const index = platformGrants.findIndex(
        (grant) => grant.userId === userId && grant.permission === permission,
      );
      if (index < 0) return false;
      platformGrants.splice(index, 1);
      return true;
    },
  };

  return {
    users: userRepository,
    roleAssignments,
    platformGrants: platformGrantRepository,
    accounts: accountRepository,
    sessions: sessionRepository,
    /** Raw state for assertions. */
    state: { users, accounts, sessions, devices, assignments, platformGrants },
  };
}
