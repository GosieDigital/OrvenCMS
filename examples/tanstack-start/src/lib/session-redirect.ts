import { redirect } from '@tanstack/react-router';
import type { AnyRedirect } from '@tanstack/react-router';
import { SIGN_IN_REASONS, safeRedirect } from './orven';
import type { SignInReason } from './orven';

/** The `reason` of a redirect to the sign-in page, or undefined for any other redirect. */
export function signInReason(error: AnyRedirect): SignInReason | undefined {
  const { to, search } = error.options as { to?: unknown; search?: unknown };
  if (to !== '/sign-in') return undefined;
  const reason =
    search !== null && typeof search === 'object' && 'reason' in search ? search.reason : undefined;
  return SIGN_IN_REASONS.find((known) => known === reason) ?? 'signed-out';
}

/**
 * A redirect to `/session-changed`: another tab signed in to another account, or this tab's
 * organization is no longer one of the user's memberships (`TabContextChangedError`).
 */
export function isSessionChanged(error: AnyRedirect): boolean {
  return (error.options as { to?: unknown }).to === '/session-changed';
}

/**
 * Adds the current location to a sign-in redirect thrown by a server function (which does not
 * know the page). Other redirects pass through unchanged.
 */
export function withReturnPath(error: AnyRedirect, href: string): AnyRedirect {
  const reason = signInReason(error);
  if (!reason) return error;
  return redirect({ to: '/sign-in', search: { reason, redirect: safeRedirect(href) } });
}
