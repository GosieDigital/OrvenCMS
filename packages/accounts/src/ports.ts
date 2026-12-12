import { PASSWORD_ACCOUNT_ISSUER, type OrvenUser } from '@orven/auth';
import type { ResourceScope } from '@orven/core';
import type { Role } from '@orven/permissions';
import type { Brand, Location, Organization } from '@orven/gastronomy';

export const DEPLOYMENT_MODES = ['self-hosted', 'cloud'] as const;
export type DeploymentMode = (typeof DEPLOYMENT_MODES)[number];

/** Issuer of users that sign in with a local password (self-hosted). */
export const LOCAL_ISSUER = PASSWORD_ACCOUNT_ISSUER;

export interface InstallationSettings {
  defaultLocale: string;
  timeZone: string;
  organizationId: string;
}

/** The singleton installation record, written once by the setup wizard. */
export interface Installation {
  deploymentMode: DeploymentMode;
  settings: InstallationSettings;
  completedBy: string | null;
  completedAt: Date;
}

export interface LocalAccount {
  userId: string;
  email: string;
  displayName: string | null;
  passwordHash: string;
  failedLoginCount: number;
  lockedUntil: Date | null;
}

export interface NewLocalUser {
  id: string;
  email: string;
  displayName: string;
}

/** Everything the setup wizard creates, persisted in one transaction. */
export interface InitialSetupRecord {
  user: NewLocalUser;
  passwordHash: string;
  organization: Organization;
  brand: Brand | null;
  location: Location | null;
  installation: Installation;
}

export interface LoginFailurePolicy {
  now: Date;
  maxFailures: number;
  lockMs: number;
}

/**
 * Persistence port for accounts. @orven/database implements it with
 * PostgreSQL; `completeSetup` must be atomic and serialized (advisory lock +
 * singleton installation row) so concurrent setup requests cannot create two
 * initial administrators.
 */
export interface AccountRepository {
  getInstallation(): Promise<Installation | null>;
  /**
   * Whether any organization exists. An installation with organizations but no
   * installation row (upgraded from Phase 1, or set up without the wizard)
   * counts as set up, so the wizard never opens on live data.
   */
  hasOrganizations(): Promise<boolean>;
  /**
   * Creates user, local account, organization, owner role, optional brand and
   * location, the installation row and the administrator's platform grants
   * (`platform:create-organization`, `platform:provision-membership`, source
   * `setup`; ADR 0014) in one transaction. Throws
   * `ConflictError` when the installation is already complete or any
   * organization already exists (checked under the same lock).
   */
  completeSetup(record: InitialSetupRecord): Promise<void>;
  findLocalAccountByEmail(email: string): Promise<LocalAccount | null>;
  findLocalAccountByUserId(userId: string): Promise<LocalAccount | null>;
  /**
   * Records a failed login atomically (no read-modify-write): increments the
   * failure counter, or restarts it at 1 when an earlier lock has expired, and
   * locks the account until `now + lockMs` once the counter reaches
   * `maxFailures`. An expired lock is cleared; an active lock is kept.
   */
  recordLoginFailure(userId: string, policy: LoginFailurePolicy): Promise<void>;
  /**
   * Counts one sign-in attempt **before** the password is checked, in one
   * atomic statement, so a burst of concurrent attempts cannot all pass a lock
   * check read earlier (SEC-05). Returns false, and changes nothing, while the
   * account is locked or when no account has this id. Otherwise counts like
   * `recordLoginFailure` (the attempt that reaches `maxFailures` locks the
   * account) and returns true; `recordLoginSuccess` undoes the count.
   */
  reserveLoginAttempt(userId: string, policy: LoginFailurePolicy): Promise<boolean>;
  /**
   * Resets the failure counter and lock. With `keepLockActiveAt`, an account
   * whose lock is still active at that time is left unchanged, in the same
   * statement: a known-device sign-in must not unlock the account for other
   * clients, even when a concurrent burst locked it after the device's request
   * read the account (P3-09 follow-up).
   */
  recordLoginSuccess(userId: string, keepLockActiveAt?: Date): Promise<void>;
  /** Replaces the password hash (also clears lockout). */
  setPassword(userId: string, passwordHash: string): Promise<void>;
  /**
   * Creates a user with a local password and, when given, its first role
   * assignment, in one transaction (no account without its membership is left
   * behind). `ConflictError` if any user already has the email address.
   */
  createLocalUser(
    user: NewLocalUser,
    passwordHash: string,
    membership?: { role: Role; scope: ResourceScope },
  ): Promise<OrvenUser>;
  findUserById(id: string): Promise<OrvenUser | null>;
  /**
   * Every user (local or external identity) with this address, for operator
   * display only. Email addresses are never used to decide who an account is
   * or to grant access (ADR 0014).
   */
  findUsersByEmail(email: string): Promise<OrvenUser[]>;
  findUsersByIds(ids: readonly string[]): Promise<OrvenUser[]>;
}

/** Server-side session; the cookie carries a random token, only its hash is stored. */
export interface AccountSession {
  id: string;
  userId: string;
  tokenHash: string;
  csrfToken: string;
  createdAt: Date;
  lastSeenAt: Date;
  idleExpiresAt: Date;
  expiresAt: Date;
  userAgent: string | null;
}

/**
 * A browser that signed in successfully before (P3-09). Only the SHA-256 hash
 * of its random token is stored.
 */
export interface KnownDevice {
  id: string;
  userId: string;
  tokenHash: string;
  failedCount: number;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
}

export interface SessionRepository {
  create(session: AccountSession): Promise<AccountSession>;
  findByTokenHash(tokenHash: string): Promise<AccountSession | null>;
  touch(id: string, lastSeenAt: Date, idleExpiresAt: Date): Promise<void>;
  delete(id: string): Promise<void>;
  /** Removes all sessions of a user, optionally keeping one. */
  deleteForUser(userId: string, exceptSessionId?: string): Promise<void>;
  /** Removes expired sessions and expired known devices. */
  deleteExpired(now: Date): Promise<number>;
  /** Stores a device and keeps only the newest `keepPerUser` devices of its user. */
  createDevice(device: KnownDevice, keepPerUser: number): Promise<void>;
  findDeviceByTokenHash(tokenHash: string): Promise<KnownDevice | null>;
  /** Marks a successful sign-in from the device: resets its failure count. */
  touchDevice(id: string, lastUsedAt: Date): Promise<void>;
  /**
   * Counts one attempt from the device before the password is checked, in one
   * atomic statement. Returns the new count, or null when the device is gone
   * or has already used `maxAttempts` attempts since its last success
   * (`touchDevice` resets the count).
   */
  reserveDeviceAttempt(id: string, maxAttempts: number): Promise<number | null>;
  /** Revokes one device. */
  deleteDevice(id: string): Promise<void>;
  /** Revokes every device of a user (password change or reset). */
  deleteDevicesForUser(userId: string): Promise<void>;
}

/**
 * Provisioning contract for Orven Cloud (architecture defined, no provider
 * implemented). The cloud control plane creates organizations and memberships
 * through this interface; identities come from the cloud identity provider via
 * OIDC. There is no setup wizard and no local password in cloud mode.
 */
export interface CloudProvisioningContract {
  provisionOrganization(request: {
    externalTenantId: string;
    name: string;
    slug: string;
    defaultLocale: string;
    owner: { issuer: string; subject: string; email: string; name?: string };
  }): Promise<{ organizationId: string }>;
  grantMembership(request: {
    organizationId: string;
    identity: { issuer: string; subject: string; email?: string };
    role: string;
  }): Promise<void>;
  suspendOrganization(request: { organizationId: string; reason: string }): Promise<void>;
}
