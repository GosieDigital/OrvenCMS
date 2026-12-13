import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { AccountsService, AuthenticatedSession } from '@orven/accounts';
import { AuthenticationError } from '@orven/core';
import { ROLES, PERMISSIONS } from '@orven/permissions';
import type { RoleAssignmentRepository } from '@orven/permissions';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses, problemSchema, rateLimitResponse } from '../problem.js';
import type { RateLimiter } from '../security.js';
import { jsonBody, jsonResponse, security } from './helpers.js';

const tags = ['Authentication'];

const SetupStatus = z
  .object({
    deploymentMode: z.enum(['self-hosted', 'cloud']),
    installed: z.boolean(),
    setupAvailable: z.boolean(),
    requiresSetupToken: z.boolean(),
    passwordLogin: z.boolean(),
  })
  .meta({ id: 'SetupStatus' });

const Address = z.object({
  line1: z.string(),
  line2: z.string().nullable().optional(),
  postalCode: z.string(),
  city: z.string(),
  region: z.string().nullable().optional(),
  countryCode: z.string(),
});

const SetupRequest = z
  .object({
    admin: z.object({
      name: z.string().min(1).max(120),
      email: z.email(),
      password: z.string().min(1).max(256),
    }),
    organization: z.object({ name: z.string().min(1).max(200), slug: z.string().optional() }),
    brand: z
      .object({ name: z.string().min(1).max(200) })
      .nullable()
      .optional(),
    location: z
      .object({ name: z.string().min(1).max(200), address: Address })
      .nullable()
      .optional(),
    defaultLocale: z.string(),
    timeZone: z.string(),
    setupToken: z.string().max(200).optional(),
  })
  .meta({ id: 'SetupRequest' });

const UserView = z
  .object({ id: z.string(), email: z.string().nullable(), displayName: z.string().nullable() })
  .meta({ id: 'CurrentUser' });

const Membership = z.object({
  id: z.string(),
  organizationId: z.string(),
  role: z.enum(ROLES as [string, ...string[]]),
  scope: z.object({
    level: z.enum(['organization', 'brand', 'location']),
    organizationId: z.string(),
    brandId: z.string().optional(),
    locationId: z.string().optional(),
  }),
});

const SessionView = z
  .object({
    user: UserView,
    authMethod: z.enum(['session', 'bearer', 'cloud', 'system']),
    /** Send back in the X-Orven-CSRF header on unsafe requests (cookie sessions). */
    csrfToken: z.string().nullable(),
    expiresAt: z.string().nullable(),
    memberships: z.array(Membership),
    permissions: z
      .array(z.enum(PERMISSIONS as unknown as [string, ...string[]]))
      .describe(
        'All permissions known to the server (for UI labels); effective permissions come from /organizations/{id}/access',
      ),
  })
  .meta({ id: 'Session' });

const LoginRequest = z
  .object({ email: z.email(), password: z.string().min(1).max(256) })
  .meta({ id: 'LoginRequest' });

const ChangePasswordRequest = z
  .object({ currentPassword: z.string().min(1).max(256), newPassword: z.string().min(1).max(256) })
  .meta({ id: 'ChangePasswordRequest' });

const setupStatusRoute = createRoute({
  method: 'get',
  path: '/setup/status',
  tags,
  summary: 'Installation status (public)',
  responses: { 200: jsonResponse(SetupStatus, 'Status') },
});

const setupRoute = createRoute({
  method: 'post',
  path: '/setup',
  tags,
  summary: 'Complete the first-run setup (self-hosted, once)',
  description:
    'Creates the first administrator, the organization and optionally a brand and location in one transaction, then signs the administrator in. Returns 409 once installed. Not available in cloud mode.',
  request: { body: jsonBody(SetupRequest, 'Initial setup') },
  responses: {
    201: jsonResponse(SessionView, 'Setup complete; a session cookie is set'),
    ...errorResponses,
    ...conflictResponse,
    ...rateLimitResponse,
  },
});

const loginRoute = createRoute({
  method: 'post',
  path: '/auth/login',
  tags,
  summary: 'Sign in with email and password (self-hosted)',
  description:
    'Sets a session cookie and a known-device cookie. Failed attempts are limited per client ' +
    'address and lock the account after repeated failures; a browser that presents a valid ' +
    'known-device cookie for the account is exempt from both, so the owner can still sign in ' +
    'while someone else is guessing. A known device is revoked after repeated failures and when ' +
    'the password changes.',
  request: { body: jsonBody(LoginRequest, 'Credentials') },
  responses: {
    200: jsonResponse(SessionView, 'Signed in; a session cookie is set'),
    ...errorResponses,
    ...conflictResponse,
    ...rateLimitResponse,
  },
});

const logoutRoute = createRoute({
  method: 'post',
  path: '/auth/logout',
  tags,
  security,
  summary: 'Sign out (ends the cookie session)',
  responses: { 204: { description: 'Signed out' }, ...errorResponses },
});

const sessionRoute = createRoute({
  method: 'get',
  path: '/auth/session',
  tags,
  security,
  summary: 'The current user, memberships and CSRF token',
  responses: { 200: jsonResponse(SessionView, 'Current session'), ...errorResponses },
});

const changePasswordRoute = createRoute({
  method: 'post',
  path: '/auth/password',
  tags,
  security,
  summary: 'Change the password and sign out all other sessions',
  request: { body: jsonBody(ChangePasswordRequest, 'Passwords') },
  responses: { 204: { description: 'Changed' }, ...errorResponses, ...rateLimitResponse },
});

export interface AuthRouteOptions {
  accounts: AccountsService;
  roleAssignments: RoleAssignmentRepository;
  cookieName: string;
  deviceCookieName: string;
  secureCookies: boolean;
  loginLimiter: RateLimiter;
  setupLimiter: RateLimiter;
  clientIp: (c: Context<ApiEnv>) => string;
}

export function setSessionCookie(
  c: Context<ApiEnv>,
  options: Pick<AuthRouteOptions, 'cookieName' | 'secureCookies'>,
  token: string,
  expiresAt: Date,
): void {
  setCookie(c, options.cookieName, token, {
    httpOnly: true,
    secure: options.secureCookies,
    sameSite: 'Strict',
    path: '/',
    expires: expiresAt,
  });
}

function setDeviceCookie(
  c: Context<ApiEnv>,
  options: Pick<AuthRouteOptions, 'deviceCookieName' | 'secureCookies'>,
  device: { token: string; expiresAt: Date },
): void {
  setCookie(c, options.deviceCookieName, device.token, {
    httpOnly: true,
    secure: options.secureCookies,
    sameSite: 'Strict',
    path: '/',
    expires: device.expiresAt,
  });
}

async function sessionView(
  roleAssignments: RoleAssignmentRepository,
  authenticated: { user: { id: string; email: string | null; displayName: string | null } },
  session: AuthenticatedSession['session'] | undefined,
  authMethod: 'session' | 'bearer' | 'cloud' | 'system',
) {
  const assignments = await roleAssignments.listForUser(authenticated.user.id);
  return {
    user: {
      id: authenticated.user.id,
      email: authenticated.user.email,
      displayName: authenticated.user.displayName,
    },
    authMethod,
    csrfToken: session?.csrfToken ?? null,
    expiresAt: session
      ? new Date(
          Math.min(session.expiresAt.getTime(), session.idleExpiresAt.getTime()),
        ).toISOString()
      : null,
    memberships: assignments.map((assignment) => ({
      id: assignment.id,
      organizationId: assignment.scope.organizationId,
      role: assignment.role,
      scope: assignment.scope,
    })),
    permissions: [...PERMISSIONS],
  };
}

/** Public routes: setup status, setup and login. */
export function publicAuthRoutes(options: AuthRouteOptions) {
  const { accounts } = options;
  return new OpenAPIHono<ApiEnv>()
    .openapi(setupStatusRoute, async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await accounts.setup.status(), 200);
    })
    .openapi(setupRoute, async (c) => {
      await options.setupLimiter.hit(`setup:${options.clientIp(c)}`);
      const { setupToken, ...input } = c.req.valid('json');
      await accounts.setup.complete(input, { setupToken });
      c.get('logger').info('installation setup completed');
      const login = await accounts.sessions.login(
        { email: input.admin.email, password: input.admin.password },
        { userAgent: c.req.header('user-agent') ?? null },
      );
      setSessionCookie(c, options, login.token, login.session.expiresAt);
      setDeviceCookie(c, options, login.device);
      return c.json(
        await sessionView(options.roleAssignments, login, login.session, 'session'),
        201,
      );
    })
    .openapi(loginRoute, async (c) => {
      const credentials = c.req.valid('json');
      const ip = options.clientIp(c);
      // SEC-05 (P3-09): every attempt is counted before the password check
      // and a success is refunded, so only failures use up the budget, even in
      // a concurrent burst. Known devices of the account are exempt. There is
      // no per-email limiter: the account lock (reserved before the check too)
      // bounds guessing, and the known device keeps the owner in.
      const login = await accounts.sessions.login(credentials, {
        userAgent: c.req.header('user-agent') ?? null,
        deviceToken: getCookie(c, options.deviceCookieName) ?? null,
        limiter: {
          reserve: () => options.loginLimiter.hit(`login-ip:${ip}`),
          release: () => options.loginLimiter.refund(`login-ip:${ip}`),
        },
      });
      c.get('logger').info('user signed in', { userId: login.user.id });
      setSessionCookie(c, options, login.token, login.session.expiresAt);
      setDeviceCookie(c, options, login.device);
      return c.json(
        await sessionView(options.roleAssignments, login, login.session, 'session'),
        200,
      );
    });
}

/** Routes that need an authenticated caller. */
export function sessionRoutes(options: AuthRouteOptions) {
  const { accounts } = options;
  return new OpenAPIHono<ApiEnv>()
    .openapi(logoutRoute, async (c) => {
      const session = c.get('session');
      if (session) await accounts.sessions.end(session.session.id);
      deleteCookie(c, options.cookieName, { path: '/', secure: options.secureCookies });
      return c.body(null, 204);
    })
    .openapi(sessionRoute, async (c) => {
      c.header('cache-control', 'no-store');
      const session = c.get('session');
      const actor = c.get('actor');
      const user = session?.user ?? (await accounts.users.findById(actor.userId));
      if (!user) throw new AuthenticationError();
      return c.json(
        await sessionView(
          options.roleAssignments,
          { user },
          session?.session,
          c.get('auth').method,
        ),
        200,
      );
    })
    .openapi(changePasswordRoute, async (c) => {
      const session = c.get('session');
      if (!session) throw new AuthenticationError('Password changes require a session sign-in');
      await options.loginLimiter.hit(`password:${session.user.id}`);
      await accounts.sessions.changePassword(session, c.req.valid('json'));
      return c.body(null, 204);
    });
}

export { problemSchema };
