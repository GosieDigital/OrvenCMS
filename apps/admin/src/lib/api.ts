import { OrvenApiError, createOrvenClient, type FailedRequest, type OrvenClient } from '@orven/sdk';
import { useSettings } from './settings';

/**
 * The single place the admin talks to the server: the typed SDK in cookie
 * session mode. The client is shared per API URL so the CSRF token picked up
 * at sign-in is sent with every unsafe request.
 */

/** Requests whose 401 means "wrong credentials" or "not signed in yet", not "session expired". */
const AUTH_PATHS = ['/v1/auth/login', '/v1/auth/session', '/v1/auth/password', '/v1/setup'];

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

/** Notified when an authenticated request fails with 401 (session expired or revoked). */
export function onSessionExpired(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

export function isSessionExpiry(error: OrvenApiError, request: FailedRequest): boolean {
  return error.status === 401 && !AUTH_PATHS.some((path) => request.path.startsWith(path));
}

const clients = new Map<string, OrvenClient>();

export function getApi(apiUrl: string): OrvenClient {
  let client = clients.get(apiUrl);
  if (!client) {
    client = createOrvenClient({
      baseUrl: apiUrl,
      credentials: 'include',
      onError: (error, request) => {
        if (isSessionExpiry(error, request)) {
          for (const listener of unauthorizedListeners) listener();
        }
      },
    });
    clients.set(apiUrl, client);
  }
  return client;
}

export function useApi(): OrvenClient {
  const { apiUrl } = useSettings();
  return getApi(apiUrl);
}

export interface FieldIssue {
  path: (string | number)[];
  message: string;
}

/** Validation issues of a problem+json response (empty for other errors). */
export function problemIssues(error: unknown): FieldIssue[] {
  return error instanceof OrvenApiError ? (error.problem?.issues ?? []) : [];
}

export function describeError(error: unknown): string {
  if (error instanceof OrvenApiError) {
    if (error.status === 403) {
      return `${error.message} (you do not have permission for this action)`;
    }
    if (error.status === 429) return 'Too many attempts. Please wait a moment and try again.';
    if (error.status >= 500) {
      const id = error.problem?.requestId;
      return `The server could not complete the request${id ? ` (request id ${id})` : ''}.`;
    }
    const issues = problemIssues(error).map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    return [error.message, ...issues].join(' · ');
  }
  if (error instanceof TypeError) return 'The server is not reachable. Check your connection.';
  if (error instanceof Error) return error.message;
  return 'Unexpected error';
}

export function isConflict(error: unknown): boolean {
  return error instanceof OrvenApiError && error.status === 409;
}

/**
 * A save or publish based on an outdated revision (optimistic concurrency).
 * The server reports it as a 409 `conflict`; other conflicts (e.g. duplicate
 * slugs) share the code, so the message is checked as well.
 */
export function isStaleRevision(error: unknown): boolean {
  return (
    error instanceof OrvenApiError &&
    error.status === 409 &&
    error.code === 'conflict' &&
    /changed by someone else/i.test(error.message)
  );
}
