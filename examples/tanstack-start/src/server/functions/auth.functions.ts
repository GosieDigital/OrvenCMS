import { createServerFn } from '@tanstack/react-start';
import { deleteCookie, getRequestHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import { safeRedirect, signInSchema } from '../../lib/orven';
import type { SignInStatus } from '../../lib/orven';
import { getShowcaseMode } from '../config.server';
import type { ServiceResult } from '../services/errors';
import { fail } from '../services/errors';
import {
  buildOrvenClient,
  getConnectedConfig,
  visitorAddress,
  visitorMetadata,
} from '../orven/client.server';
import { getSignInLimiter } from '../orven/signin-limit.server';
import {
  isSessionEnded,
  signIn,
  signOut,
  signOutForTab,
  syncDeviceAfterSignIn,
  type SignOutOutcome,
} from '../orven/auth.server';
import { endSessionIfSignedOut } from '../orven/guard.server';
import { TAB_USER_HEADER } from '../../lib/tab-context';
import {
  organizationCookieName,
  clearDevice,
  clearSession,
  cookieAttributes,
  readDevice,
  readSession,
  writeDevice,
  writeSession,
} from '../orven/session.server';

/**
 * Sign-in, sign-out and session status for connected mode. Every function here is a server
 * function, so TanStack Start's CSRF middleware accepts it only from this origin
 * (`Sec-Fetch-Site`, `Origin` or `Referer`); OrvenCMS then applies its own rate limits, lockout
 * and CSRF checks.
 */

/**
 * The sign-in page's view of the visitor: `signedIn` only when OrvenCMS still accepts their
 * session (checked with `GET /v1/auth/session`, which also slides the idle timeout).
 *
 * Anyone can call this without signing in, so it names no OrvenCMS host or URL: the API may be
 * on an internal address that visitors should not learn. Signed-in pages show the host.
 */
export const getSignInStatusFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<
    { mode: 'demo' } | ({ mode: 'connected'; signedIn: boolean } & SignInStatus)
  > => {
    if (getShowcaseMode() !== 'connected') return { mode: 'demo' };
    const config = getConnectedConfig();
    const meta = visitorMetadata(config);
    const session = readSession(config);
    if (session) {
      try {
        await buildOrvenClient(config, { session, ...meta }).auth.session();
        return {
          mode: 'connected',
          signedIn: true,
          passwordLogin: true,
          setupAvailable: false,
          unreachable: false,
        };
      } catch (error) {
        // Expired or revoked: forget it. Anything else (server down) keeps the cookie.
        if (isSessionEnded(error)) clearSession(config);
      }
    }
    try {
      const setup = await buildOrvenClient(config, meta).setup.status();
      return {
        mode: 'connected',
        signedIn: false,
        passwordLogin: setup.passwordLogin && !setup.setupAvailable,
        setupAvailable: setup.setupAvailable,
        unreachable: false,
      };
    } catch {
      return {
        mode: 'connected',
        signedIn: false,
        passwordLogin: false,
        setupAvailable: false,
        unreachable: true,
      };
    }
  },
);

export const signInFn = createServerFn({ method: 'POST' })
  .validator(signInSchema.extend({ redirect: z.string().max(512).optional() }))
  .handler(async ({ data }): Promise<ServiceResult<{ redirect: string; userId: string }>> => {
    if (getShowcaseMode() !== 'connected') {
      return fail('forbidden', 'The demo has no sign-in.');
    }
    const config = getConnectedConfig();
    // The showcase's own per-visitor pre-limit (S2), in front of OrvenCMS's limits. Keyed by the
    // resolved address, never by a cookie; a successful sign-in gives its slot back.
    const reservation = getSignInLimiter(config).reserve(visitorAddress(config.trustedProxies));
    if (!reservation.ok) {
      // The bucket kind only: addresses stay out of the logs.
      console.warn(`[showcase] sign-in pre-limit reached (${reservation.bucket} bucket)`);
      return fail('unavailable', 'Too many sign-in attempts. Wait a few minutes and try again.');
    }
    const meta = visitorMetadata(config);
    // The known device (ADR-0002) travels only on this sign-in request; a failed sign-in
    // leaves it as it is.
    const result = await signIn(
      config,
      { email: data.email, password: data.password },
      { ...meta, device: readDevice(config) },
    );
    syncDeviceAfterSignIn(result, {
      write: (device, expiresAt) => writeDevice(config, device, expiresAt),
      clear: () => clearDevice(config),
    });
    if (!result.ok) {
      // Only a refused password uses the slot up. An outage, OrvenCMS's own 429 or a malformed
      // request checked no password, so it gives the slot back.
      if (result.code !== 'unauthorized') reservation.release();
      return result;
    }
    reservation.release();

    // Rotation: a sign-in always replaces the previous session, which is ended on the server
    // instead of lingering until it expires.
    const previous = readSession(config);
    if (previous) await signOut(config, previous, meta);
    writeSession(config, result.session);
    // Organization preferences belong to the previous user.
    deleteCookie(organizationCookieName(config), cookieAttributes(config));
    // The user id is not secret (the shell shows it); the page tells other tabs who signed in.
    return { ok: true, redirect: safeRedirect(data.redirect), userId: result.session.userId };
  });

export const signOutFn = createServerFn({ method: 'POST' }).handler(
  async (): Promise<{ ok: true; outcome: SignOutOutcome }> => {
    if (getShowcaseMode() !== 'connected') return { ok: true, outcome: 'already-ended' };
    const config = getConnectedConfig();
    let outcome: SignOutOutcome;
    try {
      ({ outcome } = await signOutForTab(
        config,
        readSession(config),
        getRequestHeader(TAB_USER_HEADER),
        visitorMetadata(config),
      ));
    } catch (error) {
      // A stale tab of another account: send it to /session-changed and keep the cookies,
      // which belong to the browser's current, valid session.
      endSessionIfSignedOut(error);
      throw error;
    }
    // Deleted in every case: the visitor asked to leave this device. The known-device cookie
    // stays (ADR-0002): it starts no session and only protects this browser's next sign-in.
    clearSession(config);
    return { ok: true, outcome };
  },
);
