import {
  AuthenticationError,
  ConflictError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
  brandScope,
} from '@orven/core';
import { createGastronomyService } from '@orven/gastronomy';
import { createInMemoryGastronomyRepositories } from '@orven/gastronomy/testing';
import { describe, expect, it } from 'vitest';
import {
  createAccountsService,
  DEVICE_POLICY,
  LOCKOUT_POLICY,
  type LoginAttemptLimiter,
  type SetupInput,
} from './service.js';
import { createInMemoryIdentityStore } from './testing/index.js';

const FAST = { logN: 10, blockSize: 8, parallelization: 1, keyLength: 32, saltLength: 16 };
const PASSWORD = 'a long and unique passphrase';

const setupInput: SetupInput = {
  admin: { name: 'Maria Rossi', email: 'Maria@Example.com', password: PASSWORD },
  organization: { name: 'Trattoria Group' },
  brand: { name: 'Trattoria' },
  location: {
    name: 'Berlin Mitte',
    address: { line1: 'Torstraße 1', postalCode: '10119', city: 'Berlin', countryCode: 'DE' },
  },
  defaultLocale: 'de',
  timeZone: 'Europe/Berlin',
};

function setup(
  options: {
    mode?: 'self-hosted' | 'cloud';
    setupToken?: string;
    requireSetupToken?: boolean;
    now?: () => Date;
  } = {},
) {
  const gastronomyRepositories = createInMemoryGastronomyRepositories();
  const identity = createInMemoryIdentityStore(gastronomyRepositories);
  const gastronomy = createGastronomyService({ repositories: gastronomyRepositories });
  const accounts = createAccountsService({
    deploymentMode: options.mode ?? 'self-hosted',
    accounts: identity.accounts,
    sessions: identity.sessions,
    roleAssignments: identity.roleAssignments,
    platformGrants: identity.platformGrants,
    passwordParameters: FAST,
    setupToken: options.setupToken,
    ...(options.requireSetupToken !== undefined && {
      requireSetupToken: options.requireSetupToken,
    }),
    ...(options.now && { clock: options.now }),
  });
  const actorFor = async (userId: string) => ({
    userId,
    assignments: await identity.roleAssignments.listForUser(userId),
    platformPermissions: await identity.platformGrants.listForUser(userId),
  });
  const tenantFor = async (userId: string, organizationId: string) =>
    gastronomy.tenancy.resolve(await actorFor(userId), organizationId, {
      auth: { method: 'session' },
    });
  return { accounts, identity, gastronomy, tenantFor, actorFor, gastronomyRepositories };
}

describe('setup wizard', () => {
  it('creates admin, organization, brand and location once', async () => {
    const { accounts, identity } = setup();
    expect(await accounts.setup.status()).toMatchObject({ installed: false, setupAvailable: true });
    const result = await accounts.setup.complete(setupInput);
    expect(result.organization.slug).toBe('trattoria-group');
    expect(result.location?.brandId).toBe(result.brand?.id);
    // Email normalized, password hashed (never stored in clear text).
    const account = [...identity.state.accounts.values()][0];
    expect(account?.email).toBe('maria@example.com');
    expect(account?.passwordHash).not.toContain(PASSWORD);
    expect(await accounts.setup.status()).toMatchObject({ installed: true, setupAvailable: false });
    await expect(accounts.setup.complete(setupInput)).rejects.toThrow(ConflictError);
  });

  it('stays closed when organizations already exist (upgraded data)', async () => {
    const { accounts, gastronomy } = setup();
    // e.g. a Phase 1 database: organizations and users, but no installation row.
    await gastronomy.organizations.create(
      {
        userId: 'legacy-owner',
        assignments: [],
        platformPermissions: ['platform:create-organization'],
      },
      { name: 'Legacy Group' },
    );
    expect(await accounts.setup.status()).toMatchObject({ installed: true, setupAvailable: false });
    await expect(accounts.setup.complete(setupInput)).rejects.toThrow(ConflictError);
  });

  it('refuses to run without a setup token when one is required (production)', async () => {
    const { accounts } = setup({ requireSetupToken: true });
    expect(await accounts.setup.status()).toMatchObject({
      setupAvailable: true,
      requiresSetupToken: true,
    });
    await expect(accounts.setup.complete(setupInput)).rejects.toThrow(InvalidStateError);
    const configured = setup({ requireSetupToken: true, setupToken: 'a-long-setup-token-123' });
    await expect(
      configured.accounts.setup.complete(setupInput, { setupToken: 'a-long-setup-token-123' }),
    ).resolves.toMatchObject({ organization: { slug: 'trattoria-group' } });
  });

  it('serializes concurrent setup attempts', async () => {
    const { accounts, identity } = setup();
    const results = await Promise.allSettled([
      accounts.setup.complete(setupInput),
      accounts.setup.complete({
        ...setupInput,
        admin: { ...setupInput.admin, email: 'other@example.com' },
      }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(identity.state.users.size).toBe(1);
  });

  it('validates input, password strength and the optional setup token', async () => {
    const { accounts } = setup({ setupToken: 'setup-token-from-the-operator' });
    await expect(accounts.setup.complete(setupInput)).rejects.toThrow(AuthenticationError);
    await expect(
      accounts.setup.complete(
        { ...setupInput, admin: { ...setupInput.admin, password: 'short' } },
        { setupToken: 'setup-token-from-the-operator' },
      ),
    ).rejects.toThrow(ValidationError);
    await expect(
      accounts.setup.complete(
        { ...setupInput, timeZone: 'Mars/Olympus' },
        { setupToken: 'setup-token-from-the-operator' },
      ),
    ).rejects.toThrow(ValidationError);
  });

  it('is not available in cloud mode', async () => {
    const { accounts } = setup({ mode: 'cloud' });
    expect(await accounts.setup.status()).toMatchObject({
      setupAvailable: false,
      passwordLogin: false,
    });
    await expect(accounts.setup.complete(setupInput)).rejects.toThrow(InvalidStateError);
    await expect(accounts.sessions.login({ email: 'a@b.de', password: PASSWORD })).rejects.toThrow(
      InvalidStateError,
    );
  });
});

describe('sessions', () => {
  it('logs in, authenticates the token, and logs out', async () => {
    const { accounts, identity } = setup();
    await accounts.setup.complete(setupInput);
    const login = await accounts.sessions.login({ email: 'MARIA@example.com', password: PASSWORD });
    // Only the token hash is stored.
    expect([...identity.state.sessions.values()][0]?.tokenHash).not.toBe(login.token);
    const authenticated = await accounts.sessions.authenticate(login.token);
    expect(authenticated.user.email).toBe('maria@example.com');
    await accounts.sessions.end(authenticated.session.id);
    await expect(accounts.sessions.authenticate(login.token)).rejects.toThrow(AuthenticationError);
  });

  it('uses the same error for unknown users and wrong passwords and locks after repeated failures', async () => {
    const { accounts } = setup();
    await accounts.setup.complete(setupInput);
    const unknown = accounts.sessions.login({ email: 'nobody@example.com', password: PASSWORD });
    await expect(unknown).rejects.toThrow('Invalid email or password');
    for (let attempt = 0; attempt < LOCKOUT_POLICY.maxFailures; attempt += 1) {
      await expect(
        accounts.sessions.login({ email: 'maria@example.com', password: 'wrong password!!' }),
      ).rejects.toThrow('Invalid email or password');
    }
    // Locked: even the right password fails until the lock expires.
    await expect(
      accounts.sessions.login({ email: 'maria@example.com', password: PASSWORD }),
    ).rejects.toThrow(AuthenticationError);
  });

  it('restarts the failure count once a lock has expired', async () => {
    let now = new Date('2026-12-01T10:00:00Z');
    const { accounts, identity } = setup({ now: () => now });
    await accounts.setup.complete(setupInput);
    const wrong = () =>
      accounts.sessions.login({ email: 'maria@example.com', password: 'wrong password!!' });
    for (let attempt = 0; attempt < LOCKOUT_POLICY.maxFailures; attempt += 1) {
      await expect(wrong()).rejects.toThrow(AuthenticationError);
    }
    now = new Date(now.getTime() + LOCKOUT_POLICY.lockMs + 1000);
    // One more failure after the lock expired does not lock the account again…
    await expect(wrong()).rejects.toThrow(AuthenticationError);
    const account = [...identity.state.accounts.values()][0];
    expect(account).toMatchObject({ failedLoginCount: 1, lockedUntil: null });
    // …so the owner can still sign in with the right password.
    await expect(
      accounts.sessions.login({ email: 'maria@example.com', password: PASSWORD }),
    ).resolves.toBeDefined();
  });

  it('expires sessions after the idle and absolute timeouts', async () => {
    let now = new Date('2026-12-01T10:00:00Z');
    const { accounts } = setup({ now: () => now });
    await accounts.setup.complete(setupInput);
    const login = await accounts.sessions.login({ email: 'maria@example.com', password: PASSWORD });
    now = new Date('2026-12-01T13:00:00Z'); // 3h idle > 2h idle timeout
    await expect(accounts.sessions.authenticate(login.token)).rejects.toThrow(AuthenticationError);
  });

  it('changes the password and signs out other sessions', async () => {
    const { accounts } = setup();
    await accounts.setup.complete(setupInput);
    const first = await accounts.sessions.login({ email: 'maria@example.com', password: PASSWORD });
    const second = await accounts.sessions.login({
      email: 'maria@example.com',
      password: PASSWORD,
    });
    const current = await accounts.sessions.authenticate(first.token);
    await accounts.sessions.changePassword(current, {
      currentPassword: PASSWORD,
      newPassword: 'another long passphrase 2027',
    });
    await expect(accounts.sessions.authenticate(second.token)).rejects.toThrow(AuthenticationError);
    await expect(accounts.sessions.authenticate(first.token)).resolves.toBeDefined();
  });
});

describe('known devices (P3-09, SEC-05, SEC-10)', () => {
  const WRONG = 'wrong password!!';
  const maria = (password = PASSWORD) => ({ email: 'maria@example.com', password });

  /** Mirrors the HTTP limiter: counts on reserve, refunds on release. */
  function countingLimiter(limit = Number.POSITIVE_INFINITY) {
    const state = { reserved: 0, released: 0, used: 0 };
    const limiter: LoginAttemptLimiter = {
      reserve() {
        if (state.used >= limit) throw new Error('rate limited');
        state.reserved += 1;
        state.used += 1;
      },
      release() {
        state.released += 1;
        state.used -= 1;
      },
    };
    return { state, limiter };
  }

  async function installed(now?: () => Date) {
    const context = setup(now ? { now } : {});
    await context.accounts.setup.complete(setupInput);
    const first = await context.accounts.sessions.login(maria());
    return { ...context, device: first.device };
  }

  it('issues a device token on sign-in and stores only its hash', async () => {
    const { identity, device } = await installed();
    expect(device.token.length).toBeGreaterThanOrEqual(20);
    const stored = [...identity.state.devices.values()];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).not.toBe(device.token);
    expect(JSON.stringify(stored)).not.toContain(device.token);
  });

  it('lets the owner in from a known device while the account is locked for everyone else', async () => {
    const { accounts, device } = await installed();
    for (let attempt = 0; attempt < LOCKOUT_POLICY.maxFailures; attempt += 1) {
      await expect(accounts.sessions.login(maria(WRONG))).rejects.toThrow(AuthenticationError);
    }
    // Untrusted clients stay locked, even with the right password.
    await expect(accounts.sessions.login(maria())).rejects.toThrow(AuthenticationError);
    await expect(
      accounts.sessions.login(maria(), { deviceToken: 'not-a-known-device-token-at-all' }),
    ).rejects.toThrow(AuthenticationError);
    // The known device is exempt and keeps its token.
    const login = await accounts.sessions.login(maria(), { deviceToken: device.token });
    expect(login.device.token).toBe(device.token);
  });

  it('does not clear an active lock when the owner signs in from a known device', async () => {
    const { accounts, identity, device } = await installed();
    for (let attempt = 0; attempt < LOCKOUT_POLICY.maxFailures + 2; attempt += 1) {
      await expect(accounts.sessions.login(maria(WRONG))).rejects.toThrow(AuthenticationError);
    }
    const lockedUntil = [...identity.state.accounts.values()][0]?.lockedUntil;
    expect(lockedUntil).not.toBeNull();
    await expect(
      accounts.sessions.login(maria(), { deviceToken: device.token }),
    ).resolves.toBeDefined();
    // The lock and the count stay for everyone else.
    expect([...identity.state.accounts.values()][0]).toMatchObject({
      lockedUntil,
      failedLoginCount: LOCKOUT_POLICY.maxFailures,
    });
    await expect(accounts.sessions.login(maria())).rejects.toThrow(AuthenticationError);
  });

  it('keeps a lock that a concurrent burst sets while a known device signs in', async () => {
    const { accounts, identity, device } = await installed();
    const reserve = identity.sessions.reserveDeviceAttempt.bind(identity.sessions);
    const lockedUntil = new Date(Date.now() + 60_000);
    identity.sessions.reserveDeviceAttempt = async (...args: Parameters<typeof reserve>) => {
      const result = await reserve(...args);
      // Other clients lock the account after this request has read it.
      for (const account of identity.state.accounts.values()) {
        account.failedLoginCount = LOCKOUT_POLICY.maxFailures;
        account.lockedUntil = lockedUntil;
      }
      return result;
    };
    await expect(
      accounts.sessions.login(maria(), { deviceToken: device.token }),
    ).resolves.toBeDefined();
    expect([...identity.state.accounts.values()][0]).toMatchObject({
      lockedUntil,
      failedLoginCount: LOCKOUT_POLICY.maxFailures,
    });
  });

  it('still unlocks when the attempt that reached the limit had the right password', async () => {
    const { accounts, identity } = await installed();
    for (let attempt = 1; attempt < LOCKOUT_POLICY.maxFailures; attempt += 1) {
      await expect(accounts.sessions.login(maria(WRONG))).rejects.toThrow(AuthenticationError);
    }
    // This attempt's reservation sets the lock; its correct password lifts it again.
    await expect(accounts.sessions.login(maria())).resolves.toBeDefined();
    expect([...identity.state.accounts.values()][0]).toMatchObject({
      failedLoginCount: 0,
      lockedUntil: null,
    });
  });

  it('never exempts another account: a device belongs to one user', async () => {
    const context = setup();
    const result = await context.accounts.setup.complete(setupInput);
    const { accounts } = context;
    const { device } = await accounts.sessions.login(maria());
    const owner = await context.tenantFor(result.userId, result.organization.id);
    await accounts.members.add(
      owner,
      {
        email: 'luca@example.com',
        role: 'editor',
        brandId: result.brand?.id,
        displayName: 'Luca',
        password: 'Ravioli on Thursday at seven, please',
      },
      () => Promise.resolve(),
    );
    const luca = (password: string) => ({ email: 'luca@example.com', password });
    for (let attempt = 0; attempt < LOCKOUT_POLICY.maxFailures; attempt += 1) {
      await expect(accounts.sessions.login(luca(WRONG))).rejects.toThrow(AuthenticationError);
    }
    // Maria's device does not unlock Luca's account.
    await expect(
      accounts.sessions.login(luca('Ravioli on Thursday at seven, please'), {
        deviceToken: device.token,
      }),
    ).rejects.toThrow(AuthenticationError);
  });

  it('revokes a device after repeated wrong passwords from it', async () => {
    const { accounts, identity, device } = await installed();
    for (let attempt = 0; attempt < DEVICE_POLICY.maxFailures; attempt += 1) {
      await expect(
        accounts.sessions.login(maria(WRONG), { deviceToken: device.token }),
      ).rejects.toThrow(AuthenticationError);
    }
    expect(identity.state.devices.size).toBe(0);
    // A later sign-in from that browser is untrusted and gets a new token.
    const login = await accounts.sessions.login(maria(), { deviceToken: device.token });
    expect(login.device.token).not.toBe(device.token);
  });

  it('resets the device failure count on success', async () => {
    const { accounts, identity, device } = await installed();
    for (let attempt = 0; attempt < DEVICE_POLICY.maxFailures - 1; attempt += 1) {
      await expect(
        accounts.sessions.login(maria(WRONG), { deviceToken: device.token }),
      ).rejects.toThrow(AuthenticationError);
    }
    await accounts.sessions.login(maria(), { deviceToken: device.token });
    expect([...identity.state.devices.values()][0]?.failedCount).toBe(0);
  });

  it('does not trust an expired device', async () => {
    let now = new Date('2026-12-01T10:00:00Z');
    const { accounts, device } = await installed(() => now);
    now = new Date(now.getTime() + DEVICE_POLICY.ttlMs + 1000);
    for (let attempt = 0; attempt < LOCKOUT_POLICY.maxFailures; attempt += 1) {
      await expect(accounts.sessions.login(maria(WRONG))).rejects.toThrow(AuthenticationError);
    }
    await expect(accounts.sessions.login(maria(), { deviceToken: device.token })).rejects.toThrow(
      AuthenticationError,
    );
  });

  it('keeps at most the newest devices per user', async () => {
    const { accounts, identity } = await installed();
    for (let index = 0; index < DEVICE_POLICY.keepPerUser + 3; index += 1) {
      await accounts.sessions.login(maria());
    }
    expect(identity.state.devices.size).toBe(DEVICE_POLICY.keepPerUser);
  });

  it('revokes all devices on password change and on operator reset', async () => {
    const { accounts, identity, device } = await installed();
    const current = await accounts.sessions.authenticate(
      (await accounts.sessions.login(maria(), { deviceToken: device.token })).token,
    );
    await accounts.sessions.changePassword(current, {
      currentPassword: PASSWORD,
      newPassword: 'another long passphrase 2027',
    });
    expect(identity.state.devices.size).toBe(0);
    await accounts.sessions.login(maria('another long passphrase 2027'));
    expect(identity.state.devices.size).toBe(1);
    await accounts.recovery.resetPassword('maria@example.com', 'a third long passphrase 2028');
    expect(identity.state.devices.size).toBe(0);
  });

  it('reserves the client budget only for untrusted attempts and refunds successes', async () => {
    const { accounts, device } = await installed();
    const { state, limiter } = countingLimiter();
    await accounts.sessions.login(maria(), { limiter });
    expect(state).toEqual({ reserved: 1, released: 1, used: 0 });
    await expect(accounts.sessions.login(maria(WRONG), { limiter })).rejects.toThrow();
    await expect(
      accounts.sessions.login({ email: 'nobody@example.com', password: WRONG }, { limiter }),
    ).rejects.toThrow();
    expect(state).toEqual({ reserved: 3, released: 1, used: 2 });
    // A known device skips the limiter entirely, failures included.
    await expect(
      accounts.sessions.login(maria(WRONG), { deviceToken: device.token, limiter }),
    ).rejects.toThrow(AuthenticationError);
    await accounts.sessions.login(maria(), { deviceToken: device.token, limiter });
    expect(state).toEqual({ reserved: 3, released: 1, used: 2 });
  });

  it('bounds a concurrent burst by the account lock, not by the attacker’s concurrency', async () => {
    const { accounts, identity } = await installed();
    let verified = 0;
    const original = identity.accounts.reserveLoginAttempt.bind(identity.accounts);
    identity.accounts.reserveLoginAttempt = async (userId, policy) => {
      const allowed = await original(userId, policy);
      if (allowed) verified += 1;
      return allowed;
    };
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, () => accounts.sessions.login(maria(WRONG))),
    );
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    // Only `maxFailures` attempts got past the reservation; the account is locked.
    expect(verified).toBe(LOCKOUT_POLICY.maxFailures);
    await expect(accounts.sessions.login(maria())).rejects.toThrow(AuthenticationError);
  });

  it('bounds a concurrent burst through one device to its attempt budget', async () => {
    const { accounts, identity, device } = await installed();
    let trusted = 0;
    const original = identity.sessions.reserveDeviceAttempt.bind(identity.sessions);
    identity.sessions.reserveDeviceAttempt = async (id, max) => {
      const attempts = await original(id, max);
      if (attempts !== null) trusted += 1;
      return attempts;
    };
    const { state, limiter } = countingLimiter(3);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        accounts.sessions.login(maria(WRONG), { deviceToken: device.token, limiter }),
      ),
    );
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(trusted).toBe(DEVICE_POLICY.maxFailures);
    // The rest were treated as untrusted and hit the client budget.
    expect(state.reserved).toBe(3);
    expect(identity.state.devices.size).toBe(0);
  });

  it('refuses untrusted clients over the limit before checking the password', async () => {
    const { accounts, identity, device } = await installed();
    const { limiter } = countingLimiter(0);
    await expect(accounts.sessions.login(maria(), { limiter })).rejects.toThrow('rate limited');
    // Not counted as an account failure, and the known device still works.
    expect([...identity.state.accounts.values()][0]?.failedLoginCount).toBe(0);
    await expect(
      accounts.sessions.login(maria(), { deviceToken: device.token, limiter }),
    ).resolves.toBeDefined();
  });

  it('writes the same failure bookkeeping for unknown, known and locked addresses (SEC-10)', async () => {
    const { accounts, identity } = await installed();
    const calls: string[] = [];
    const original = identity.accounts.reserveLoginAttempt.bind(identity.accounts);
    identity.accounts.reserveLoginAttempt = async (userId, policy) => {
      calls.push(userId);
      return original(userId, policy);
    };
    await expect(
      accounts.sessions.login({ email: 'nobody@example.com', password: WRONG }),
    ).rejects.toThrow('Invalid email or password');
    await expect(accounts.sessions.login(maria(WRONG))).rejects.toThrow(
      'Invalid email or password',
    );
    expect(calls).toHaveLength(2);
    // The unknown address wrote against an id that matches no account.
    expect(identity.state.users.has(calls[0] ?? '')).toBe(false);
    for (let attempt = 1; attempt < LOCKOUT_POLICY.maxFailures; attempt += 1) {
      await expect(accounts.sessions.login(maria(WRONG))).rejects.toThrow(AuthenticationError);
    }
    // Locked: the same single write is attempted.
    calls.length = 0;
    await expect(accounts.sessions.login(maria())).rejects.toThrow('Invalid email or password');
    expect(calls).toHaveLength(1);
  });
});

describe('members and escalation guard', () => {
  async function installed() {
    const context = setup();
    const result = await context.accounts.setup.complete(setupInput);
    const owner = await context.tenantFor(result.userId, result.organization.id);
    return { ...context, result, owner };
  }

  it('lets an owner add members (creating local accounts) and lists them', async () => {
    const { accounts, owner, result } = await installed();
    const editor = await accounts.members.add(
      owner,
      {
        email: 'luca@example.com',
        role: 'editor',
        brandId: result.brand?.id,
        displayName: 'Luca',
        password: PASSWORD + '!',
      },
      () => Promise.resolve(),
    );
    expect(editor.scope).toEqual(brandScope(result.organization.id, result.brand?.id ?? ''));
    const members = await accounts.members.list(owner);
    expect(members.map((member) => member.role).sort()).toEqual(['editor', 'owner']);
    await expect(
      accounts.members.add(
        owner,
        { email: 'luca@example.com', role: 'editor', brandId: result.brand?.id },
        () => Promise.resolve(),
      ),
    ).rejects.toThrow(ConflictError);
  });

  it('shows scoped member managers only the members they manage (ADM-01)', async () => {
    const { accounts, owner, result, tenantFor } = await installed();
    const brandId = result.brand?.id ?? '';
    const otherBrandId = '0193a0a0-0000-7000-8000-000000000001';
    const otherLocationId = '0193a0a0-0000-7000-8000-000000000002';
    const ownLocationId = '0193a0a0-0000-7000-8000-000000000003';
    const add = (email: string, role: string, scope: { brandId?: string; locationId?: string }) =>
      accounts.members.add(
        owner,
        { email, role, ...scope, displayName: 'Member', password: PASSWORD + '#' },
        () => Promise.resolve(),
      );
    const manager = await add('manager@example.com', 'manager', { brandId });
    await add('editor@example.com', 'editor', { brandId });
    await add('cook@example.com', 'viewer', { brandId, locationId: ownLocationId });
    await add('other@example.com', 'manager', { brandId: otherBrandId });
    await add('far@example.com', 'editor', {
      brandId: otherBrandId,
      locationId: otherLocationId,
    });
    const viewer = await add('viewer@example.com', 'viewer', { brandId });

    const managerTenant = await tenantFor(manager.userId, result.organization.id);
    const visible = await accounts.members.list(managerTenant);
    expect(visible.map((member) => member.email).sort()).toEqual([
      'cook@example.com',
      'editor@example.com',
      'manager@example.com',
      'viewer@example.com',
    ]);
    // The organization owner and the other brand stay hidden.
    expect(visible.some((member) => member.role === 'owner')).toBe(false);

    // Without member:manage anywhere, the list stays organization-wide only.
    const viewerTenant = await tenantFor(viewer.userId, result.organization.id);
    await expect(accounts.members.list(viewerTenant)).rejects.toThrow(ForbiddenError);

    // Organization-wide readers still see everyone.
    expect(await accounts.members.list(owner)).toHaveLength(7);
  });

  it('prevents privilege escalation', async () => {
    const { accounts, owner, result, tenantFor } = await installed();
    const admin = await accounts.members.add(
      owner,
      { email: 'admin@example.com', role: 'admin', displayName: 'Admin', password: PASSWORD + '1' },
      () => Promise.resolve(),
    );
    const adminTenant = await tenantFor(admin.userId, result.organization.id);
    // Admins cannot create owners (owner grants organization:delete, which admins lack).
    await expect(
      accounts.members.add(
        adminTenant,
        { email: 'x@example.com', role: 'owner', password: PASSWORD + '2', displayName: 'X' },
        () => Promise.resolve(),
      ),
    ).rejects.toThrow(ForbiddenError);

    const manager = await accounts.members.add(
      owner,
      {
        email: 'manager@example.com',
        role: 'manager',
        brandId: result.brand?.id,
        displayName: 'M',
        password: PASSWORD + '3',
      },
      () => Promise.resolve(),
    );
    const managerTenant = await tenantFor(manager.userId, result.organization.id);
    // Brand managers cannot grant organization-wide roles…
    await expect(
      accounts.members.add(
        managerTenant,
        { email: 'y@example.com', role: 'viewer', password: PASSWORD + '4', displayName: 'Y' },
        () => Promise.resolve(),
      ),
    ).rejects.toThrow(ForbiddenError);
    // …cannot create accounts (whoever creates one knows its password)…
    await expect(
      accounts.members.add(
        managerTenant,
        {
          email: 'z@example.com',
          role: 'editor',
          brandId: result.brand?.id,
          password: PASSWORD + '5',
          displayName: 'Z',
        },
        () => Promise.resolve(),
      ),
    ).rejects.toThrow(ForbiddenError);
    // …but can give existing members of the organization editor rights in their brand.
    await accounts.members.add(
      owner,
      {
        email: 'z@example.com',
        role: 'viewer',
        brandId: result.brand?.id,
        password: PASSWORD + '5',
        displayName: 'Z',
      },
      () => Promise.resolve(),
    );
    await expect(
      accounts.members.add(
        managerTenant,
        { email: 'z@example.com', role: 'editor', brandId: result.brand?.id },
        () => Promise.resolve(),
      ),
    ).resolves.toMatchObject({ role: 'editor' });
    // …and cannot revoke the owner.
    const ownerAssignment = (await accounts.members.list(owner)).find(
      (member) => member.role === 'owner',
    );
    await expect(accounts.members.revoke(managerTenant, ownerAssignment?.id ?? '')).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('never removes the last owner', async () => {
    const { accounts, owner } = await installed();
    const ownerAssignment = (await accounts.members.list(owner)).find(
      (member) => member.role === 'owner',
    );
    await expect(accounts.members.revoke(owner, ownerAssignment?.id ?? '')).rejects.toThrow(
      ConflictError,
    );
    await expect(
      accounts.members.revoke(owner, '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f'),
    ).rejects.toThrow(NotFoundError);
  });
});

describe('recovery', () => {
  it('resets a password without reopening setup and ends all sessions', async () => {
    const { accounts } = setup();
    await accounts.setup.complete(setupInput);
    const login = await accounts.sessions.login({ email: 'maria@example.com', password: PASSWORD });
    await accounts.recovery.resetPassword('maria@example.com', 'recovered passphrase 2026');
    await expect(accounts.sessions.authenticate(login.token)).rejects.toThrow(AuthenticationError);
    await expect(
      accounts.sessions.login({
        email: 'maria@example.com',
        password: 'recovered passphrase 2026',
      }),
    ).resolves.toBeDefined();
    expect((await accounts.setup.status()).setupAvailable).toBe(false);
  });
});

/**
 * SEC-01 (cross-tenant account takeover) regression tests at the use-case
 * level. The HTTP, CLI and PostgreSQL paths are covered by
 * tests/integration/src/account-takeover.test.ts.
 */
describe('SEC-01: membership never follows an email address', () => {
  const noVerify = () => Promise.resolve();

  async function twoOrganizations() {
    const context = setup();
    const { accounts, gastronomy, identity, tenantFor, actorFor } = context;
    // Victim organization: the setup administrator (a platform operator) and an
    // admin without any platform grant.
    const victim = await accounts.setup.complete(setupInput);
    const victimOwner = await tenantFor(victim.userId, victim.organization.id);
    const boss = await accounts.members.add(
      victimOwner,
      { email: 'boss@victim.test', role: 'admin', displayName: 'B', password: PASSWORD + 'b' },
      noVerify,
    );
    const victimAdmin = await tenantFor(boss.userId, victim.organization.id);
    // Attacker organization: founded by another operator who may only create
    // organizations, administered by Mallory.
    const operator = await identity.users.upsertFromIdentity({ issuer: 'idp', subject: 'op' });
    await accounts.recovery.grantPlatform(operator.id, 'platform:create-organization');
    const attackerOrg = await gastronomy.organizations.create(await actorFor(operator.id), {
      name: 'Mallory Ltd',
    });
    const operatorTenant = await tenantFor(operator.id, attackerOrg.id);
    const mallory = await accounts.members.add(
      operatorTenant,
      { email: 'mallory@evil.test', role: 'admin', displayName: 'M', password: PASSWORD + 'm' },
      noVerify,
    );
    const malloryAdmin = await tenantFor(mallory.userId, attackerOrg.id);
    return {
      ...context,
      victim,
      victimOwner,
      victimAdmin,
      boss,
      attackerOrg,
      mallory,
      malloryAdmin,
    };
  }

  it('an account squatting the victim’s unverified address never joins the victim organization', async () => {
    const { accounts, victimAdmin, malloryAdmin } = await twoOrganizations();
    // Mallory creates a local account for an address she does not own, with a password she knows.
    const squatted = await accounts.members.add(
      malloryAdmin,
      { email: 'ceo@victim.test', role: 'viewer', displayName: 'CEO', password: PASSWORD + 'c' },
      noVerify,
    );
    // The victim's owner adds "ceo@victim.test": no account is linked by address.
    await expect(
      accounts.members.add(victimAdmin, { email: 'ceo@victim.test', role: 'admin' }, noVerify),
    ).rejects.toThrow(NotFoundError);
    // A new local account for that address is a conflict, never a link.
    await expect(
      accounts.members.add(
        victimAdmin,
        { email: 'ceo@victim.test', role: 'admin', displayName: 'CEO', password: PASSWORD + 'v' },
        noVerify,
      ),
    ).rejects.toThrow(ConflictError);
    expect(
      (await accounts.members.list(victimAdmin)).some((m) => m.userId === squatted.userId),
    ).toBe(false);
  });

  it('answers the same for unknown addresses, foreign accounts and forged user ids', async () => {
    const { accounts, victimAdmin, mallory } = await twoOrganizations();
    const attempts = [
      { email: 'nobody@nowhere.test', role: 'viewer' },
      { email: 'mallory@evil.test', role: 'viewer' },
      { userId: mallory.userId, role: 'viewer' },
      { userId: '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f', role: 'viewer' },
    ];
    const messages = new Set<string>();
    for (const attempt of attempts) {
      const error = await accounts.members.add(victimAdmin, attempt, noVerify).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error, JSON.stringify(attempt)).toBeInstanceOf(NotFoundError);
      messages.add(
        JSON.stringify([(error as NotFoundError).message, (error as NotFoundError).details]),
      );
    }
    // Indistinguishable: no account-existence oracle.
    expect(messages.size).toBe(1);
  });

  it('does not let an admin pull an existing account of another organization into theirs', async () => {
    // The original chain: Mallory adds Bob (an owner elsewhere) without his consent.
    const { accounts, malloryAdmin, victim, boss } = await twoOrganizations();
    for (const email of ['maria@example.com', 'boss@victim.test']) {
      await expect(
        accounts.members.add(malloryAdmin, { email, role: 'viewer' }, noVerify),
      ).rejects.toThrow(NotFoundError);
    }
    await expect(
      accounts.members.add(malloryAdmin, { userId: boss.userId, role: 'viewer' }, noVerify),
    ).rejects.toThrow(NotFoundError);
    await expect(
      accounts.members.add(malloryAdmin, { userId: victim.userId, role: 'viewer' }, noVerify),
    ).rejects.toThrow(NotFoundError);
  });

  it('organization roles never imply platform provisioning or organization creation', async () => {
    const { accounts, gastronomy, actorFor, malloryAdmin, mallory, victim } =
      await twoOrganizations();
    // Owner/admin of an organization, but no platform grant.
    await expect(
      gastronomy.organizations.create(await actorFor(mallory.userId), { name: 'Another' }),
    ).rejects.toThrow(ForbiddenError);
    expect(malloryAdmin.platformPermissions.size).toBe(0);
    await expect(
      accounts.members.add(malloryAdmin, { userId: victim.userId, role: 'viewer' }, noVerify),
    ).rejects.toThrow(NotFoundError);
  });

  it('existing members get further roles by email or user id', async () => {
    const { accounts, victimOwner, victim } = await twoOrganizations();
    const luca = await accounts.members.add(
      victimOwner,
      { email: 'luca@example.com', role: 'viewer', displayName: 'Luca', password: PASSWORD + 'l' },
      noVerify,
    );
    await expect(
      accounts.members.add(victimOwner, { email: 'LUCA@example.com', role: 'editor' }, noVerify),
    ).resolves.toMatchObject({ userId: luca.userId, role: 'editor', provisioned: false });
    await expect(
      accounts.members.add(
        victimOwner,
        { userId: luca.userId, role: 'viewer', brandId: victim.brand?.id },
        noVerify,
      ),
    ).resolves.toMatchObject({ userId: luca.userId, provisioned: false });
  });

  it('provisions an existing account by user id only with the explicit platform grant', async () => {
    const { accounts, victimOwner, victim, mallory, malloryAdmin, tenantFor } =
      await twoOrganizations();
    // The setup administrator holds platform:provision-membership.
    expect(victimOwner.platformPermissions.has('platform:provision-membership')).toBe(true);
    await expect(
      accounts.members.add(victimOwner, { userId: mallory.userId, role: 'viewer' }, noVerify),
    ).resolves.toMatchObject({ userId: mallory.userId, provisioned: true });
    // Still never by address, even for a provisioner.
    await expect(
      accounts.members.add(victimOwner, { email: 'nobody@nowhere.test', role: 'viewer' }, noVerify),
    ).rejects.toThrow(NotFoundError);
    // The escalation guard still applies to provisioners: an admin who holds
    // the platform grant cannot hand out the owner role.
    await accounts.recovery.grantPlatform(mallory.userId, 'platform:provision-membership');
    const provisioningAdmin = await tenantFor(mallory.userId, malloryAdmin.organizationId);
    expect(provisioningAdmin.platformPermissions.has('platform:provision-membership')).toBe(true);
    await expect(
      accounts.members.add(provisioningAdmin, { userId: victim.userId, role: 'owner' }, noVerify),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      accounts.members.add(provisioningAdmin, { userId: victim.userId, role: 'viewer' }, noVerify),
    ).resolves.toMatchObject({ provisioned: true });
  });

  it('creates a local account and its first role atomically', async () => {
    const { accounts, victimOwner, identity } = await twoOrganizations();
    const before = identity.state.users.size;
    // Weak password: nothing is created at all.
    await expect(
      accounts.members.add(
        victimOwner,
        { email: 'weak@example.com', role: 'viewer', displayName: 'W', password: 'short' },
        noVerify,
      ),
    ).rejects.toThrow(ValidationError);
    expect(identity.state.users.size).toBe(before);
    // Concurrent creation of the same address: exactly one account, one membership.
    const results = await Promise.allSettled(
      [1, 2].map((n) =>
        accounts.members.add(
          victimOwner,
          {
            email: 'race@example.com',
            role: 'viewer',
            displayName: 'R',
            password: `${PASSWORD}${String(n)}`,
          },
          noVerify,
        ),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const raced = [...identity.state.users.values()].filter((u) => u.email === 'race@example.com');
    expect(raced).toHaveLength(1);
    expect(identity.state.assignments.filter((a) => a.userId === raced[0]?.id)).toHaveLength(1);
  });

  it('SEC-07: an IdP email that is no longer verified stops matching existing members', async () => {
    const { accounts, gastronomy, tenantFor, identity } = setup({ mode: 'cloud' });
    const owner = await identity.users.upsertFromIdentity({ issuer: 'idp', subject: 'owner' });
    await identity.platformGrants.grant({
      userId: owner.id,
      permission: 'platform:create-organization',
      grantedBy: null,
      source: 'test',
    });
    const organization = await gastronomy.organizations.create(
      { userId: owner.id, assignments: [], platformPermissions: ['platform:create-organization'] },
      { name: 'Cloud Org' },
    );
    const tenant = await tenantFor(owner.id, organization.id);
    // Dana signs in with a verified address and becomes a member by user id.
    const dana = await identity.users.upsertFromIdentity({
      issuer: 'idp',
      subject: 'dana',
      email: 'dana@example.com',
    });
    await identity.roleAssignments.assign({
      userId: dana.id,
      role: 'viewer',
      scope: { level: 'organization', organizationId: organization.id },
    });
    await expect(
      accounts.members.add(tenant, { email: 'dana@example.com', role: 'editor' }, noVerify),
    ).resolves.toMatchObject({ userId: dana.id });
    // A token without an email claim keeps the address …
    await identity.users.upsertFromIdentity({ issuer: 'idp', subject: 'dana' });
    expect((await identity.accounts.findUserById(dana.id))?.email).toBe('dana@example.com');
    // … but once the provider reports it unverified (null), it is forgotten and
    // no longer resolves to Dana (the address may now belong to someone else).
    await identity.users.upsertFromIdentity({ issuer: 'idp', subject: 'dana', email: null });
    expect((await identity.accounts.findUserById(dana.id))?.email).toBeNull();
    await expect(
      accounts.members.add(tenant, { email: 'dana@example.com', role: 'editor' }, noVerify),
    ).rejects.toThrow(NotFoundError);
  });

  it('cloud mode never creates local accounts through members', async () => {
    const { accounts, gastronomy, tenantFor, identity } = setup({ mode: 'cloud' });
    const user = await identity.users.upsertFromIdentity({ issuer: 'idp', subject: 's1' });
    await identity.platformGrants.grant({
      userId: user.id,
      permission: 'platform:create-organization',
      grantedBy: null,
      source: 'test',
    });
    const organization = await gastronomy.organizations.create(
      { userId: user.id, assignments: [], platformPermissions: ['platform:create-organization'] },
      { name: 'Cloud Org' },
    );
    const tenant = await tenantFor(user.id, organization.id);
    await expect(
      accounts.members.add(
        tenant,
        { email: 'new@example.com', role: 'viewer', displayName: 'N', password: PASSWORD },
        noVerify,
      ),
    ).rejects.toThrow(InvalidStateError);
  });
});

describe('recovery: grant-owner never resolves an email to an existing account', () => {
  it('names existing accounts by user id and creates new ones only for unused addresses', async () => {
    const { accounts, gastronomy, actorFor, identity } = setup();
    const victim = await accounts.setup.complete(setupInput);
    const second = await gastronomy.organizations.create(await actorFor(victim.userId), {
      name: 'Second',
    });
    // An address already in use is never resolved to that account.
    await expect(
      accounts.recovery.grantOwner({
        organizationId: second.id,
        email: 'maria@example.com',
        displayName: 'Maria',
        password: PASSWORD + '2',
      }),
    ).rejects.toThrow(ConflictError);
    // Explicit user id: idempotent owner grant.
    await accounts.recovery.grantOwner({ organizationId: second.id, userId: victim.userId });
    await accounts.recovery.grantOwner({ organizationId: second.id, userId: victim.userId });
    expect(
      (await identity.roleAssignments.listForUser(victim.userId)).filter(
        (a) => a.scope.organizationId === second.id && a.role === 'owner',
      ),
    ).toHaveLength(1);
    await expect(
      accounts.recovery.grantOwner({
        organizationId: second.id,
        userId: '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f',
      }),
    ).rejects.toThrow(NotFoundError);
    // New address: account and owner role together.
    const created = await accounts.recovery.grantOwner({
      organizationId: second.id,
      email: 'new-owner@example.com',
      displayName: 'New',
      password: PASSWORD + '3',
    });
    expect(await identity.roleAssignments.listForUser(created.id)).toEqual([
      expect.objectContaining({ role: 'owner' }),
    ]);
  });

  it('manages explicit platform grants', async () => {
    const { accounts, identity } = setup();
    const victim = await accounts.setup.complete(setupInput);
    const other = await identity.users.upsertFromIdentity({ issuer: 'idp', subject: 'x' });
    await accounts.recovery.grantPlatform(other.id, 'platform:create-organization');
    expect(await identity.platformGrants.listForUser(other.id)).toEqual([
      'platform:create-organization',
    ]);
    expect(await accounts.recovery.revokePlatform(other.id, 'platform:create-organization')).toBe(
      true,
    );
    expect(await accounts.recovery.revokePlatform(other.id, 'platform:create-organization')).toBe(
      false,
    );
    expect((await accounts.recovery.listPlatformGrants()).map((g) => g.source)).toEqual([
      'setup',
      'setup',
    ]);
    expect((await accounts.recovery.listPlatformGrants())[0]?.userId).toBe(victim.userId);
    await expect(
      accounts.recovery.grantPlatform(
        '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f',
        'platform:create-organization',
      ),
    ).rejects.toThrow(NotFoundError);
  });
});
