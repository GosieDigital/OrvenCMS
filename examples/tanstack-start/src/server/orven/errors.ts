import { OrvenApiError } from '@orven/sdk';
import type { ServiceFailure } from '../services/errors';
import { fail } from '../services/errors';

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
      return fail(
        'unauthorized',
        'The OrvenCMS server rejected the configured token. Check ORVEN_TOKEN on the server.',
      );
    case 403:
      return fail('forbidden', detail);
    case 404:
      return fail('not_found', detail);
    case 409: {
      // Stale revisions and unique slugs both answer `code: conflict`, and problem documents
      // carry no details, so the detail text is the only way to tell them apart. The slug
      // messages come from `packages/database/src/repositories/content.ts`.
      const slugField = /\bslug\b/i.test(detail) ? fieldName(['slug']) : undefined;
      return slugField
        ? fail('validation', detail, { [slugField]: detail })
        : fail('conflict', detail);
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
