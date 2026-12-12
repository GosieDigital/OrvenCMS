import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LOCAL_ISSUER,
  type AccountSession,
  type InitialSetupRecord,
  type KnownDevice,
} from '@orven/accounts';
import { ConflictError, generateId } from '@orven/core';
import { sql } from 'kysely';
import {
  SETUP_ADVISORY_LOCK_KEY,
  createPostgresRepositories,
  type PostgresRepositories,
} from '../index.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';

/** Every test gets a fresh database: setup state is global to an installation. */
let database: TestDatabase;
let repos: PostgresRepositories;

beforeEach(async () => {
  database = await createTestDatabase();
  repos = createPostgresRepositories(database.db);
});

afterEach(async () => {
  await database.dispose();
});

const now = () => new Date();

function setupRecord(
  name: string,
  options: { brand?: boolean; location?: boolean; email?: string } = {},
): InitialSetupRecord {
  const userId = generateId();
  const organizationId = generateId();
  const timestamp = now();
  const brand =
    options.brand === false
      ? null
      : {
          id: generateId(),
          organizationId,
          name: `${name} brand`,
          slug: 'brand',
          description: null,
          revision: 1,
          archivedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
  const location =
    brand === null || options.location === false
      ? null
      : {
          id: generateId(),
          organizationId,
          brandId: brand.id,
          name: 'Main',
          slug: 'main',
          timeZone: 'Europe/Vienna',
          address: {
            line1: 'Ring 1',
            line2: null,
            postalCode: '1010',
            city: 'Wien',
            region: null,
            countryCode: 'AT',
          },
          openingHours: [],
          revision: 1,
          archivedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
  return {
    user: { id: userId, email: options.email ?? `${name}@Example.com`, displayName: name },
    passwordHash: `hash-${name}`,
    organization: {
      id: organizationId,
      name,
      slug: name,
      defaultLocale: 'en',
      defaultCurrency: 'EUR',
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    brand,
    location,
    installation: {
      deploymentMode: 'self-hosted',
      settings: { defaultLocale: 'en', timeZone: 'Europe/Vienna', organizationId },
      completedBy: userId,
      completedAt: timestamp,
    },
  };
}

async function count(table: string): Promise<number> {
  const result = await sql<{
    count: number;
  }>`select count(*)::int as count from ${sql.table(table)}`.execute(database.db);
  return result.rows[0]?.count ?? -1;
}

describe('setup', () => {
  it('creates everything in one transaction and only once', async () => {
    expect(await repos.accounts.getInstallation()).toBeNull();
    const record = setupRecord('acme');
    await repos.accounts.completeSetup(record);

    expect(await repos.accounts.getInstallation()).toEqual(record.installation);
    const user = await repos.accounts.findUserById(record.user.id);
    expect(user).toEqual({
      id: record.user.id,
      issuer: LOCAL_ISSUER,
      subject: record.user.id,
      email: 'acme@example.com',
      displayName: 'acme',
    });
    expect(await repos.accounts.findUsersByEmail('ACME@example.COM')).toEqual([user]);
    // ADR 0014: the setup administrator holds both platform grants.
    expect(await repos.platformGrants.listForUser(record.user.id)).toEqual([
      'platform:create-organization',
      'platform:provision-membership',
    ]);
    expect(await repos.accounts.findLocalAccountByEmail('Acme@Example.com')).toEqual({
      userId: record.user.id,
      email: 'acme@example.com',
      displayName: 'acme',
      passwordHash: 'hash-acme',
      failedLoginCount: 0,
      lockedUntil: null,
    });
    expect(await repos.roleAssignments.listForUser(record.user.id)).toEqual([
      expect.objectContaining({
        role: 'owner',
        scope: { level: 'organization', organizationId: record.organization.id },
      }),
    ]);
    expect(await repos.gastronomy.organizations.findById(record.organization.id)).toEqual(
      record.organization,
    );
    expect(
      await repos.gastronomy.brands.findById(record.organization.id, record.brand?.id ?? ''),
    ).toEqual(record.brand);
    expect(
      await repos.gastronomy.locations.findById(record.organization.id, record.location?.id ?? ''),
    ).toEqual(record.location);

    await expect(repos.accounts.completeSetup(setupRecord('again'))).rejects.toMatchObject({
      name: 'ConflictError',
      message: 'OrvenCMS is already set up',
    });
    expect(await count('users')).toBe(1);
    expect(await count('organizations')).toBe(1);
  });

  it('works without brand and location', async () => {
    await repos.accounts.completeSetup(setupRecord('solo', { brand: false }));
    expect(await count('brands')).toBe(0);
    expect(await count('locations')).toBe(0);
    expect(await count('installation')).toBe(1);
  });

  it('rolls everything back when a step fails', async () => {
    const record = setupRecord('broken');
    // The location points to a brand that does not exist: the last insert but one fails.
    const broken: InitialSetupRecord = {
      ...record,
      location: record.location && { ...record.location, brandId: generateId() },
    };
    await expect(repos.accounts.completeSetup(broken)).rejects.toBeInstanceOf(ConflictError);
    expect(await repos.accounts.getInstallation()).toBeNull();
    for (const table of [
      'users',
      'local_accounts',
      'organizations',
      'role_assignments',
      'brands',
      'locations',
    ]) {
      expect(await count(table)).toBe(0);
    }
    // A corrected retry succeeds.
    await repos.accounts.completeSetup(record);
    expect(await count('installation')).toBe(1);
  });

  it('lets exactly one of two concurrent setup requests win', async () => {
    const results = await Promise.allSettled([
      repos.accounts.completeSetup(setupRecord('first')),
      repos.accounts.completeSetup(setupRecord('second')),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ConflictError);
    expect(await count('users')).toBe(1);
    expect(await count('organizations')).toBe(1);
    expect(await count('role_assignments')).toBe(1);
    expect(await count('installation')).toBe(1);
  });

  it('serializes setup requests that wait on the advisory lock together', async () => {
    let pending: Promise<PromiseSettledResult<void>[]> | undefined;
    // Hold the setup lock so both requests are queued before either can run.
    await database.db.transaction().execute(async (trx) => {
      await sql`select pg_advisory_xact_lock(${SETUP_ADVISORY_LOCK_KEY}::bigint)`.execute(trx);
      pending = Promise.allSettled([
        repos.accounts.completeSetup(setupRecord('one', { email: 'same@example.com' })),
        repos.accounts.completeSetup(setupRecord('two', { email: 'other@example.com' })),
      ]);
      await sql`select pg_sleep(0.2)`.execute(trx);
    });
    const results = await (pending ?? Promise.reject(new Error('not started')));
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.reason).toMatchObject({ message: 'OrvenCMS is already set up' });
    expect(await count('users')).toBe(1);
    expect(await count('organizations')).toBe(1);
    expect(await count('local_accounts')).toBe(1);
  });
});

describe('local accounts', () => {
  it('creates local users and rejects duplicate emails', async () => {
    const user = await repos.accounts.createLocalUser(
      { id: generateId(), email: 'Ann@Example.com', displayName: 'Ann' },
      'hash',
    );
    expect(user).toMatchObject({
      issuer: LOCAL_ISSUER,
      subject: user.id,
      email: 'ann@example.com',
    });
    expect(await repos.accounts.findUsersByEmail('ann@EXAMPLE.com')).toEqual([user]);
    expect(await repos.accounts.findUsersByIds([user.id, generateId(), 'bad'])).toEqual([user]);
    expect(await repos.accounts.findUsersByIds([])).toEqual([]);

    await expect(
      repos.accounts.createLocalUser(
        { id: generateId(), email: 'ANN@example.com', displayName: 'Ann 2' },
        'hash',
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    // An existing (e.g. OIDC) user with that email also blocks a local user.
    await repos.users.upsertFromIdentity({
      issuer: 'https://idp.example.com',
      subject: 'bob',
      email: 'Bob@Example.com',
    });
    await expect(
      repos.accounts.createLocalUser(
        { id: generateId(), email: 'bob@example.com', displayName: 'Bob' },
        'hash',
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await count('local_accounts')).toBe(1);
  });

  it('lets only one of two concurrent registrations of one email succeed', async () => {
    const results = await Promise.allSettled(
      ['Race@example.com', 'race@EXAMPLE.com'].map((email) =>
        repos.accounts.createLocalUser({ id: generateId(), email, displayName: 'Race' }, 'hash'),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.reason).toBeInstanceOf(ConflictError);
    expect(await count('users')).toBe(1);
    expect(await count('local_accounts')).toBe(1);
  });

  it('tracks login failures, lockout and password changes', async () => {
    const user = await repos.accounts.createLocalUser(
      { id: generateId(), email: 'lock@example.com', displayName: 'Lock' },
      'old-hash',
    );
    const now = new Date();
    const policy = { now, maxFailures: 2, lockMs: 60_000 };
    const lockedUntil = new Date(now.getTime() + 60_000);
    await repos.accounts.recordLoginFailure(user.id, policy);
    expect(await repos.accounts.findLocalAccountByUserId(user.id)).toMatchObject({
      failedLoginCount: 1,
      lockedUntil: null,
    });
    await repos.accounts.recordLoginFailure(user.id, policy);
    expect(await repos.accounts.findLocalAccountByUserId(user.id)).toMatchObject({
      failedLoginCount: 2,
      lockedUntil,
    });
    // After the lock has expired, the next failure restarts the count and unlocks.
    const later = { ...policy, now: new Date(lockedUntil.getTime() + 1000) };
    await repos.accounts.recordLoginFailure(user.id, later);
    expect(await repos.accounts.findLocalAccountByUserId(user.id)).toMatchObject({
      failedLoginCount: 1,
      lockedUntil: null,
    });
    await repos.accounts.recordLoginSuccess(user.id);
    expect(await repos.accounts.findLocalAccountByUserId(user.id)).toMatchObject({
      failedLoginCount: 0,
      lockedUntil: null,
    });

    // With `keepLockActiveAt`, an active lock and its count stay; an expired one is cleared.
    await repos.accounts.recordLoginFailure(user.id, policy);
    await repos.accounts.recordLoginFailure(user.id, policy);
    await repos.accounts.recordLoginSuccess(user.id, now);
    expect(await repos.accounts.findLocalAccountByUserId(user.id)).toMatchObject({
      failedLoginCount: 2,
      lockedUntil,
    });
    await repos.accounts.recordLoginSuccess(user.id, new Date(lockedUntil.getTime() + 1));
    expect(await repos.accounts.findLocalAccountByUserId(user.id)).toMatchObject({
      failedLoginCount: 0,
      lockedUntil: null,
    });

    // Concurrent failures are counted exactly (no lost updates) and lock once.
    await Promise.all(
      Array.from({ length: 5 }, () =>
        repos.accounts.recordLoginFailure(user.id, { ...policy, maxFailures: 5 }),
      ),
    );
    expect(await repos.accounts.findLocalAccountByUserId(user.id)).toMatchObject({
      failedLoginCount: 5,
      lockedUntil,
    });
    await repos.accounts.setPassword(user.id, 'new-hash');
    expect(await repos.accounts.findLocalAccountByUserId(user.id)).toMatchObject({
      passwordHash: 'new-hash',
      failedLoginCount: 0,
      lockedUntil: null,
    });
    expect(await repos.accounts.findLocalAccountByUserId(generateId())).toBeNull();
    expect(await repos.accounts.findLocalAccountByEmail('missing@example.com')).toBeNull();
    expect(await repos.accounts.findUsersByEmail('missing@example.com')).toEqual([]);
  });
});

describe('sessions', () => {
  async function session(userId: string, overrides: Partial<AccountSession> = {}) {
    const timestamp = now();
    return repos.sessions.create({
      id: generateId(),
      userId,
      tokenHash: `token-${generateId()}`,
      csrfToken: `csrf-${generateId()}`,
      createdAt: timestamp,
      lastSeenAt: timestamp,
      idleExpiresAt: new Date(timestamp.getTime() + 30 * 60_000),
      expiresAt: new Date(timestamp.getTime() + 24 * 60 * 60_000),
      userAgent: 'vitest',
      ...overrides,
    });
  }

  it('creates, finds, touches and deletes sessions', async () => {
    const user = await repos.accounts.createLocalUser(
      { id: generateId(), email: 's@example.com', displayName: 'S' },
      'hash',
    );
    const created = await session(user.id);
    expect(await repos.sessions.findByTokenHash(created.tokenHash)).toEqual(created);
    expect(await repos.sessions.findByTokenHash('unknown')).toBeNull();
    await expect(session(user.id, { tokenHash: created.tokenHash })).rejects.toBeInstanceOf(
      ConflictError,
    );

    const lastSeenAt = new Date(created.lastSeenAt.getTime() + 1000);
    const idleExpiresAt = new Date(created.idleExpiresAt.getTime() + 1000);
    await repos.sessions.touch(created.id, lastSeenAt, idleExpiresAt);
    expect(await repos.sessions.findByTokenHash(created.tokenHash)).toEqual({
      ...created,
      lastSeenAt,
      idleExpiresAt,
    });

    await repos.sessions.delete(created.id);
    expect(await repos.sessions.findByTokenHash(created.tokenHash)).toBeNull();

    const keep = await session(user.id);
    const drop = await session(user.id);
    await repos.sessions.deleteForUser(user.id, keep.id);
    expect(await repos.sessions.findByTokenHash(keep.tokenHash)).not.toBeNull();
    expect(await repos.sessions.findByTokenHash(drop.tokenHash)).toBeNull();
    await repos.sessions.deleteForUser(user.id);
    expect(await count('sessions')).toBe(0);
  });

  it('deletes absolutely and idle-expired sessions', async () => {
    const user = await repos.accounts.createLocalUser(
      { id: generateId(), email: 'e@example.com', displayName: 'E' },
      'hash',
    );
    const reference = new Date(Date.now() + 10_000);
    const past = new Date(reference.getTime() - 1);
    const future = new Date(reference.getTime() + 60_000);
    const active = await session(user.id, { idleExpiresAt: future, expiresAt: future });
    await session(user.id, { idleExpiresAt: future, expiresAt: past });
    await session(user.id, { idleExpiresAt: past, expiresAt: future });
    await session(user.id, { idleExpiresAt: reference, expiresAt: future });

    expect(await repos.sessions.deleteExpired(reference)).toBe(3);
    expect(await repos.sessions.findByTokenHash(active.tokenHash)).toEqual(active);
    expect(await repos.sessions.deleteExpired(reference)).toBe(0);
  });
});

describe('known devices (P3-09)', () => {
  async function user(email: string) {
    return repos.accounts.createLocalUser({ id: generateId(), email, displayName: email }, 'hash');
  }

  function device(userId: string, createdAt: Date, overrides: Partial<KnownDevice> = {}) {
    return {
      id: generateId(),
      userId,
      tokenHash: `device-${generateId()}`,
      failedCount: 0,
      createdAt,
      lastUsedAt: createdAt,
      expiresAt: new Date(createdAt.getTime() + 30 * 24 * 60 * 60_000),
      ...overrides,
    };
  }

  it('creates, finds and touches devices and keeps only the newest per user', async () => {
    const owner = await user('d@example.com');
    const other = await user('o@example.com');
    const base = Date.now();
    const created = [0, 1, 2, 3].map((index) => device(owner.id, new Date(base + index * 1000)));
    for (const entry of created) await repos.sessions.createDevice(entry, 3);
    const foreign = device(other.id, new Date(base));
    await repos.sessions.createDevice(foreign, 3);
    // The oldest of the owner's devices was pruned; the other user is untouched.
    expect(await repos.sessions.findDeviceByTokenHash(created[0]?.tokenHash ?? '')).toBeNull();
    expect(await repos.sessions.findDeviceByTokenHash(created[3]?.tokenHash ?? '')).toEqual(
      created[3],
    );
    expect(await repos.sessions.findDeviceByTokenHash(foreign.tokenHash)).toEqual(foreign);
    expect(await count('known_devices')).toBe(4);
    await expect(
      repos.sessions.createDevice(
        { ...device(owner.id, new Date()), tokenHash: foreign.tokenHash },
        3,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const target = created[3];
    if (!target) throw new Error('device missing');
    expect(await repos.sessions.reserveDeviceAttempt(target.id, 5)).toBe(1);
    const lastUsedAt = new Date(base + 60_000);
    await repos.sessions.touchDevice(target.id, lastUsedAt);
    expect(await repos.sessions.findDeviceByTokenHash(target.tokenHash)).toEqual({
      ...target,
      lastUsedAt,
      failedCount: 0,
    });
  });

  it('grants at most the attempt budget to concurrent reservations of one device', async () => {
    const owner = await user('c@example.com');
    const entry = device(owner.id, new Date());
    await repos.sessions.createDevice(entry, 10);
    const results = await Promise.all(
      Array.from({ length: 12 }, () => repos.sessions.reserveDeviceAttempt(entry.id, 5)),
    );
    expect(results.filter((value) => value !== null).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(await repos.sessions.reserveDeviceAttempt(entry.id, 5)).toBeNull();
    // A success resets the budget; revoking removes the device.
    await repos.sessions.touchDevice(entry.id, new Date());
    expect(await repos.sessions.reserveDeviceAttempt(entry.id, 5)).toBe(1);
    await repos.sessions.deleteDevice(entry.id);
    expect(await repos.sessions.findDeviceByTokenHash(entry.tokenHash)).toBeNull();
    expect(await repos.sessions.reserveDeviceAttempt(entry.id, 5)).toBeNull();
    expect(await repos.sessions.reserveDeviceAttempt('not-a-uuid', 5)).toBeNull();
  });

  it('lets at most maxFailures concurrent login attempts through per lock window (SEC-05)', async () => {
    const owner = await user('burst@example.com');
    const now = new Date();
    const policy = { now, maxFailures: 10, lockMs: 60_000 };
    const results = await Promise.all(
      Array.from({ length: 30 }, () => repos.accounts.reserveLoginAttempt(owner.id, policy)),
    );
    expect(results.filter(Boolean)).toHaveLength(10);
    expect(await repos.accounts.findLocalAccountByUserId(owner.id)).toMatchObject({
      failedLoginCount: 10,
      lockedUntil: new Date(now.getTime() + 60_000),
    });
    // After the lock expires the count restarts; a success resets it.
    const later = { ...policy, now: new Date(now.getTime() + 60_001) };
    expect(await repos.accounts.reserveLoginAttempt(owner.id, later)).toBe(true);
    expect(await repos.accounts.findLocalAccountByUserId(owner.id)).toMatchObject({
      failedLoginCount: 1,
      lockedUntil: null,
    });
    await repos.accounts.recordLoginSuccess(owner.id);
    expect(await repos.accounts.findLocalAccountByUserId(owner.id)).toMatchObject({
      failedLoginCount: 0,
    });
    // Unknown ids change nothing.
    expect(await repos.accounts.reserveLoginAttempt(generateId(), policy)).toBe(false);
    expect(await repos.accounts.reserveLoginAttempt('not-a-uuid', policy)).toBe(false);
  });

  it('deletes devices per user, on expiry and with the user', async () => {
    const owner = await user('x@example.com');
    const other = await user('y@example.com');
    const reference = new Date(Date.now() + 10_000);
    const expired = device(owner.id, new Date(), { expiresAt: reference });
    const active = device(owner.id, new Date());
    const foreign = device(other.id, new Date());
    for (const entry of [expired, active, foreign]) await repos.sessions.createDevice(entry, 10);
    await repos.sessions.deleteExpired(reference);
    expect(await repos.sessions.findDeviceByTokenHash(expired.tokenHash)).toBeNull();
    expect(await repos.sessions.findDeviceByTokenHash(active.tokenHash)).not.toBeNull();
    await repos.sessions.deleteDevicesForUser(owner.id);
    expect(await repos.sessions.findDeviceByTokenHash(active.tokenHash)).toBeNull();
    expect(await repos.sessions.findDeviceByTokenHash(foreign.tokenHash)).not.toBeNull();
    // ON DELETE CASCADE with the user.
    await database.db.deleteFrom('users').where('id', '=', other.id).execute();
    expect(await count('known_devices')).toBe(0);
  });
});
