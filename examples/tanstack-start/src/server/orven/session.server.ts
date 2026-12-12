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

/*
 * Known device (ADR-0002, accepted). OrvenCMS marks a browser that signed in successfully as a
 * known device: its sign-ins skip the account lock and the per-IP limit, and the password is
 * still checked. The showcase keeps the API's device token in its own cookie and forwards it on
 * sign-in only. OrvenCMS issues, validates, expires and revokes it; the showcase decides nothing.
 */

/** The OrvenCMS device cookie names (`packages/api`): secure and local-HTTP variants. */
export const API_DEVICE_COOKIES = ['__Host-orven_device', 'orven_device'] as const;
export type ApiDeviceCookie = (typeof API_DEVICE_COOKIES)[number];

/** The showcase's device cookie; `__Host-` binds it to this origin over HTTPS. */
export const DEVICE_COOKIE = {
  secure: '__Host-orven_showcase_device',
  insecure: 'orven_showcase_device',
};

/**
 * Upper bound on how long the showcase keeps a device token, whatever the API says. OrvenCMS
 * devices live 30 days (`DEVICE_POLICY.ttlMs`); a longer expiry would be a parsing error.
 */
export const MAX_DEVICE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * How far past {@link MAX_DEVICE_LIFETIME_MS} an API expiry may lie and still be accepted (then
 * capped). The API stamps its own clock; a few minutes of clock difference between the API and
 * the showcase must not switch the known device off. Anything further out is refused as bogus.
 */
export const DEVICE_CLOCK_SKEW_MS = 10 * 60 * 1000;

export interface StoredDevice {
  /** Which OrvenCMS cookie name the API issued, so it is forwarded under that name. */
  apiCookie: ApiDeviceCookie;
  /** The OrvenCMS device token. A credential: never logged, never sent to the browser's JS. */
  token: string;
}

/** `v1.<h|p>.<token>`: no account, no user id, nothing but the opaque token. */
const DEVICE_VALUE = new RegExp(`^v1\\.(h|p)\\.(${TOKEN})$`);

export function encodeDevice(device: StoredDevice): string {
  return `v1.${device.apiCookie === '__Host-orven_device' ? 'h' : 'p'}.${device.token}`;
}

/** Parses the cookie value; anything malformed counts as "no device". */
export function decodeDevice(value: string | undefined): StoredDevice | undefined {
  const match = value === undefined ? null : DEVICE_VALUE.exec(value);
  const token = match?.[2];
  if (!match || token === undefined) return undefined;
  return { apiCookie: match[1] === 'h' ? '__Host-orven_device' : 'orven_device', token };
}

/**
 * Finds the device cookie in the login response's `Set-Cookie` headers and its expiry. Only a
 * value with a valid token and a future expiry is accepted: without a known end, the showcase
 * could outlive the API's device. The expiry is capped at {@link MAX_DEVICE_LIFETIME_MS} from
 * now; one more than {@link DEVICE_CLOCK_SKEW_MS} beyond that is refused.
 */
export function extractApiDevice(
  setCookies: readonly string[],
  now: Date = new Date(),
): { device: StoredDevice; expiresAt: Date } | undefined {
  for (const header of setCookies) {
    const [pair, ...attributes] = header.split(';');
    const separator = pair?.indexOf('=') ?? -1;
    if (pair === undefined || separator < 1) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    const apiCookie = API_DEVICE_COOKIES.find((candidate) => candidate === name);
    if (!apiCookie || !new RegExp(`^${TOKEN}$`).test(value)) continue;
    const expiresAt = cookieExpiry(attributes, now);
    const latest = now.getTime() + MAX_DEVICE_LIFETIME_MS;
    if (
      expiresAt === undefined ||
      expiresAt.getTime() <= now.getTime() ||
      expiresAt.getTime() > latest + DEVICE_CLOCK_SKEW_MS
    ) {
      continue;
    }
    return {
      device: { apiCookie, token: value },
      expiresAt: new Date(Math.min(expiresAt.getTime(), latest)),
    };
  }
  return undefined;
}

/** The earlier of `Max-Age` and `Expires` (RFC 6265: `Max-Age` wins; the earlier is stricter). */
function cookieExpiry(attributes: readonly string[], now: Date): Date | undefined {
  let expires: Date | undefined;
  let maxAge: Date | undefined;
  for (const attribute of attributes) {
    const separator = attribute.indexOf('=');
    if (separator < 0) continue;
    const key = attribute.slice(0, separator).trim().toLowerCase();
    const value = attribute.slice(separator + 1).trim();
    if (key === 'expires') {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) expires = parsed;
    } else if (key === 'max-age' && /^-?\d{1,10}$/.test(value)) {
      maxAge = new Date(now.getTime() + Number(value) * 1000);
    }
  }
  if (expires && maxAge) return expires < maxAge ? expires : maxAge;
  return maxAge ?? expires;
}

export const deviceCookieName = (policy: CookiePolicy) =>
  policy.cookieSecure ? DEVICE_COOKIE.secure : DEVICE_COOKIE.insecure;

/**
 * `SameSite=Strict`: only the sign-in server function reads it, always a same-origin POST.
 * `Expires` is the API's: the cookie never outlives the OrvenCMS device.
 */
export const deviceCookieAttributes = (policy: CookiePolicy, expiresAt?: Date) =>
  ({
    httpOnly: true,
    secure: policy.cookieSecure,
    sameSite: 'strict',
    path: '/',
    ...(expiresAt && { expires: expiresAt }),
  }) as const;

export function readDevice(policy: CookiePolicy): StoredDevice | undefined {
  return decodeDevice(getCookie(deviceCookieName(policy)));
}

export function writeDevice(policy: CookiePolicy, device: StoredDevice, expiresAt: Date): void {
  setCookie(
    deviceCookieName(policy),
    encodeDevice(device),
    deviceCookieAttributes(policy, expiresAt),
  );
}

export function clearDevice(policy: CookiePolicy): void {
  deleteCookie(deviceCookieName(policy), deviceCookieAttributes(policy));
}
