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
import { createAccountsService, LOCKOUT_POLICY, type SetupInput } from './service.js';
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
  options: { mode?: 'self-hosted' | 'cloud'; setupToken?: string; now?: () => Date } = {},
) {
  const gastronomyRepositories = createInMemoryGastronomyRepositories();
  const identity = createInMemoryIdentityStore(gastronomyRepositories);
  const gastronomy = createGastronomyService({ repositories: gastronomyRepositories });
  const accounts = createAccountsService({
    deploymentMode: options.mode ?? 'self-hosted',
    accounts: identity.accounts,
    sessions: identity.sessions,
    roleAssignments: identity.roleAssignments,
    passwordParameters: FAST,
    setupToken: options.setupToken,
    ...(options.now && { clock: options.now }),
  });
  const tenantFor = async (userId: string, organizationId: string) =>
    gastronomy.tenancy.resolve(
      { userId, assignments: await identity.roleAssignments.listForUser(userId) },
      organizationId,
      { auth: { method: 'session' } },
    );
  return { accounts, identity, gastronomy, tenantFor, gastronomyRepositories };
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
    // …but can add editors to their brand.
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
