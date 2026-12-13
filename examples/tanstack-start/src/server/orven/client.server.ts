import { getRequestHeader, getRequestIP } from '@tanstack/react-start/server';
import { createOrvenClient } from '@orven/sdk';
import type { OrganizationDto, OrvenClient } from '@orven/sdk';
import { z } from 'zod';
import { TAB_ORGANIZATION_HEADER, TAB_USER_HEADER } from '../../lib/tab-context';
import { resolveClientIp, UNKNOWN_CLIENT_IP } from '../client-ip.server';
import type { TrustedProxies } from '../client-ip.server';
import { WrongModeError, getShowcaseConfig } from '../config.server';
import type { ShowcaseConfig } from '../config.server';
import { readOrganizationPreference, readSession } from './session.server';
import type { StoredSession } from './session.server';

export type ConnectedConfig = Extract<ShowcaseConfig, { mode: 'connected' }>;

export function getConnectedConfig(): ConnectedConfig {
  const config = getShowcaseConfig();
  if (config.mode !== 'connected') throw new WrongModeError('connected');
  return config;
}

export interface ClientOptions {
  /** The visitor's OrvenCMS session. Omitted only for sign-in itself. */
  session?: StoredSession | undefined;
  /** The visitor's address, forwarded so OrvenCMS rate-limits per visitor (`ORVEN_TRUSTED_PROXIES`). */
  forwardedFor?: string | undefined;
  /** The visitor's user agent, which OrvenCMS records on new sessions. */
  userAgent?: string | undefined;
  fetch?: typeof globalThis.fetch | undefined;
}

/**
 * Builds an SDK client that acts as one visitor: their OrvenCMS session travels as the API's
 * session cookie, and the SDK adds their CSRF token to unsafe requests. Built per request and
 * never shared, so no visitor can act with another's session. `fetch` is injectable for tests.
 */
export function buildOrvenClient(
  config: Pick<ConnectedConfig, 'apiUrl'>,
  options: ClientOptions = {},
): OrvenClient {
  const headers: Record<string, string> = {};
  if (options.session) {
    headers.cookie = `${options.session.apiCookie}=${options.session.token}`;
  }
  if (options.forwardedFor) headers['x-forwarded-for'] = options.forwardedFor;
  if (options.userAgent) headers['user-agent'] = options.userAgent.slice(0, 300);
  return createOrvenClient({
    baseUrl: config.apiUrl,
    headers,
    ...(options.session && { csrfToken: options.session.csrfToken }),
    ...(options.fetch && { fetch: options.fetch }),
    onError: (error, request) => {
      // Method, path and status only: never headers (the session) or bodies (passwords).
      console.warn(
        `[orven] ${request.method} ${request.path} → ${String(error.status)} ${error.code}` +
          (error.problem?.requestId ? ` (request ${error.problem.requestId})` : ''),
      );
    },
  });
}

/**
 * The visitor's address, resolved through the trusted-proxy allowlist (`client-ip.server.ts`):
 * the socket peer, unless that peer is a listed proxy, in which case `X-Forwarded-For` is walked
 * from the right. A header from any other peer is ignored, so it cannot be spoofed.
 * `UNKNOWN_CLIENT_IP` when the peer address is not available.
 */
export function visitorAddress(trustedProxies: TrustedProxies): string {
  return resolveClientIp(getRequestIP(), getRequestHeader('x-forwarded-for'), trustedProxies);
}

/**
 * Request context forwarded to OrvenCMS for rate limiting and session metadata. An unknown
 * address is not forwarded: OrvenCMS then counts the request against the showcase's own address,
 * a shared and therefore stricter budget.
 */
export function visitorMetadata(config: Pick<ConnectedConfig, 'trustedProxies'>) {
  const visitor = visitorAddress(config.trustedProxies);
  return {
    forwardedFor: visitor === UNKNOWN_CLIENT_IP ? undefined : visitor,
    userAgent: getRequestHeader('user-agent'),
  };
}

/** No showcase session cookie (never signed in, signed out, or a malformed cookie). */
export class SignedOutError extends Error {
  constructor() {
    super('Sign in to continue.');
    this.name = 'SignedOutError';
  }
}

/**
 * The tab that sent this request no longer matches the server's view: the session belongs to
 * another user (`account`), or the tab's organization is not one of the user's memberships
 * (`workspace`). The request is refused, never redirected to other data. `guard.server.ts`
 * turns it into a redirect to `/session-changed`.
 */
export class TabContextChangedError extends Error {
  constructor(readonly reason: 'account' | 'workspace') {
    super(
      reason === 'account'
        ? 'This tab belongs to another account.'
        : 'This tab’s organization is not available.',
    );
    this.name = 'TabContextChangedError';
  }
}

/** Refuses a request from a tab that shows another user than the session in the cookie. */
export function assertTabUser(session: StoredSession, tabUserId: string | undefined): void {
  if (tabUserId !== undefined && tabUserId !== session.userId) {
    throw new TabContextChangedError('account');
  }
}

/** The SDK client for the current request's visitor. Throws `SignedOutError` without a session. */
export function getRequestOrvenClient(): OrvenClient {
  const config = getConnectedConfig();
  const session = readSession(config);
  if (!session) throw new SignedOutError();
  assertTabUser(session, getRequestHeader(TAB_USER_HEADER));
  return buildOrvenClient(config, { session, ...visitorMetadata(config) });
}

export class NoOrganizationError extends Error {
  constructor() {
    super('Your OrvenCMS account is not a member of any organization. Ask an owner to add you.');
    this.name = 'NoOrganizationError';
  }
}

export interface OrvenContext {
  client: OrvenClient;
  organization: OrganizationDto;
  organizations: OrganizationDto[];
  locale: string;
}

/**
 * Resolves the active organization for one request.
 *
 * The id from the cookie is only a preference. It is used only when the organization appears in
 * `organizations.list()`, which the OrvenCMS server computes from the signed-in user's
 * memberships. Every later call is also authorized by the server itself (404 for non-members,
 * 403 without the permission), so a forged cookie cannot reach another tenant.
 */
export function resolveOrvenContext(): Promise<OrvenContext> {
  const config = getConnectedConfig();
  const tabOrganization = getRequestHeader(TAB_ORGANIZATION_HEADER);
  return selectOrvenContext(
    getRequestOrvenClient(),
    config,
    tabOrganization ?? readOrganizationPreference(config),
    { strict: tabOrganization !== undefined },
  );
}

/**
 * The request-independent part of `resolveOrvenContext`, for tests.
 *
 * `strict` (the id came from the tab, not the cookie): the organization must be one of the
 * user's memberships, otherwise `TabContextChangedError('workspace')`. Falling back to another
 * organization would let the tab show or write the wrong one.
 */
export async function selectOrvenContext(
  orven: OrvenClient,
  config: Pick<ConnectedConfig, 'defaultOrganizationId' | 'locale'>,
  requestedId: string | undefined,
  options: { strict?: boolean } = {},
): Promise<OrvenContext> {
  if (options.strict && !z.uuid().safeParse(requestedId).success) {
    throw new TabContextChangedError('workspace');
  }
  // `organizations.list()` takes no cursor in the SDK; the server returns every membership.
  const { data: organizations } = await orven.organizations.list();
  if (options.strict && !organizations.some((o) => o.id === requestedId)) {
    throw new TabContextChangedError('workspace');
  }
  const organization =
    organizations.find((o) => o.id === requestedId) ??
    organizations.find((o) => o.id === config.defaultOrganizationId) ??
    organizations[0];
  if (!organization) throw new NoOrganizationError();
  return {
    client: orven,
    organization,
    organizations,
    locale: config.locale ?? organization.defaultLocale,
  };
}
