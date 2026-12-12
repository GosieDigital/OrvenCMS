import type { z } from '@hono/zod-openapi';
import { ForbiddenError, PreconditionFailedError } from '@orven/core';
import type { TenantContext } from '@orven/permissions';
import type { Context } from 'hono';
import type { ApiEnv } from '../env.js';

export const security: Record<string, string[]>[] = [{ bearerAuth: [] }, { sessionCookie: [] }];

export function jsonBody<TSchema extends z.ZodType>(schema: TSchema, description: string) {
  // `required: true` makes the validator reject requests without a JSON body
  // instead of silently treating them as empty.
  return { required: true, description, content: { 'application/json': { schema } } } as const;
}

export function jsonResponse<TSchema extends z.ZodType>(schema: TSchema, description: string) {
  return { description, content: { 'application/json': { schema } } } as const;
}

/**
 * The verified tenant context of the current request. Fails closed when a
 * route is mounted outside the tenant middleware by mistake.
 */
export function tenantOf(c: Context<ApiEnv>): TenantContext {
  const tenant = c.get('tenant');
  if (!tenant) throw new ForbiddenError('No tenant context for this route');
  return tenant;
}

/**
 * `If-Match: "3"` (or `3`) → 3. The header schema has validated the format. A
 * weak validator (`W/"3"`) never matches under `If-Match` (RFC 9110 §13.1.1,
 * strong comparison), so it fails the precondition: 412.
 */
export function expectedRevision(headers: { 'if-match'?: string | undefined }): number | undefined {
  const value = headers['if-match'];
  if (value === undefined) return undefined;
  if (value.startsWith('W/')) {
    throw new PreconditionFailedError('If-Match needs the strong ETag of the resource, e.g. "3"');
  }
  return Number(value.replaceAll('"', ''));
}

/** Sends the revision as a strong ETag (for `If-Match`) and returns `body`. */
export function withRevisionEtag<T>(c: Context, revision: number, body: T): T {
  c.header('ETag', `"${String(revision)}"`);
  return body;
}

/** OpenAPI description of the `ETag` response header. */
export function etagHeader(what: string) {
  return { ETag: { description: `The ${what} revision`, schema: { type: 'string' as const } } };
}
