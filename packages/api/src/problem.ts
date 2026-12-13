import { OrvenError, ValidationError, type ErrorCode } from '@orven/core';
import { z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';

/** RFC 9457 problem details, extended with a stable `code` and the request id. */
export const problemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.int(),
    detail: z.string(),
    code: z.string(),
    requestId: z.string(),
    issues: z
      .array(z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }))
      .optional(),
    reason: z
      .string()
      .optional()
      .meta({
        description:
          'Stable refinement of `code`, e.g. `slug_taken` or `stale_revision` for `conflict`. ' +
          'Branch on `code` and `reason`, never on `detail` text.',
      }),
    details: z
      .object({
        field: z.string().optional().meta({ description: 'The input field the problem is about.' }),
        currentRevision: z
          .int()
          .optional()
          .meta({ description: 'For `stale_revision`: the revision the server has now.' }),
      })
      .optional(),
  })
  .meta({ id: 'Problem' });
export type Problem = z.infer<typeof problemSchema>;

export const ERROR_STATUS: Record<ErrorCode, number> = {
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  precondition_failed: 412,
  invalid_state: 409,
  too_many_requests: 429,
  configuration_invalid: 500,
  unavailable: 503,
  internal: 500,
};

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  412: 'Precondition Failed',
  413: 'Payload Too Large',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

function problem(status: number, code: string, detail: string, requestId: string): Problem {
  return {
    type: `urn:orven:problem:${code}`,
    title: TITLES[status] ?? 'Error',
    status,
    detail,
    code,
    requestId,
  };
}

/** Error details that are part of the public contract; everything else stays internal. */
function publicDetails(details: Record<string, unknown> | undefined): Problem['details'] {
  if (details === undefined) return undefined;
  const result: NonNullable<Problem['details']> = {};
  if (typeof details.field === 'string') result.field = details.field;
  if (typeof details.currentRevision === 'number' && Number.isInteger(details.currentRevision)) {
    result.currentRevision = details.currentRevision;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Converts any thrown value into a problem document. Internal errors never
 * leak their message to clients; `expose` tells the caller whether the error
 * was expected (4xx) or must be logged as a failure.
 */
export function toProblem(
  error: unknown,
  requestId: string,
): { problem: Problem; expected: boolean } {
  if (error instanceof OrvenError) {
    const status = ERROR_STATUS[error.code];
    const expected = status < 500;
    // 503 messages are generic by construction and safe to show.
    const exposed = expected || error.code === 'unavailable';
    const body = problem(
      status,
      error.code,
      exposed ? error.message : 'An unexpected error occurred',
      requestId,
    );
    if (exposed && error.reason !== undefined) body.reason = error.reason;
    const details = exposed ? publicDetails(error.details) : undefined;
    if (details !== undefined) body.details = details;
    if (error instanceof ValidationError && error.issues.length > 0) {
      body.issues = error.issues.map((issue) => ({
        path: [...issue.path],
        message: issue.message,
      }));
    }
    return { problem: body, expected };
  }
  if (error instanceof HTTPException && error.status < 500) {
    const code = error.status === 413 ? 'payload_too_large' : 'bad_request';
    return {
      problem: problem(error.status, code, error.message || 'Bad request', requestId),
      expected: true,
    };
  }
  return {
    problem: problem(500, 'internal', 'An unexpected error occurred', requestId),
    expected: false,
  };
}

/** Standard error responses documented on every protected route. */
export const errorResponses = {
  400: {
    description: 'Invalid request',
    content: { 'application/problem+json': { schema: problemSchema } },
  },
  401: {
    description: 'Missing or invalid credentials',
    content: { 'application/problem+json': { schema: problemSchema } },
  },
  403: {
    description: 'Insufficient permissions',
    content: { 'application/problem+json': { schema: problemSchema } },
  },
  404: {
    description: 'Resource not found',
    content: { 'application/problem+json': { schema: problemSchema } },
  },
} as const;

export const rateLimitResponse = {
  429: {
    description: 'Too many requests',
    content: { 'application/problem+json': { schema: problemSchema } },
  },
} as const;

export const preconditionFailedResponse = {
  412: {
    description: 'The If-Match revision is not the current one (reload and retry)',
    content: { 'application/problem+json': { schema: problemSchema } },
  },
} as const;

export const conflictResponse = {
  409: {
    description: 'Conflict with the current state',
    content: { 'application/problem+json': { schema: problemSchema } },
  },
} as const;
