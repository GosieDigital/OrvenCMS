import { redirect } from '@tanstack/react-router';
import type { SignInReason } from '../../lib/orven';
import type { ServiceFailure } from '../services/errors';
import { SignedOutError, TabContextChangedError, getConnectedConfig } from './client.server';
import { isSessionEnded } from './auth.server';
import { clearSession } from './session.server';

/**
 * Ends the visitor's showcase session and sends them to the sign-in page. Thrown from server
 * functions: route loaders turn it into a redirect, and the query and mutation caches
 * (`src/router.tsx`) navigate for calls made from components.
 */
export function endSession(reason: SignInReason): never {
  clearSession(getConnectedConfig());
  throw redirect({ to: '/sign-in', search: { reason } });
}

/**
 * Re-throws "no session" and "session expired" (401) as a sign-in redirect, and a tab whose
 * account or organization changed as a redirect to `/session-changed`. The latter keeps the
 * cookies: they belong to the browser's current session, which is valid.
 */
export function endSessionIfSignedOut(error: unknown): void {
  if (error instanceof TabContextChangedError) {
    throw redirect({ to: '/session-changed', search: { reason: error.reason } });
  }
  if (error instanceof SignedOutError) endSession('signed-out');
  if (isSessionEnded(error)) endSession('expired');
}

/** The same for results: services report a 401 as `unauthorized`. */
export function endSessionIfUnauthorized<T extends { ok: boolean }>(
  result: T | ServiceFailure,
): T | ServiceFailure {
  if (!result.ok && 'code' in result && result.code === 'unauthorized') endSession('expired');
  return result;
}
