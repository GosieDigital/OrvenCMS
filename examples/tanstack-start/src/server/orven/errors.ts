import { OrvenApiError } from '@orven/sdk';
import type { ServiceFailure } from '../services/errors';
import { fail } from '../services/errors';

export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Sign in again.';

/**
 * Maps whatever the SDK threw to a `ServiceFailure` the UI already knows how to show.
 *
 * - `OrvenApiError` carries the server's RFC 9457 problem document. Its `detail` is written for
 *   clients, so it is passed through; `issues` become field errors keyed by their path.
 * - Anything else (DNS failure, refused connection, aborted fetch) becomes `unavailable` with a
 *   generic message: low-level errors can contain hostnames and are not for end users.
 *
 * `fieldName` lets callers translate API paths (`data.seo.metaTitle`) into form field names.
 */
export function toServiceFailure(
  error: unknown,
  fieldName: (path: readonly (string | number)[]) => string | undefined = defaultFieldName,
): ServiceFailure {
  if (!(error instanceof OrvenApiError)) {
    return fail('unavailable', 'The OrvenCMS server could not be reached. Try again shortly.');
  }
  const detail = error.problem?.detail ?? error.message;
  switch (error.status) {
    case 400:
    case 422: {
      const fieldErrors: Record<string, string> = {};
      for (const issue of error.problem?.issues ?? []) {
        const name = fieldName(issue.path);
        if (name && !(name in fieldErrors)) fieldErrors[name] = issue.message;
      }
      return fail(
        'validation',
        detail,
        Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
      );
    }
    case 401:
      // The visitor's OrvenCMS session expired or was revoked (logout elsewhere, password
      // change, operator purge). The server functions turn this into a sign-in redirect.
      return fail('unauthorized', SESSION_EXPIRED_MESSAGE);
    case 403:
      return fail('forbidden', detail);
    case 404:
      return fail('not_found', detail);
    case 409: {
      // Branch on the stable `reason` (ADR 0005), never on the detail text.
      switch (error.reason) {
        case 'slug_taken':
        case 'published_slug_taken': {
          const field = fieldName([error.problem?.details?.field ?? 'slug']);
          const message =
            error.reason === 'slug_taken'
              ? 'Another entry already uses this slug.'
              : 'A published entry already uses this slug.';
          return field
            ? fail('validation', message, { [field]: message })
            : fail('conflict', message);
        }
        case 'stale_revision':
          return fail(
            'conflict',
            'Someone else changed this entry since you opened it. Reload to see their version.',
          );
        case 'media_in_use':
          return fail(
            'conflict',
            'This file is used by content. Remove it from the content first.',
          );
        default:
          return fail('conflict', detail);
      }
    }
    default:
      return fail('unavailable', `OrvenCMS answered with status ${String(error.status)}.`);
  }
}

/** `['data', 'seo', 'metaTitle']` → `seo.metaTitle`; `['title']` → `title`. */
export function defaultFieldName(path: readonly (string | number)[]): string | undefined {
  const segments = path[0] === 'data' ? path.slice(1) : path;
  return segments.length > 0 ? segments.join('.') : undefined;
}

/** Throws a plain `Error` with a client-safe message. Used by read functions (queries). */
export function rethrowSafe(error: unknown): never {
  throw new Error(toServiceFailure(error).message);
}
