import {
  checkPasswordPolicy,
  generateToken,
  hashPassword,
  hashToken,
  needsRehash,
  safeEqual,
  verifyDummyPassword,
  verifyPassword,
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
  roleHasPermission,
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

export const addMemberInputSchema = z.strictObject({
  email: emailSchema,
  role: z.enum(ROLES as [string, ...string[]]),
  brandId: z.uuid().nullable().optional(),
  locationId: z.uuid().nullable().optional(),
  /** Self-hosted: create a local account when no user has this email yet. */
  displayName: displayNameSchema.optional(),
  password: passwordSchema.optional(),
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

export interface AccountsServiceDependencies {
  deploymentMode: DeploymentMode;
  accounts: AccountRepository;
  sessions: SessionRepository;
  roleAssignments: RoleAssignmentRepository;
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
    async login(input: LoginInput, meta: { userAgent?: string | null } = {}) {
      requireSelfHosted('Password login');
      const credentials = parse(loginInputSchema, input, 'credentials');
      const failure = new AuthenticationError('Invalid email or password');
      const account = await deps.accounts.findLocalAccountByEmail(credentials.email);
      if (!account) {
        await verifyDummyPassword(credentials.password);
        throw failure;
      }
      const timestamp = now();
      const locked = account.lockedUntil !== null && account.lockedUntil > timestamp;
      const valid = await verifyPassword(credentials.password, account.passwordHash);
      if (locked || !valid) {
        if (!locked) {
          // Counted and locked atomically by the repository; a lock that has
          // expired restarts the count, so one more failure does not re-lock.
          await deps.accounts.recordLoginFailure(account.userId, {
            now: timestamp,
            ...LOCKOUT_POLICY,
          });
        }
        throw failure;
      }
      await deps.accounts.recordLoginSuccess(account.userId);
      if (needsRehash(account.passwordHash, deps.passwordParameters)) {
        await deps.accounts.setPassword(account.userId, await hash(credentials.password));
      }
      const user = await deps.accounts.findUserById(account.userId);
      if (!user) throw failure;
      const { token, session } = await newSession(account.userId, meta.userAgent ?? null);
      return { token, session, user };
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
   * Local accounts are identified only by an email nobody verified, and their
   * password is known to whoever created them. A local account may therefore
   * join another organization only through someone who already manages it:
   * the caller must hold organization-level `member:manage` in an organization
   * the account belongs to. Identity-provider users are matched freely; their
   * email is stored only when the provider verified it.
   */
  const assertMayLink = async (tenant: TenantContext, user: OrvenUser) => {
    if (user.issuer !== LOCAL_ISSUER) return;
    const theirOrganizations = new Set(
      (await deps.roleAssignments.listForUser(user.id)).map(
        (assignment) => assignment.scope.organizationId,
      ),
    );
    if (theirOrganizations.has(tenant.organizationId)) return;
    const vouched = (await deps.roleAssignments.listForUser(tenant.userId)).some(
      (assignment) =>
        assignment.scope.level === 'organization' &&
        theirOrganizations.has(assignment.scope.organizationId) &&
        roleHasPermission(assignment.role, 'member:manage'),
    );
    if (!vouched) {
      throw new ForbiddenError(
        'This email belongs to an account of another organization; the installation operator can grant access with the admin CLI',
      );
    }
  };

  const members = {
    async list(tenant: TenantContext): Promise<MemberView[]> {
      assertTenantContext(tenant);
      tenant.require('organization:read', organizationScope(tenant.organizationId));
      return toMembers(await deps.roleAssignments.listForOrganization(tenant.organizationId));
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
    ): Promise<MemberView> {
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

      let user = await deps.accounts.findUserByEmail(data.email);
      if (user) {
        if (data.password !== undefined) {
          // Never silently ignore a password the caller expects to be used.
          throw new ConflictError(
            'An account with this email already exists; add it without a password',
            { details: { field: 'password' } },
          );
        }
        await assertMayLink(tenant, user);
      } else {
        if (!isSelfHosted || data.password === undefined) {
          throw new NotFoundError('User', data.email, {
            details: {
              hint: isSelfHosted
                ? 'Provide a display name and an initial password to create a local account'
                : 'The user must sign in through the identity provider first',
            },
          });
        }
        // Whoever creates a local account knows its password, so only
        // organization-wide member managers (owners, admins) may create one.
        if (!tenant.can('member:manage', organizationScope(tenant.organizationId))) {
          throw new ForbiddenError(
            'Only organization owners and admins can create accounts; ask them to add this person',
          );
        }
        passwordIssue(data.password, [data.email, data.displayName ?? ''], ['password']);
        user = await deps.accounts.createLocalUser(
          { id: generateId(), email: data.email, displayName: data.displayName ?? data.email },
          await hash(data.password),
        );
      }
      const existing = await deps.roleAssignments.listForOrganization(tenant.organizationId);
      if (
        existing.some(
          (assignment) =>
            assignment.userId === user.id &&
            assignment.role === role &&
            JSON.stringify(assignment.scope) === JSON.stringify(scope),
        )
      ) {
        throw new ConflictError('The member already has this role');
      }
      const assignment = await deps.roleAssignments.assign({ userId: user.id, role, scope });
      const [view] = await toMembers([assignment]);
      if (!view) throw new InvalidStateError('Member could not be loaded');
      return view;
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
    },

    /** Creates (or reuses) a local user and grants it the owner role. */
    async grantOwner(input: {
      email: string;
      displayName: string;
      password?: string | undefined;
      organizationId: string;
    }): Promise<OrvenUser> {
      requireSelfHosted('Creating local users');
      const email = parse(emailSchema, input.email, 'email');
      let user = await deps.accounts.findUserByEmail(email);
      if (!user) {
        if (input.password === undefined) throw new NotFoundError('User', email);
        passwordIssue(input.password, [email, input.displayName], ['password']);
        user = await deps.accounts.createLocalUser(
          { id: generateId(), email, displayName: input.displayName },
          await hash(input.password),
        );
      }
      const assignments = await deps.roleAssignments.listForUser(user.id);
      const isOwner = assignments.some(
        (assignment) =>
          assignment.role === 'owner' && assignment.scope.organizationId === input.organizationId,
      );
      if (!isOwner) {
        await deps.roleAssignments.assign({
          userId: user.id,
          role: 'owner',
          scope: organizationScope(input.organizationId),
        });
      }
      return user;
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
