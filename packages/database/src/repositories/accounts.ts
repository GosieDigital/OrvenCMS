import {
  LOCAL_ISSUER,
  type AccountRepository,
  type AccountSession,
  type Installation,
  type InstallationSettings,
  type LocalAccount,
  type SessionRepository,
} from '@orven/accounts';
import type { OrvenUser } from '@orven/auth';
import { ConflictError, generateId } from '@orven/core';
import { sql } from 'kysely';
import type { OrvenKysely } from '../connection.js';
import { translateDatabaseError } from '../errors.js';
import { locationColumns } from './gastronomy.js';
import { isUuid, uuidsOnly } from './shared.js';

/**
 * Key of the transaction-level advisory lock that serializes the setup wizard
 * ("Orven" + 0x01 as a bigint). Constant across releases: changing it would let
 * two versions run setup concurrently.
 */
export const SETUP_ADVISORY_LOCK_KEY = 0x4f7276656e01;

const EMAIL_TAKEN = 'A user with this email address already exists';

async function withAccountErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const translated = translateDatabaseError(error);
    if (
      translated instanceof ConflictError &&
      translated.details?.constraint === 'local_accounts_email_key'
    ) {
      throw new ConflictError(EMAIL_TAKEN, {
        cause: error,
        reason: 'already_exists',
        details: { field: 'email' },
      });
    }
    throw translated;
  }
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const USER_COLUMNS = ['id', 'issuer', 'subject', 'email', 'displayName'] as const;

/**
 * PostgreSQL implementation of the accounts port: installation state, local
 * (password) accounts and the local users they belong to.
 */
export function createAccountRepository(db: OrvenKysely): AccountRepository {
  const localAccounts = () =>
    db
      .selectFrom('localAccounts')
      .innerJoin('users', 'users.id', 'localAccounts.userId')
      .select([
        'localAccounts.userId',
        'localAccounts.email',
        'users.displayName',
        'localAccounts.passwordHash',
        'localAccounts.failedLoginCount',
        'localAccounts.lockedUntil',
      ]);

  return {
    getInstallation: async (): Promise<Installation | null> => {
      const row = await db.selectFrom('installation').selectAll().executeTakeFirst();
      if (!row) return null;
      return {
        deploymentMode: row.deploymentMode,
        // Written only by completeSetup from a validated InstallationSettings.
        settings: row.settings as unknown as InstallationSettings,
        completedBy: row.completedBy,
        completedAt: row.completedAt,
      };
    },

    hasOrganizations: async () =>
      (await db.selectFrom('organizations').select('id').limit(1).executeTakeFirst()) !== undefined,

    completeSetup: (record) =>
      withAccountErrors(() =>
        db.transaction().execute(async (trx) => {
          // Serializes concurrent setup requests; released at commit/rollback.
          await sql`select pg_advisory_xact_lock(${SETUP_ADVISORY_LOCK_KEY}::bigint)`.execute(trx);
          const existing = await trx.selectFrom('installation').select('id').executeTakeFirst();
          // Organizations without an installation row (an upgraded Phase 1
          // database) also count as set up: setup must never run on live data.
          const anyOrganization = await trx
            .selectFrom('organizations')
            .select('id')
            .limit(1)
            .executeTakeFirst();
          if (existing || anyOrganization) throw new ConflictError('OrvenCMS is already set up');

          const { user, organization, brand, location, installation } = record;
          const email = normalizeEmail(user.email);
          const timestamp = new Date();
          await trx
            .insertInto('users')
            .values({
              id: user.id,
              issuer: LOCAL_ISSUER,
              subject: user.id,
              email,
              displayName: user.displayName,
              createdAt: timestamp,
              updatedAt: timestamp,
            })
            .execute();
          await trx
            .insertInto('localAccounts')
            .values({ userId: user.id, email, passwordHash: record.passwordHash })
            .execute();
          await trx.insertInto('organizations').values(organization).execute();
          await trx
            .insertInto('roleAssignments')
            .values({
              id: generateId(),
              userId: user.id,
              role: 'owner',
              organizationId: organization.id,
              brandId: null,
              locationId: null,
            })
            .execute();
          if (brand !== null) await trx.insertInto('brands').values(brand).execute();
          if (location !== null) {
            await trx.insertInto('locations').values(locationColumns(location)).execute();
          }
          // ADR 0014: the setup administrator is the installation's platform
          // operator; organization roles never imply these grants.
          await trx
            .insertInto('platformGrants')
            .values(
              (['platform:create-organization', 'platform:provision-membership'] as const).map(
                (permission) => ({
                  userId: user.id,
                  permission,
                  grantedBy: null,
                  source: 'setup',
                }),
              ),
            )
            .execute();
          await trx
            .insertInto('installation')
            .values({
              deploymentMode: installation.deploymentMode,
              settings: JSON.stringify(installation.settings),
              completedBy: installation.completedBy,
              completedAt: installation.completedAt,
            })
            .execute();
        }),
      ),

    findLocalAccountByEmail: async (email): Promise<LocalAccount | null> =>
      (await localAccounts()
        .where((eb) => eb(eb.fn('lower', ['localAccounts.email']), '=', normalizeEmail(email)))
        .executeTakeFirst()) ?? null,

    findLocalAccountByUserId: async (userId): Promise<LocalAccount | null> => {
      if (!isUuid(userId)) return null;
      return (
        (await localAccounts().where('localAccounts.userId', '=', userId).executeTakeFirst()) ??
        null
      );
    },

    recordLoginFailure: async (userId, policy) => {
      // One statement, computed from the row's current values, so concurrent
      // failures cannot skip the lock. After an expired lock the count restarts.
      const expired = sql<boolean>`(${sql.ref('lockedUntil')} IS NOT NULL AND ${sql.ref('lockedUntil')} <= ${policy.now})`;
      const failures = sql<number>`(CASE WHEN ${expired} THEN 1 ELSE ${sql.ref('failedLoginCount')} + 1 END)`;
      const lockUntil = new Date(policy.now.getTime() + policy.lockMs);
      await db
        .updateTable('localAccounts')
        .set({
          failedLoginCount: failures,
          lockedUntil: sql<Date | null>`CASE
            WHEN ${failures} >= ${policy.maxFailures} THEN ${lockUntil}::timestamptz
            WHEN ${expired} THEN NULL
            ELSE ${sql.ref('lockedUntil')} END`,
          updatedAt: new Date(),
        })
        .where('userId', '=', userId)
        .execute();
    },

    reserveLoginAttempt: async (userId, policy) => {
      if (!isUuid(userId)) return false;
      // One statement: the row lock serializes concurrent attempts, and each
      // re-checks the lock condition after the previous one committed, so at
      // most `maxFailures` attempts pass per lock window (SEC-05).
      const expired = sql<boolean>`(${sql.ref('lockedUntil')} IS NOT NULL)`;
      const attempts = sql<number>`(CASE WHEN ${expired} THEN 1 ELSE ${sql.ref('failedLoginCount')} + 1 END)`;
      const lockUntil = new Date(policy.now.getTime() + policy.lockMs);
      const row = await db
        .updateTable('localAccounts')
        .set({
          failedLoginCount: attempts,
          lockedUntil: sql<Date | null>`CASE
            WHEN ${attempts} >= ${policy.maxFailures} THEN ${lockUntil}::timestamptz
            ELSE NULL END`,
          updatedAt: new Date(),
        })
        .where('userId', '=', userId)
        .where((eb) => eb.or([eb('lockedUntil', 'is', null), eb('lockedUntil', '<=', policy.now)]))
        .returning('userId')
        .executeTakeFirst();
      return row !== undefined;
    },

    recordLoginSuccess: async (userId, keepLockActiveAt) => {
      let query = db
        .updateTable('localAccounts')
        .set({ failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() })
        .where('userId', '=', userId);
      if (keepLockActiveAt !== undefined) {
        query = query.where((eb) =>
          eb.or([eb('lockedUntil', 'is', null), eb('lockedUntil', '<=', keepLockActiveAt)]),
        );
      }
      await query.execute();
    },

    setPassword: async (userId, passwordHash) => {
      const timestamp = new Date();
      await db
        .updateTable('localAccounts')
        .set({
          passwordHash,
          passwordChangedAt: timestamp,
          failedLoginCount: 0,
          lockedUntil: null,
          updatedAt: timestamp,
        })
        .where('userId', '=', userId)
        .execute();
    },

    createLocalUser: (user, passwordHash, membership): Promise<OrvenUser> =>
      withAccountErrors(() =>
        db.transaction().execute(async (trx) => {
          const email = normalizeEmail(user.email);
          const taken = await trx
            .selectFrom('users')
            .select('id')
            .where((eb) => eb(eb.fn('lower', ['email']), '=', email))
            .executeTakeFirst();
          if (taken) {
            throw new ConflictError(EMAIL_TAKEN, {
              reason: 'already_exists',
              details: { field: 'email' },
            });
          }
          const timestamp = new Date();
          const created = await trx
            .insertInto('users')
            .values({
              id: user.id,
              issuer: LOCAL_ISSUER,
              subject: user.id,
              email,
              displayName: user.displayName,
              createdAt: timestamp,
              updatedAt: timestamp,
            })
            .returning(USER_COLUMNS)
            .executeTakeFirstOrThrow();
          // The unique index on lower(local_accounts.email) closes the race
          // between two concurrent requests for the same address.
          await trx
            .insertInto('localAccounts')
            .values({ userId: user.id, email, passwordHash })
            .execute();
          if (membership !== undefined) {
            const { scope } = membership;
            await trx
              .insertInto('roleAssignments')
              .values({
                id: generateId(),
                userId: user.id,
                role: membership.role,
                organizationId: scope.organizationId,
                brandId: scope.level === 'organization' ? null : scope.brandId,
                locationId: scope.level === 'location' ? scope.locationId : null,
              })
              .execute();
          }
          return created;
        }),
      ),

    findUserById: async (id) => {
      if (!isUuid(id)) return null;
      return (
        (await db
          .selectFrom('users')
          .select(USER_COLUMNS)
          .where('id', '=', id)
          .executeTakeFirst()) ?? null
      );
    },

    findUsersByEmail: (email) =>
      db
        .selectFrom('users')
        .select(USER_COLUMNS)
        .where((eb) => eb(eb.fn('lower', ['email']), '=', normalizeEmail(email)))
        .orderBy('id')
        .execute(),

    findUsersByIds: async (ids) => {
      const validIds = uuidsOnly(ids);
      if (validIds.length === 0) return [];
      return db
        .selectFrom('users')
        .select(USER_COLUMNS)
        .where('id', 'in', validIds)
        .orderBy('id')
        .execute();
    },
  };
}

/** PostgreSQL implementation of server-side sessions (only token hashes are stored). */
export function createSessionRepository(db: OrvenKysely): SessionRepository {
  return {
    create: (session: AccountSession) =>
      withAccountErrors(() =>
        db.insertInto('sessions').values(session).returningAll().executeTakeFirstOrThrow(),
      ),

    findByTokenHash: async (tokenHash) =>
      (await db
        .selectFrom('sessions')
        .selectAll()
        .where('tokenHash', '=', tokenHash)
        .executeTakeFirst()) ?? null,

    touch: async (id, lastSeenAt, idleExpiresAt) => {
      await db
        .updateTable('sessions')
        .set({ lastSeenAt, idleExpiresAt })
        .where('id', '=', id)
        .execute();
    },

    delete: async (id) => {
      if (!isUuid(id)) return;
      await db.deleteFrom('sessions').where('id', '=', id).execute();
    },

    deleteForUser: async (userId, exceptSessionId) => {
      let query = db.deleteFrom('sessions').where('userId', '=', userId);
      if (exceptSessionId !== undefined) query = query.where('id', '<>', exceptSessionId);
      await query.execute();
    },

    deleteExpired: async (now) => {
      const result = await db
        .deleteFrom('sessions')
        .where((eb) => eb.or([eb('expiresAt', '<=', now), eb('idleExpiresAt', '<=', now)]))
        .executeTakeFirst();
      await db.deleteFrom('knownDevices').where('expiresAt', '<=', now).execute();
      return Number(result.numDeletedRows);
    },

    createDevice: (device, keepPerUser) =>
      withAccountErrors(() =>
        db.transaction().execute(async (trx) => {
          await trx.insertInto('knownDevices').values(device).execute();
          // Bound storage per user: drop all but the newest devices.
          await trx
            .deleteFrom('knownDevices')
            .where('userId', '=', device.userId)
            .where(
              'id',
              'not in',
              trx
                .selectFrom('knownDevices')
                .select('id')
                .where('userId', '=', device.userId)
                .orderBy('createdAt', 'desc')
                .orderBy('id', 'desc')
                .limit(keepPerUser),
            )
            .execute();
        }),
      ),

    findDeviceByTokenHash: async (tokenHash) =>
      (await db
        .selectFrom('knownDevices')
        .selectAll()
        .where('tokenHash', '=', tokenHash)
        .executeTakeFirst()) ?? null,

    touchDevice: async (id, lastUsedAt) => {
      if (!isUuid(id)) return;
      await db
        .updateTable('knownDevices')
        .set({ lastUsedAt, failedCount: 0 })
        .where('id', '=', id)
        .execute();
    },

    reserveDeviceAttempt: async (id, maxAttempts) => {
      if (!isUuid(id)) return null;
      // One statement: concurrent attempts cannot exceed `maxAttempts`.
      const row = await db
        .updateTable('knownDevices')
        .set((eb) => ({ failedCount: eb('failedCount', '+', 1) }))
        .where('id', '=', id)
        .where('failedCount', '<', maxAttempts)
        .returning('failedCount')
        .executeTakeFirst();
      return row?.failedCount ?? null;
    },

    deleteDevice: async (id) => {
      if (!isUuid(id)) return;
      await db.deleteFrom('knownDevices').where('id', '=', id).execute();
    },

    deleteDevicesForUser: async (userId) => {
      await db.deleteFrom('knownDevices').where('userId', '=', userId).execute();
    },
  };
}
