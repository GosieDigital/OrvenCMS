import { deleteCookie, getCookie, setCookie } from '@tanstack/react-start/server';

/**
 * Custody of the visitor's OrvenCMS session on the showcase server (backend-for-frontend).
 *
 * OrvenCMS creates, hashes, expires and revokes the session (ADR 0010). The showcase only keeps
 * the token the API issued, plus the session's CSRF token, in one HttpOnly cookie on its own
 * origin, and replays them to the API for this visitor. It adds no token format, session store
 * or expiry of its own. See docs/PHASE-3A-ADR.md.
 */

/** The OrvenCMS session cookie names (`packages/api`): secure and local-HTTP variants. */
export const API_SESSION_COOKIES = ['__Host-orven_session', 'orven_session'] as const;
export type ApiSessionCookie = (typeof API_SESSION_COOKIES)[number];

/** The showcase's own cookie; `__Host-` binds it to this origin over HTTPS. */
export const SESSION_COOKIE = {
  secure: '__Host-orven_showcase_session',
  insecure: 'orven_showcase_session',
};

/**
 * Showcase cookie holding the chosen organization id (a preference, re-checked per request).
 * `__Host-` keeps sibling subdomains from setting it (cookie tossing).
 */
export const ORGANIZATION_COOKIE = {
  secure: '__Host-orven_organization',
  insecure: 'orven_organization',
};

export interface StoredSession {
  /** Which OrvenCMS cookie name the API issued (depends on its `ORVEN_COOKIE_SECURE`). */
  apiCookie: ApiSessionCookie;
  /**
   * The OrvenCMS user the session belongs to, as the login response named them. Not a
   * credential and never used for authorization (the API decides who the token belongs to);
   * it lets the server notice that a tab still shows another account (`TabContextChangedError`).
   */
  userId: string;
  /** The OrvenCMS session token. A credential: never logged, never sent to the browser's JS. */
  token: string;
  /** The session's CSRF token, sent as `X-Orven-CSRF` on unsafe API requests. */
  csrfToken: string;
}

/** Tokens are 32 random bytes in base64url (`generateToken()` in `@orven/auth`). */
const TOKEN = '[A-Za-z0-9_-]{20,200}';
/** OrvenCMS ids are UUIDs (v7). */
export const USER_ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/**
 * `v2.<h|p>.<userId>.<token>.<csrf>`. `v1` values (without the user) from before Phase 3A.1
 * count as no session, so those visitors sign in once more.
 */
const VALUE = new RegExp(`^v2\\.(h|p)\\.(${USER_ID})\\.(${TOKEN})\\.(${TOKEN})$`);

export function encodeSession(session: StoredSession): string {
  const kind = session.apiCookie === '__Host-orven_session' ? 'h' : 'p';
  return `v2.${kind}.${session.userId}.${session.token}.${session.csrfToken}`;
}

/** Parses the cookie value; anything malformed counts as "no session". */
export function decodeSession(value: string | undefined): StoredSession | undefined {
  const match = value === undefined ? null : VALUE.exec(value);
  if (!match) return undefined;
  const [, kind, userId, token, csrfToken] = match;
  if (userId === undefined || token === undefined || csrfToken === undefined) return undefined;
  return {
    apiCookie: kind === 'h' ? '__Host-orven_session' : 'orven_session',
    userId,
    token,
    csrfToken,
  };
}

/**
 * Finds the OrvenCMS session token in the login response's `Set-Cookie` headers. The API never
 * returns it in the body.
 */
export function extractApiSession(
  setCookies: readonly string[],
): { apiCookie: ApiSessionCookie; token: string } | undefined {
  for (const header of setCookies) {
    const [pair] = header.split(';');
    const separator = pair?.indexOf('=') ?? -1;
    if (pair === undefined || separator < 1) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    const apiCookie = API_SESSION_COOKIES.find((candidate) => candidate === name);
    if (apiCookie && new RegExp(`^${TOKEN}$`).test(value)) return { apiCookie, token: value };
  }
  return undefined;
}

export interface CookiePolicy {
  cookieSecure: boolean;
}

export const sessionCookieName = (policy: CookiePolicy) =>
  policy.cookieSecure ? SESSION_COOKIE.secure : SESSION_COOKIE.insecure;

export const organizationCookieName = (policy: CookiePolicy) =>
  policy.cookieSecure ? ORGANIZATION_COOKIE.secure : ORGANIZATION_COOKIE.insecure;

/**
 * Attributes of every showcase cookie. `SameSite=Lax` (not Strict) so that following a link
 * into the showcase still renders the signed-in page; state changes only happen through server
 * functions, which TanStack Start's CSRF middleware restricts to same-origin requests. No
 * `Max-Age`: the cookie ends with the browser session, and OrvenCMS enforces idle and absolute
 * expiry on every request.
 */
export const cookieAttributes = (policy: CookiePolicy) =>
  ({ httpOnly: true, secure: policy.cookieSecure, sameSite: 'lax', path: '/' }) as const;

export function readSession(policy: CookiePolicy): StoredSession | undefined {
  return decodeSession(getCookie(sessionCookieName(policy)));
}

export function writeSession(policy: CookiePolicy, session: StoredSession): void {
  setCookie(sessionCookieName(policy), encodeSession(session), cookieAttributes(policy));
}

/** Forgets the session and the organization preference (logout, expiry, a new login). */
export function clearSession(policy: CookiePolicy): void {
  const attributes = cookieAttributes(policy);
  deleteCookie(sessionCookieName(policy), attributes);
  deleteCookie(organizationCookieName(policy), attributes);
}

export function readOrganizationPreference(policy: CookiePolicy): string | undefined {
  return getCookie(organizationCookieName(policy));
}

export function writeOrganizationPreference(policy: CookiePolicy, organizationId: string): void {
  setCookie(organizationCookieName(policy), organizationId, cookieAttributes(policy));
}
