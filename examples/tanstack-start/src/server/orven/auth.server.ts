import { OrvenApiError } from '@orven/sdk';
import type { SessionDto } from '@orven/sdk';
import type { ServiceResult } from '../services/errors';
import { fail } from '../services/errors';
import { TabContextChangedError, assertTabUser, buildOrvenClient } from './client.server';
import type { ClientOptions, ConnectedConfig } from './client.server';
import { USER_ID, extractApiDevice, extractApiSession } from './session.server';
import type { StoredDevice, StoredSession } from './session.server';

/**
 * Sign-in and sign-out against OrvenCMS. The API does all of the work (password check, lockout,
 * rate limits, session creation and revocation); these functions only carry the result.
 */

export type SignInResult = ServiceResult<{
  session: StoredSession;
  user: SessionDto['user'];
  /**
   * The known-device token OrvenCMS set on this sign-in, with its expiry (ADR-0002), or `null`
   * when it set none: the caller then forgets the stored device.
   */
  device: { device: StoredDevice; expiresAt: Date } | null;
}>;

const LOGIN_PATH = '/v1/auth/login';

/**
 * Adds the known-device token as the API's device cookie, but only to `POST /v1/auth/login`
 * (ADR-0002). Every other request is returned unchanged, so the token cannot reach another
 * endpoint even if the sign-in client someday makes more than one call.
 */
export function withDeviceCookie(request: Request, device: StoredDevice | undefined): Request {
  if (!device || request.method !== 'POST') return request;
  if (!new URL(request.url).pathname.endsWith(LOGIN_PATH)) return request;
  const headers = new Headers(request.headers);
  headers.set('cookie', `${device.apiCookie}=${device.token}`);
  return new Request(request, { headers });
}

/**
 * Signs a visitor in with `POST /v1/auth/login` through the SDK. The SDK's `fetch` hook reads
 * the session token from `Set-Cookie` (the API never puts it in the body); the CSRF token comes
 * from the response body. Every call creates a new OrvenCMS session, so a session id can never
 * be fixed by the visitor.
 *
 * `device` is the browser's known-device token (ADR-0002). It is added as the API's device
 * cookie to `POST /v1/auth/login` only; OrvenCMS alone decides whether it is valid, belongs to
 * this account, and exempts the attempt from its lockout. It never replaces the password.
 */
export async function signIn(
  config: Pick<ConnectedConfig, 'apiUrl'>,
  credentials: { email: string; password: string },
  options: Omit<ClientOptions, 'session'> & { device?: StoredDevice | undefined } = {},
): Promise<SignInResult> {
  const { device, ...clientOptions } = options;
  const baseFetch = clientOptions.fetch ?? globalThis.fetch.bind(globalThis);
  let setCookies: string[] = [];
  const capturingFetch: typeof globalThis.fetch = async (input, init) => {
    const response = await baseFetch(withDeviceCookie(new Request(input, init), device));
    setCookies = response.headers.getSetCookie();
    return response;
  };
  const client = buildOrvenClient(config, { ...clientOptions, fetch: capturingFetch });
  try {
    const session = await client.auth.login(credentials);
    const issued = extractApiSession(setCookies);
    if (!issued || !session.csrfToken) {
      // The API answered 200 without a usable cookie session (e.g. a proxy stripped Set-Cookie).
      return fail('unavailable', 'OrvenCMS did not start a session. Check the API URL and proxy.');
    }
    if (!new RegExp(`^${USER_ID}$`).test(session.user.id)) {
      // The cookie could not hold it (see `decodeSession`), so the sign-in would not stick.
      return fail('unavailable', 'OrvenCMS answered with an unexpected user id.');
    }
    return {
      ok: true,
      session: { ...issued, userId: session.user.id, csrfToken: session.csrfToken },
      user: session.user,
      device: extractApiDevice(setCookies) ?? null,
    };
  } catch (error) {
    return signInFailure(error);
  }
}

/**
 * Keeps the browser's device cookie in step with OrvenCMS after a sign-in attempt (ADR-0002):
 * a success stores the device the API set (new, or the same one with the same expiry) or
 * forgets ours when it set none; a failure leaves it untouched. Sign-out never calls this.
 */
export function syncDeviceAfterSignIn(
  result: SignInResult,
  cookie: {
    write: (device: StoredDevice, expiresAt: Date) => void;
    clear: () => void;
  },
): void {
  if (!result.ok) return;
  if (result.device) cookie.write(result.device.device, result.device.expiresAt);
  else {
    // The API sent no usable device cookie (none, or an expiry the showcase refuses). Logged
    // without values, so a broken device setup is visible instead of silently off.
    console.warn('[showcase] sign-in returned no usable known-device cookie; cleared it');
    cookie.clear();
  }
}

function signInFailure(error: unknown) {
  if (!(error instanceof OrvenApiError)) {
    return fail('unavailable', 'The OrvenCMS server could not be reached. Try again shortly.');
  }
  switch (error.code) {
    // Unknown email, wrong password and locked accounts answer alike, by design.
    case 'unauthenticated':
      return fail('unauthorized', 'Invalid email or password.');
    case 'too_many_requests':
      return fail('unavailable', 'Too many sign-in attempts. Wait a few minutes and try again.');
    case 'validation_failed':
      return fail('validation', 'Enter a valid email address and password.');
    // Cloud deployments have no password login (OIDC only); see docs/AUTHENTICATION.md.
    case 'invalid_state':
      return fail(
        'forbidden',
        'Password sign-in is not available on this OrvenCMS deployment. ' +
          'The showcase supports self-hosted OrvenCMS only.',
      );
    default:
      return fail('unavailable', `OrvenCMS answered with status ${String(error.status)}.`);
  }
}

/**
 * What happened to the OrvenCMS session on sign-out: `revoked` (ended now), `already-ended` (the
 * API answered 401), or `unconfirmed` (the API could not be reached or refused, so the session
 * may stay valid until it expires). The caller deletes the cookie in every case.
 */
export type SignOutOutcome = 'revoked' | 'already-ended' | 'unconfirmed';

/** Ends the visitor's OrvenCMS session on the server (`POST /v1/auth/logout`, with CSRF). */
export async function signOut(
  config: Pick<ConnectedConfig, 'apiUrl'>,
  session: StoredSession,
  options: Omit<ClientOptions, 'session'> = {},
): Promise<{ outcome: SignOutOutcome }> {
  try {
    await buildOrvenClient(config, { ...options, session }).auth.logout();
    return { outcome: 'revoked' };
  } catch (error) {
    return { outcome: isSessionEnded(error) ? 'already-ended' : 'unconfirmed' };
  }
}

/**
 * Sign-out requested by one tab. A tab that still shows another account than the cookie's
 * session (it missed a sign-in in another tab) must not end that other account's session, so
 * the tab's user is checked first: a mismatch throws `TabContextChangedError` and revokes
 * nothing. A request that names no user is refused the same way: the only sign-out control
 * sits in the app shell, which pins the tab's user before it renders, so a request without one
 * did not come from a tab that knows whose session it is ending.
 */
export async function signOutForTab(
  config: Pick<ConnectedConfig, 'apiUrl'>,
  session: StoredSession | undefined,
  tabUserId: string | undefined,
  options: Omit<ClientOptions, 'session'> = {},
): Promise<{ outcome: SignOutOutcome }> {
  if (!session) return { outcome: 'already-ended' };
  if (tabUserId === undefined) throw new TabContextChangedError('account');
  assertTabUser(session, tabUserId);
  return signOut(config, session, options);
}

/** True for failures that mean "this visitor's session is gone": sign in again. */
export function isSessionEnded(error: unknown): boolean {
  return error instanceof OrvenApiError && error.status === 401;
}
