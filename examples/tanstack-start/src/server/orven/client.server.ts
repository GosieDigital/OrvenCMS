import { getCookie } from '@tanstack/react-start/server';
import { createOrvenClient } from '@orven/sdk';
import type { OrganizationDto, OrvenClient } from '@orven/sdk';
import { WrongModeError, getShowcaseConfig } from '../config.server';
import type { ShowcaseConfig } from '../config.server';

type ConnectedConfig = Extract<ShowcaseConfig, { mode: 'connected' }>;

/** HTTP-only cookie holding the chosen organization id. Separate from the demo's cookie. */
export const ORGANIZATION_COOKIE = 'orven_organization';

export function getConnectedConfig(): ConnectedConfig {
  const config = getShowcaseConfig();
  if (config.mode !== 'connected') throw new WrongModeError('connected');
  return config;
}

/**
 * Builds the SDK client. One bearer token, no cookies and no CSRF state, so a single client per
 * process is safe to share between requests. `fetch` is injectable for tests.
 */
export function buildOrvenClient(
  config: Pick<ConnectedConfig, 'apiUrl' | 'token'>,
  fetchImpl?: typeof globalThis.fetch,
): OrvenClient {
  return createOrvenClient({
    baseUrl: config.apiUrl,
    // A function, so the token is read at request time and never stored on the client object.
    token: () => config.token,
    ...(fetchImpl && { fetch: fetchImpl }),
    onError: (error, request) => {
      // Method, path and status only: never headers (the token) or bodies.
      console.warn(
        `[orven] ${request.method} ${request.path} → ${String(error.status)} ${error.code}` +
          (error.problem?.requestId ? ` (request ${error.problem.requestId})` : ''),
      );
    },
  });
}

let client: OrvenClient | undefined;

export function getOrvenClient(): OrvenClient {
  client ??= buildOrvenClient(getConnectedConfig());
  return client;
}

/** For tests: replaces the process-wide client. */
export function setOrvenClientForTesting(next: OrvenClient | undefined): void {
  client = next;
}

export class NoOrganizationError extends Error {
  constructor() {
    super(
      'The configured token is not a member of any OrvenCMS organization. Grant it a role first.',
    );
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
 * `organizations.list()`, which the OrvenCMS server computes from the token's memberships. Every
 * later call is also authorized by the server itself (404 for non-members, 403 without the
 * permission), so a forged cookie cannot reach another tenant.
 */
export function resolveOrvenContext(): Promise<OrvenContext> {
  return selectOrvenContext(getOrvenClient(), getConnectedConfig(), getCookie(ORGANIZATION_COOKIE));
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
