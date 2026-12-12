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

/**
 * D12 stage 1: publishing without a revision (content: body `revision`;
 * dishes: `If-Match`) still works but is deprecated since this date and will
 * be refused in stage 2 (content: 400, dishes: 428 Precondition Required).
 */
export const PUBLISH_WITHOUT_REVISION_DEPRECATED_AT = new Date('2026-12-12T00:00:00Z');

/**
 * Migration notes for D12, linked from deprecated publishes (RFC 9745
 * `rel="deprecation"`). The guide lives in this repository at
 * `docs/guides/publish-revision-migration.md`; a test checks that the file
 * exists, so a move breaks the build instead of the link.
 */
export const PUBLISH_REVISION_MIGRATION_URL =
  'https://github.com/GosieDigital/OrvenCMS/blob/main/docs/guides/publish-revision-migration.md';

/** The `Link` header value sent with a deprecated publish. */
export const PUBLISH_REVISION_DEPRECATION_LINK = `<${PUBLISH_REVISION_MIGRATION_URL}>; rel="deprecation"; type="text/html"`;

/** OpenAPI description of the `Deprecation` and `Link` response headers (RFC 9745, RFC 8288). */
export const deprecationHeader = {
  Deprecation: {
    description:
      'Sent when the request did not name the revision it publishes. Publishing without a ' +
      'revision is deprecated (RFC 9745 date, `@` + Unix seconds) and will be refused.',
    schema: { type: 'string' as const, example: '@1797033600' },
  },
  Link: {
    description:
      'Sent together with `Deprecation`: a link with `rel="deprecation"` to the migration notes.',
    schema: { type: 'string' as const, example: PUBLISH_REVISION_DEPRECATION_LINK },
  },
};

const MAX_WARNED_ORGANIZATIONS = 10_000;

/**
 * Marks a publish without a revision as deprecated: sets the `Deprecation`
 * header and a `Link` to the migration notes, and logs one warning per
 * organization and process (the organization id and the kind only; no user or
 * token data).
 */
export function createDeprecatedPublishSignal(kind: 'content' | 'dish') {
  const warned = new Set<string>();
  return (c: Context<ApiEnv>, organizationId: string) => {
    c.header(
      'Deprecation',
      `@${String(Math.floor(PUBLISH_WITHOUT_REVISION_DEPRECATED_AT.getTime() / 1000))}`,
    );
    c.header('Link', PUBLISH_REVISION_DEPRECATION_LINK, { append: true });
    if (warned.has(organizationId)) return;
    if (warned.size >= MAX_WARNED_ORGANIZATIONS) warned.clear();
    warned.add(organizationId);
    c.get('logger').warn('publish without a revision is deprecated (D12)', {
      kind,
      organizationId,
    });
  };
}
