/**
 * Consistent error classes for every OrvenCMS package.
 *
 * Errors carry a stable machine-readable `code`. Transport layers (e.g. the REST
 * API) map codes to protocol details such as HTTP status codes – core never
 * knows about HTTP.
 */

export type ErrorCode =
  | 'validation_failed'
  | 'not_found'
  | 'conflict'
  | 'precondition_failed'
  | 'unauthenticated'
  | 'forbidden'
  | 'invalid_state'
  | 'too_many_requests'
  | 'configuration_invalid'
  | 'unavailable'
  | 'internal';

export interface ValidationIssue {
  /** Path to the offending value, e.g. `["address", "city"]`. */
  path: readonly (string | number)[];
  message: string;
}

export interface OrvenErrorOptions {
  cause?: unknown;
  /** Internal context for logs and callers in-process. Never sent to API clients as a whole. */
  details?: Record<string, unknown>;
  /**
   * Stable, machine-readable refinement of `code` (snake_case), e.g. `slug_taken` for a
   * `conflict`. Part of the public API contract: transports expose it to clients.
   */
  reason?: string;
}

export class OrvenError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly reason: string | undefined;

  constructor(code: ErrorCode, message: string, options: OrvenErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.details = options.details;
    this.reason = options.reason;
  }
}

export class ValidationError extends OrvenError {
  readonly issues: readonly ValidationIssue[];

  constructor(
    message: string,
    issues: readonly ValidationIssue[],
    options: OrvenErrorOptions = {},
  ) {
    super('validation_failed', message, options);
    this.issues = issues;
  }
}

export class NotFoundError extends OrvenError {
  constructor(resource: string, id?: string, options: OrvenErrorOptions = {}) {
    super(
      'not_found',
      id === undefined ? `${resource} not found` : `${resource} "${id}" not found`,
      {
        ...options,
        details: { resource, ...(id === undefined ? {} : { id }), ...options.details },
      },
    );
  }
}

/**
 * Stable reasons for `conflict` errors (409). Clients branch on these, never on the
 * message text.
 */
export const CONFLICT_REASONS = [
  /** The slug is used by another draft entry of the same type and locale. */
  'slug_taken',
  /** The slug is used by another published entry. */
  'published_slug_taken',
  /** The entry changed since the caller read it (optimistic concurrency). */
  'stale_revision',
  /** The document already exists in that locale. */
  'locale_exists',
  /** A single-type entry already exists. */
  'single_entry_exists',
  /** A media file is still referenced by content. */
  'media_in_use',
  /** A unique value (e.g. email address) is already taken. */
  'already_exists',
  /** A referenced record does not exist or is still referenced. */
  'reference_conflict',
] as const;
export type ConflictReason = (typeof CONFLICT_REASONS)[number];

export class ConflictError extends OrvenError {
  declare readonly reason: ConflictReason | undefined;

  constructor(message: string, options: OrvenErrorOptions & { reason?: ConflictReason } = {}) {
    super('conflict', message, options);
  }
}

/**
 * A precondition the caller stated did not hold, e.g. an `If-Match` revision
 * that is no longer current (HTTP 412). An implicit lost-update conflict that
 * the caller could not have stated is a {@link ConflictError} instead.
 */
export class PreconditionFailedError extends OrvenError {
  constructor(message: string, options: OrvenErrorOptions = {}) {
    super('precondition_failed', message, options);
  }
}

export class AuthenticationError extends OrvenError {
  constructor(message = 'Authentication required', options: OrvenErrorOptions = {}) {
    super('unauthenticated', message, options);
  }
}

export class ForbiddenError extends OrvenError {
  constructor(
    message = 'You are not allowed to perform this action',
    options: OrvenErrorOptions = {},
  ) {
    super('forbidden', message, options);
  }
}

export class InvalidStateError extends OrvenError {
  constructor(message: string, options: OrvenErrorOptions = {}) {
    super('invalid_state', message, options);
  }
}

/** The caller exceeded a rate limit; `retryAfterSeconds` tells when to retry. */
export class RateLimitError extends OrvenError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = 'Too many requests, please try again later') {
    super('too_many_requests', message, { details: { retryAfterSeconds } });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * A dependency (e.g. the database) is temporarily unreachable. Clients may
 * retry after `retryAfterSeconds`; the failure is still logged as an error.
 */
export class ServiceUnavailableError extends OrvenError {
  readonly retryAfterSeconds: number;

  constructor(
    message = 'The service is temporarily unavailable, please try again later',
    options: OrvenErrorOptions & { retryAfterSeconds?: number } = {},
  ) {
    super('unavailable', message, options);
    this.retryAfterSeconds = options.retryAfterSeconds ?? 5;
  }
}

export class ConfigurationError extends OrvenError {
  readonly issues: readonly ValidationIssue[];

  constructor(
    message: string,
    issues: readonly ValidationIssue[] = [],
    options: OrvenErrorOptions = {},
  ) {
    super('configuration_invalid', message, options);
    this.issues = issues;
  }
}

export function isOrvenError(error: unknown): error is OrvenError {
  return error instanceof OrvenError;
}

/**
 * Converts issues from a schema library (structurally compatible with Zod) into
 * `ValidationIssue`s without coupling core to that library.
 */
export function toValidationIssues(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): ValidationIssue[] {
  return issues.map((issue) => ({
    path: issue.path.map((segment) => (typeof segment === 'number' ? segment : String(segment))),
    message: issue.message,
  }));
}
