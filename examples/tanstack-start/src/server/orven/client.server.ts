import { getRequestHeader, getRequestIP } from '@tanstack/react-start/server';
import { createOrvenClient } from '@orven/sdk';
import type { OrganizationDto, OrvenClient } from '@orven/sdk';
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
 * The visitor's address. Without a trusted proxy, the socket peer; behind one, the right-most
 * `X-Forwarded-For` entry (the one that proxy appended), never the client-controlled left-most.
 */
export function visitorAddress(trustProxy: boolean): string | undefined {
  if (trustProxy) {
    const last = getRequestHeader('x-forwarded-for')?.split(',').at(-1)?.trim();
    if (last) return last;
  }
  return getRequestIP();
}

/** Request context forwarded to OrvenCMS for rate limiting and session metadata. */
export function visitorMetadata(config: Pick<ConnectedConfig, 'trustProxy'>) {
  return {
    forwardedFor: visitorAddress(config.trustProxy),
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

/** The SDK client for the current request's visitor. Throws `SignedOutError` without a session. */
export function getRequestOrvenClient(): OrvenClient {
  const config = getConnectedConfig();
  const session = readSession(config);
  if (!session) throw new SignedOutError();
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
  return selectOrvenContext(
    getRequestOrvenClient(),
    getConnectedConfig(),
    readOrganizationPreference(),
  );
}

/** The request-independent part of `resolveOrvenContext`, for tests. */
export async function selectOrvenContext(
  orven: OrvenClient,
  config: Pick<ConnectedConfig, 'defaultOrganizationId' | 'locale'>,
  requestedId: string | undefined,
): Promise<OrvenContext> {
  // `organizations.list()` takes no cursor in the SDK; the server returns every membership.
  const { data: organizations } = await orven.organizations.list();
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
