import {
  checkPasswordPolicy,
  generateToken,
  hashPassword,
  hashToken,
  needsRehash,
  safeEqual,
  verifyDummyPassword,
  verifyPassword,
  warmUpDummyPassword,
  type OrvenUser,
  type PasswordHashParameters,
} from '@orven/auth';
import {
  AuthenticationError,
  ConflictError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
  brandScope,
  generateId,
  locationScope,
  organizationScope,
  toValidationIssues,
  type ResourceScope,
} from '@orven/core';
import {
  createBrandInputSchema,
  createLocationInputSchema,
  createOrganizationInputSchema,
  slugify,
  timeZoneSchema,
  type Brand,
  type Location,
  type Organization,
} from '@orven/gastronomy';
import {
  ROLES,
  assertCanManageRole,
  assertTenantContext,
  type PlatformGrant,
  type PlatformGrantRepository,
  type PlatformPermission,
  type RoleAssignment,
  type RoleAssignmentRepository,
  type TenantContext,
} from '@orven/permissions';
import { z } from 'zod';
import {
  LOCAL_ISSUER,
  type AccountRepository,
  type AccountSession,
  type DeploymentMode,
  type Installation,
  type SessionRepository,
} from './ports.js';

const emailSchema = z
  .email()
  .max(320)
  .transform((value) => value.trim().toLowerCase());
const passwordSchema = z.string().min(1).max(256);
const displayNameSchema = z.string().trim().min(1).max(120);
const localeSchema = z
  .string()
  .regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/, 'Expected a locale such as "en"');

export const setupInputSchema = z.strictObject({
  admin: z.strictObject({
    name: displayNameSchema,
    email: emailSchema,
    password: passwordSchema,
  }),
  organization: z.strictObject({
    name: z.string().trim().min(1).max(200),
    slug: z.string().optional(),
  }),
  brand: z
    .strictObject({ name: z.string().trim().min(1).max(200) })
    .nullable()
    .optional(),
  location: z
    .strictObject({
      name: z.string().trim().min(1).max(200),
      address: createLocationInputSchema.shape.address,
    })
    .nullable()
    .optional(),
  defaultLocale: localeSchema,
  timeZone: timeZoneSchema,
});
export type SetupInput = z.input<typeof setupInputSchema>;

export const loginInputSchema = z.strictObject({ email: emailSchema, password: passwordSchema });
export type LoginInput = z.input<typeof loginInputSchema>;

/**
 * Granting a role (ADR 0014). The target is one of:
 *
 * - `userId` of an account that is already a member of this organization
 *   (another role or scope for an existing member), or of any account when the
 *   caller holds the platform permission `platform:provision-membership`;
 * - `email` of an account that is already a member of this organization;
 * - `email` + `password` (+ `displayName`), self-hosted only: a new local
 *   account is created together with its first role, atomically.
 *
 * An email address never links an existing account that is not a member yet.
 */
export const addMemberInputSchema = z
  .strictObject({
    email: emailSchema.optional(),
    userId: z.uuid().optional(),
    role: z.enum(ROLES as [string, ...string[]]),
    brandId: z.uuid().nullable().optional(),
    locationId: z.uuid().nullable().optional(),
    displayName: displayNameSchema.optional(),
    password: passwordSchema.optional(),
  })
  .refine((value) => (value.email === undefined) !== (value.userId === undefined), {
    error: 'Provide either email or userId',
    path: ['email'],
  })
  .refine((value) => value.password === undefined || value.email !== undefined, {
    error: 'A new local account needs an email address',
    path: ['password'],
  });
export type AddMemberInput = z.input<typeof addMemberInputSchema>;

export interface SessionPolicy {
  /** Session ends after this much inactivity. */
  idleTimeoutMs: number;
  /** Session ends this long after login, regardless of activity. */
  absoluteTimeoutMs: number;
}

export const DEFAULT_SESSION_POLICY: SessionPolicy = {
  idleTimeoutMs: 2 * 60 * 60 * 1000,
  absoluteTimeoutMs: 7 * 24 * 60 * 60 * 1000,
};

export const LOCKOUT_POLICY = { maxFailures: 10, lockMs: 15 * 60 * 1000 } as const;

/**
 * Known devices (P3-09, SEC-05; OWASP "device cookies"). A browser that signed
 * in successfully keeps a device token. Its attempts for that account are
 * exempt from the account lock and from the caller's per-client limiter, so
 * someone failing on purpose cannot lock the owner out of their own browser.
 * Every other client keeps the full lockout. A device is revoked after
 * `maxFailures` wrong passwords, on password change or reset, and on expiry.
 */
export const DEVICE_POLICY = {
  ttlMs: 30 * 24 * 60 * 60 * 1000,
  maxFailures: 5,
  keepPerUser: 10,
} as const;

/**
 * Per-client attempt budget supplied by the HTTP layer (for example per IP).
 * Used only for attempts that are not from a known device of the account.
 * An attempt is reserved before the password is checked and released again
 * when it succeeds, so only failures use up the budget, even under bursts.
 */
export interface LoginAttemptLimiter {
  /** Counts one attempt; rejects (e.g. `RateLimitError`) when the budget is used up. */
  reserve(): Promise<void> | void;
  /** Gives back the attempt of a successful sign-in. */
  release(): Promise<void> | void;
}

export interface LoginMeta {
  userAgent?: string | null;
  /** The device token the browser presented, if any. */
  deviceToken?: string | null;
  limiter?: LoginAttemptLimiter;
}

export interface AccountsServiceDependencies {
  deploymentMode: DeploymentMode;
  accounts: AccountRepository;
  sessions: SessionRepository;
  roleAssignments: RoleAssignmentRepository;
  /** Platform grants (ADR 0014); needed by the operator recovery commands. */
  platformGrants?: PlatformGrantRepository;
  /** Optional shared secret required by the setup endpoint (hardening). */
  setupToken?: string | undefined;
  /**
   * When true (production), setup refuses to run unless `setupToken` is set,
   * so a freshly deployed instance cannot be claimed by whoever reaches it first.
   */
  requireSetupToken?: boolean;
  sessionPolicy?: SessionPolicy;
  /** Lower hashing cost in tests only. */
  passwordParameters?: PasswordHashParameters;
  clock?: () => Date;
}

function parse<S extends z.ZodType>(schema: S, value: unknown, what: string): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ValidationError(`Invalid ${what}`, toValidationIssues(result.error.issues));
  }
  return result.data;
}

function passwordIssue(password: string, context: string[], path: string[]): void {
  const problem = checkPasswordPolicy(password, context);
  if (problem) throw new ValidationError('The password is too weak', [{ path, message: problem }]);
}

export interface AuthenticatedSession {
  session: AccountSession;
  user: OrvenUser;
}

export interface MemberView {
  id: string;
  userId: string;
  email: string | null;
  displayName: string | null;
  role: string;
  scope: ResourceScope;
}

/** Use cases for installation setup, password login, sessions and members. */
export function createAccountsService(deps: AccountsServiceDependencies) {
  const now = deps.clock ?? (() => new Date());
  const policy = deps.sessionPolicy ?? DEFAULT_SESSION_POLICY;
  const hash = (password: string) => hashPassword(password, deps.passwordParameters);
  const isSelfHosted = deps.deploymentMode === 'self-hosted';
  // SEC-10: compute the dummy hash now, not on the first unknown email.
  if (isSelfHosted) warmUpDummyPassword();

  const requirePlatformGrants = (): PlatformGrantRepository => {
    if (!deps.platformGrants) throw new InvalidStateError('Platform grants are not configured');
    return deps.platformGrants;
  };

  const requireSelfHosted = (what: string) => {
    if (!isSelfHosted) {
      throw new InvalidStateError(
        `${what} is not available in cloud mode; use the cloud identity provider`,
      );
    }
  };

  /** Set up = an installation row exists, or organizations exist (upgraded data). */
  const isInstalled = async () =>
    (await deps.accounts.getInstallation()) !== null || (await deps.accounts.hasOrganizations());

  const setup = {
    async status(): Promise<{
      deploymentMode: DeploymentMode;
      installed: boolean;
      setupAvailable: boolean;
      requiresSetupToken: boolean;
      passwordLogin: boolean;
    }> {
      const installed = await isInstalled();
      return {
        deploymentMode: deps.deploymentMode,
        installed,
        setupAvailable: isSelfHosted && !installed,
        requiresSetupToken:
          isSelfHosted && (deps.setupToken !== undefined || deps.requireSetupToken === true),
        passwordLogin: isSelfHosted,
      };
    },

    /**
     * Creates the first administrator, organization and optional brand and
     * location in one transaction. Only possible once; afterwards (and in
     * cloud mode) it fails. Recovery never reopens setup (see the CLI).
     */
    async complete(input: SetupInput, options: { setupToken?: string | undefined } = {}) {
      requireSelfHosted('Setup');
      if (deps.setupToken === undefined && deps.requireSetupToken === true) {
        throw new InvalidStateError(
          'Setup is disabled until the operator configures ORVEN_SETUP_TOKEN',
        );
      }
      if (deps.setupToken !== undefined && !safeEqual(options.setupToken ?? '', deps.setupToken)) {
        throw new AuthenticationError('A valid setup token is required');
      }
      // Fast path; the repository re-checks under a lock inside the transaction.
      if (await isInstalled()) {
        throw new ConflictError('OrvenCMS is already set up');
      }
      const data = parse(setupInputSchema, input, 'setup data');
      passwordIssue(
        data.admin.password,
        [data.admin.email, data.admin.email.split('@')[0] ?? '', data.admin.name],
        ['admin', 'password'],
      );
      const organizationInput = parse(
        createOrganizationInputSchema,
        {
          name: data.organization.name,
          slug: data.organization.slug,
          defaultLocale: data.defaultLocale,
        },
        'organization',
      );
      const timestamp = now();
      const userId = generateId();
      const organization: Organization = {
        id: generateId(),
        name: organizationInput.name,
        slug: organizationInput.slug ?? slugify(organizationInput.name),
        defaultLocale: organizationInput.defaultLocale,
        defaultCurrency: organizationInput.defaultCurrency,
        revision: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      let brand: Brand | null = null;
      if (data.brand ?? data.location) {
        const brandInput = parse(
          createBrandInputSchema,
          { name: data.brand?.name ?? organization.name },
          'brand',
        );
        brand = {
          id: generateId(),
          organizationId: organization.id,
          name: brandInput.name,
          slug: brandInput.slug ?? slugify(brandInput.name),
          description: brandInput.description ?? null,
          revision: 1,
          archivedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
      }
      let location: Location | null = null;
      if (data.location && brand) {
        const locationInput = parse(
          createLocationInputSchema,
          { name: data.location.name, address: data.location.address, timeZone: data.timeZone },
          'location',
        );
        location = {
          id: generateId(),
          organizationId: organization.id,
          brandId: brand.id,
          name: locationInput.name,
          slug: locationInput.slug ?? slugify(locationInput.name),
          timeZone: locationInput.timeZone,
          address: locationInput.address,
          openingHours: locationInput.openingHours,
          revision: 1,
          archivedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
      }
      const installation: Installation = {
        deploymentMode: 'self-hosted',
        settings: {
          defaultLocale: data.defaultLocale,
          timeZone: data.timeZone,
          organizationId: organization.id,
        },
        completedBy: userId,
        completedAt: timestamp,
      };
      await deps.accounts.completeSetup({
        user: { id: userId, email: data.admin.email, displayName: data.admin.name },
        passwordHash: await hash(data.admin.password),
        organization,
        brand,
        location,
        installation,
      });
      return { userId, organization, brand, location };
    },
  };

  const newSession = async (userId: string, userAgent: string | null) => {
    const token = generateToken();
    const timestamp = now();
    const session = await deps.sessions.create({
      id: generateId(),
      userId,
      tokenHash: hashToken(token),
      csrfToken: generateToken(),
      createdAt: timestamp,
      lastSeenAt: timestamp,
      idleExpiresAt: new Date(timestamp.getTime() + policy.idleTimeoutMs),
      expiresAt: new Date(timestamp.getTime() + policy.absoluteTimeoutMs),
      userAgent: userAgent?.slice(0, 300) ?? null,
    });
    return { token, session };
  };

  const sessions = {
    /**
     * Password login (self-hosted). Unknown emails, wrong passwords and locked
     * accounts all produce the same error and take comparable time.
     */
    async login(input: LoginInput, meta: LoginMeta = {}) {
      requireSelfHosted('Password login');
      const credentials = parse(loginInputSchema, input, 'credentials');
      const failure = new AuthenticationError('Invalid email or password');
      const timestamp = now();
      const policy = { now: timestamp, ...LOCKOUT_POLICY };
      const presented = meta.deviceToken;
      const [account, device] = await Promise.all([
        deps.accounts.findLocalAccountByEmail(credentials.email),
        presented && presented.length >= 20 && presented.length <= 200
          ? deps.sessions.findDeviceByTokenHash(hashToken(presented))
          : Promise.resolve(null),
      ]);
      // Every budget is reserved atomically BEFORE the password is checked, so
      // a burst of concurrent attempts cannot all pass a check read earlier.
      let trustedDevice: { id: string; attempts: number; expiresAt: Date } | null = null;
      if (
        account !== null &&
        device !== null &&
        device.userId === account.userId &&
        device.expiresAt > timestamp
      ) {
        const attempts = await deps.sessions.reserveDeviceAttempt(
          device.id,
          DEVICE_POLICY.maxFailures,
        );
        if (attempts === null) {
          // Used up its attempts since the last success: revoked.
          await deps.sessions.deleteDevice(device.id);
        } else {
          trustedDevice = { id: device.id, attempts, expiresAt: device.expiresAt };
        }
      }
      // Untrusted clients: the caller's per-client budget (throws when used up).
      if (!trustedDevice) await meta.limiter?.reserve();
      if (!account) {
        await verifyDummyPassword(credentials.password);
        // SEC-10: the same database write as a known account (it matches no
        // row), so timing does not reveal registered addresses.
        await deps.accounts.reserveLoginAttempt(generateId(), policy);
        throw failure;
      }
      // A known device of this account ignores the account lock (SEC-05);
      // everyone else reserves one of the account's attempts first.
      const allowed =
        trustedDevice !== null || (await deps.accounts.reserveLoginAttempt(account.userId, policy));
      // Verified even when locked, so a locked account answers at the same speed.
      const valid = await verifyPassword(credentials.password, account.passwordHash);
      if (!allowed || !valid) {
        if (trustedDevice) {
          // Still counts toward the account lock that other clients see.
          await deps.accounts.recordLoginFailure(account.userId, policy);
          if (trustedDevice.attempts >= DEVICE_POLICY.maxFailures) {
            await deps.sessions.deleteDevice(trustedDevice.id);
          }
        }
        throw failure;
      }
      if (!trustedDevice) await meta.limiter?.release();
      // A known device must not clear an active lock: that would hand an attacker
      // a fresh set of guesses every time the owner signs in (review M1). The
      // repository checks the lock in the same statement, so a lock that a
      // concurrent burst set after this request read the account is kept too.
      await deps.accounts.recordLoginSuccess(account.userId, trustedDevice ? timestamp : undefined);
      if (needsRehash(account.passwordHash, deps.passwordParameters)) {
        await deps.accounts.setPassword(account.userId, await hash(credentials.password));
      }
      const user = await deps.accounts.findUserById(account.userId);
      if (!user) throw failure;
      let deviceToken: string;
      let deviceExpiresAt: Date;
      if (trustedDevice) {
        await deps.sessions.touchDevice(trustedDevice.id, timestamp);
        deviceToken = presented ?? '';
        deviceExpiresAt = trustedDevice.expiresAt;
      } else {
        deviceToken = generateToken();
        deviceExpiresAt = new Date(timestamp.getTime() + DEVICE_POLICY.ttlMs);
        await deps.sessions.createDevice(
          {
            id: generateId(),
            userId: account.userId,
            tokenHash: hashToken(deviceToken),
            failedCount: 0,
            createdAt: timestamp,
            lastUsedAt: timestamp,
            expiresAt: deviceExpiresAt,
          },
          DEVICE_POLICY.keepPerUser,
        );
      }
      const { token, session } = await newSession(account.userId, meta.userAgent ?? null);
      return { token, session, user, device: { token: deviceToken, expiresAt: deviceExpiresAt } };
    },

    /** Validates a session token, sliding the idle timeout. */
    async authenticate(token: string): Promise<AuthenticatedSession> {
      const failure = new AuthenticationError('Session expired or invalid');
      if (token.length < 20 || token.length > 200) throw failure;
      const session = await deps.sessions.findByTokenHash(hashToken(token));
      const timestamp = now();
      if (!session) throw failure;
      if (session.expiresAt <= timestamp || session.idleExpiresAt <= timestamp) {
        await deps.sessions.delete(session.id);
        throw failure;
      }
      const user = await deps.accounts.findUserById(session.userId);
      if (!user) throw failure;
      // Write at most once a minute to keep reads cheap.
      if (timestamp.getTime() - session.lastSeenAt.getTime() > 60_000) {
        const idleExpiresAt = new Date(
          Math.min(timestamp.getTime() + policy.idleTimeoutMs, session.expiresAt.getTime()),
        );
        await deps.sessions.touch(session.id, timestamp, idleExpiresAt);
        session.lastSeenAt = timestamp;
        session.idleExpiresAt = idleExpiresAt;
      }
      return { session, user };
    },

    async logout(token: string): Promise<void> {
      const session = await deps.sessions.findByTokenHash(hashToken(token));
      if (session) await deps.sessions.delete(session.id);
    },

    /** Changes the password and signs out every other session. */
    async changePassword(
      current: AuthenticatedSession,
      input: { currentPassword: string; newPassword: string },
    ): Promise<void> {
      requireSelfHosted('Password change');
      const data = parse(
        z.strictObject({ currentPassword: passwordSchema, newPassword: passwordSchema }),
        input,
        'password change',
      );
      const account = await deps.accounts.findLocalAccountByUserId(current.user.id);
      if (!account || !(await verifyPassword(data.currentPassword, account.passwordHash))) {
        throw new ValidationError('The current password is wrong', [
          { path: ['currentPassword'], message: 'Wrong password' },
        ]);
      }
      passwordIssue(
        data.newPassword,
        [account.email, current.user.displayName ?? ''],
        ['newPassword'],
      );
      await deps.accounts.setPassword(account.userId, await hash(data.newPassword));
      await deps.sessions.deleteForUser(account.userId, current.session.id);
      // Known devices were trusted under the old password (P3-09).
      await deps.sessions.deleteDevicesForUser(account.userId);
    },

    /** Ends one session (logout of the current cookie session). */
    async end(sessionId: string): Promise<void> {
      await deps.sessions.delete(sessionId);
    },

    async purgeExpired(): Promise<number> {
      return deps.sessions.deleteExpired(now());
    },
  };

  const scopeFor = async (
    tenant: TenantContext,
    brandId: string | null | undefined,
    locationId: string | null | undefined,
    verify: (scope: ResourceScope) => Promise<void>,
  ): Promise<ResourceScope> => {
    let scope: ResourceScope = organizationScope(tenant.organizationId);
    if (locationId) {
      if (!brandId) {
        throw new ValidationError('A location role needs its brand', [
          { path: ['brandId'], message: 'Required' },
        ]);
      }
      scope = locationScope(tenant.organizationId, brandId, locationId);
    } else if (brandId) {
      scope = brandScope(tenant.organizationId, brandId);
    }
    await verify(scope);
    return scope;
  };

  const toMembers = async (assignments: RoleAssignment[]): Promise<MemberView[]> => {
    const users = new Map(
      (
        await deps.accounts.findUsersByIds([
          ...new Set(assignments.map((assignment) => assignment.userId)),
        ])
      ).map((user) => [user.id, user]),
    );
    return assignments.map((assignment) => ({
      id: assignment.id,
      userId: assignment.userId,
      email: users.get(assignment.userId)?.email ?? null,
      displayName: users.get(assignment.userId)?.displayName ?? null,
      role: assignment.role,
      scope: assignment.scope,
    }));
  };

  /**
   * Uniform answer for every target that is not (yet) a member: unknown
   * address, unknown user id, or an existing account of another organization.
   * The response never tells which, so it cannot be used to probe accounts.
   */
  const notAMember = () =>
    new NotFoundError('Member', undefined, {
      details: {
        hint: isSelfHosted
          ? 'No member of this organization matches. Create a new local account by providing a display name and an initial password, or ask the installation operator to provision an existing account.'
          : 'No member of this organization matches. Existing accounts join through an invitation or operator provisioning.',
      },
    });

  /** Resolves the target of `members.add` without ever linking by email alone. */
  const resolveMemberTarget = async (
    tenant: TenantContext,
    data: z.output<typeof addMemberInputSchema>,
  ): Promise<{ userId: string; provisioned: boolean }> => {
    const current = await deps.roleAssignments.listForOrganization(tenant.organizationId);
    const memberIds = new Set(current.map((assignment) => assignment.userId));

    if (data.userId !== undefined) {
      if (memberIds.has(data.userId)) return { userId: data.userId, provisioned: false };
      // Trusted provisioning: an explicit platform grant, never an
      // organization role (ADR 0014).
      if (tenant.platformPermissions.has('platform:provision-membership')) {
        const user = await deps.accounts.findUserById(data.userId);
        if (user) return { userId: user.id, provisioned: true };
      }
      throw notAMember();
    }

    const email = (data.email ?? '').toLowerCase();
    const matches = (await deps.accounts.findUsersByIds([...memberIds])).filter(
      (user) => user.email?.toLowerCase() === email,
    );
    const [only, ...others] = matches;
    if (!only) throw notAMember();
    if (others.length > 0) {
      throw new ConflictError('Several members share this email address; use their userId', {
        details: { field: 'email' },
      });
    }
    return { userId: only.id, provisioned: false };
  };

  const members = {
    /**
     * Organization-wide readers see every member. Anyone else sees only the
     * assignments whose scope they may manage (`member:manage` there), e.g. a
     * brand manager sees the roles of their brand and its locations, never
     * those of other brands or the organization (ADM-01, least privilege).
     */
    async list(tenant: TenantContext): Promise<MemberView[]> {
      assertTenantContext(tenant);
      const assignments = await deps.roleAssignments.listForOrganization(tenant.organizationId);
      if (tenant.can('organization:read', organizationScope(tenant.organizationId))) {
        return toMembers(assignments);
      }
      if (!tenant.grants.some((grant) => tenant.can('member:manage', grant.scope))) {
        tenant.require('organization:read', organizationScope(tenant.organizationId));
      }
      return toMembers(
        assignments.filter((assignment) => tenant.can('member:manage', assignment.scope)),
      );
    },

    /**
     * Grants a role. The caller needs `member:manage` at the scope and must
     * hold every permission of the role there (no privilege escalation).
     * `verifyScope` must check that brand/location belong to the organization.
     */
    async add(
      tenant: TenantContext,
      input: AddMemberInput,
      verifyScope: (scope: ResourceScope) => Promise<void>,
    ): Promise<MemberView & { provisioned: boolean }> {
      assertTenantContext(tenant);
      const data = parse(addMemberInputSchema, input, 'member');
      const role = data.role as RoleAssignment['role'];
      const scope = await scopeFor(tenant, data.brandId, data.locationId, verifyScope);
      if (role === 'owner' && scope.level !== 'organization') {
        throw new ValidationError('Owners are organization-wide', [
          { path: ['role'], message: 'Invalid scope' },
        ]);
      }
      assertCanManageRole(tenant, role, scope);

      let provisioned = false;
      let assignment: RoleAssignment;
      if (data.password !== undefined) {
        // A new local account. Whoever creates it knows its password, so only
        // organization-wide member managers (owners, admins) may create one.
        if (!isSelfHosted) {
          throw new InvalidStateError('Local accounts exist only in self-hosted installations');
        }
        if (!tenant.can('member:manage', organizationScope(tenant.organizationId))) {
          throw new ForbiddenError(
            'Only organization owners and admins can create accounts; ask them to add this person',
          );
        }
        const email = data.email ?? '';
        passwordIssue(data.password, [email, data.displayName ?? ''], ['password']);
        // Account and first role in one transaction. An address that already
        // belongs to any account is a conflict: it is never linked (ADR 0014).
        const user = await deps.accounts.createLocalUser(
          { id: generateId(), email, displayName: data.displayName ?? email },
          await hash(data.password),
          { role, scope },
        );
        const created = (
          await deps.roleAssignments.listForOrganization(tenant.organizationId)
        ).find((candidate) => candidate.userId === user.id);
        if (!created) throw new InvalidStateError('Member could not be loaded');
        assignment = created;
      } else {
        const target = await resolveMemberTarget(tenant, data);
        const existing = await deps.roleAssignments.listForOrganization(tenant.organizationId);
        if (
          existing.some(
            (candidate) =>
              candidate.userId === target.userId &&
              candidate.role === role &&
              JSON.stringify(candidate.scope) === JSON.stringify(scope),
          )
        ) {
          throw new ConflictError('The member already has this role');
        }
        // The unique constraint on role assignments settles concurrent grants.
        assignment = await deps.roleAssignments.assign({ userId: target.userId, role, scope });
        provisioned = target.provisioned;
      }
      const [view] = await toMembers([assignment]);
      if (!view) throw new InvalidStateError('Member could not be loaded');
      return { ...view, provisioned };
    },

    /** Revokes a role assignment, with the same escalation guard as `add`. */
    async revoke(tenant: TenantContext, assignmentId: string): Promise<void> {
      assertTenantContext(tenant);
      if (!z.uuid().safeParse(assignmentId).success)
        throw new NotFoundError('Member', assignmentId);
      const assignment = await deps.roleAssignments.findById(tenant.organizationId, assignmentId);
      if (!assignment) throw new NotFoundError('Member', assignmentId);
      assertCanManageRole(tenant, assignment.role, assignment.scope);
      // The repository refuses to remove the last owner (atomically).
      await deps.roleAssignments.revoke(tenant.organizationId, assignment.id);
    },
  };

  /** Operator recovery (CLI with database access). Never reopens setup. */
  const recovery = {
    async resetPassword(email: string, newPassword: string): Promise<void> {
      requireSelfHosted('Password reset');
      const normalized = parse(emailSchema, email, 'email');
      const account = await deps.accounts.findLocalAccountByEmail(normalized);
      if (!account) throw new NotFoundError('Local account', normalized);
      passwordIssue(newPassword, [account.email, account.displayName ?? ''], ['password']);
      await deps.accounts.setPassword(account.userId, await hash(newPassword));
      await deps.sessions.deleteForUser(account.userId);
      await deps.sessions.deleteDevicesForUser(account.userId);
    },

    /**
     * Grants the owner role (operator CLI). The target is either an existing
     * account named by its user id, or a new local account created from email,
     * display name and password. An email address is never resolved to an
     * existing account: unverified local addresses can be squatted (SEC-01).
     */
    async grantOwner(
      input:
        | { organizationId: string; userId: string }
        | { organizationId: string; email: string; displayName: string; password: string },
    ): Promise<OrvenUser> {
      const scope = organizationScope(input.organizationId);
      if ('userId' in input) {
        const user = await deps.accounts.findUserById(input.userId);
        if (!user) throw new NotFoundError('User', input.userId);
        const assignments = await deps.roleAssignments.listForUser(user.id);
        const isOwner = assignments.some(
          (assignment) =>
            assignment.role === 'owner' &&
            assignment.scope.level === 'organization' &&
            assignment.scope.organizationId === input.organizationId,
        );
        if (!isOwner) await deps.roleAssignments.assign({ userId: user.id, role: 'owner', scope });
        return user;
      }
      requireSelfHosted('Creating local users');
      const email = parse(emailSchema, input.email, 'email');
      passwordIssue(input.password, [email, input.displayName], ['password']);
      return deps.accounts.createLocalUser(
        { id: generateId(), email, displayName: input.displayName },
        await hash(input.password),
        { role: 'owner', scope },
      );
    },

    /** Explicit platform grants (operator CLI, ADR 0014). */
    async grantPlatform(userId: string, permission: PlatformPermission): Promise<OrvenUser> {
      const grants = requirePlatformGrants();
      const user = await deps.accounts.findUserById(userId);
      if (!user) throw new NotFoundError('User', userId);
      await grants.grant({ userId: user.id, permission, grantedBy: null, source: 'operator-cli' });
      return user;
    },

    async revokePlatform(userId: string, permission: PlatformPermission): Promise<boolean> {
      return requirePlatformGrants().revoke(userId, permission);
    },

    listPlatformGrants(): Promise<PlatformGrant[]> {
      return requirePlatformGrants().list();
    },

    /** All accounts using an address (operator display only; never used to grant access). */
    findUsersByEmail(email: string): Promise<OrvenUser[]> {
      return deps.accounts.findUsersByEmail(parse(emailSchema, email, 'email'));
    },
  };

  const users = {
    findById: (id: string) => deps.accounts.findUserById(id),
  };

  return {
    deploymentMode: deps.deploymentMode,
    setup,
    sessions,
    members,
    recovery,
    users,
    localIssuer: LOCAL_ISSUER,
  };
}

export type AccountsService = ReturnType<typeof createAccountsService>;
