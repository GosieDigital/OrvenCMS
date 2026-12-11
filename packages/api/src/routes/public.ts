import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { verifySignedToken } from '@orven/auth';
import type { ContentService } from '@orven/content';
import { AuthenticationError, NotFoundError } from '@orven/core';
import type { GastronomyService } from '@orven/gastronomy';
import { createAuthorizationSubject, type RoleAssignmentRepository } from '@orven/permissions';
import type { ApiEnv } from '../env.js';
import { errorResponses } from '../problem.js';
import { jsonResponse } from './helpers.js';
import { ResolvedContentSchema } from './content.js';

const DeliveryParams = z.object({
  organizationId: z.uuid(),
  contentType: z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/),
});
const DeliveryQuery = z.object({
  locale: z.string().regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/),
  brandId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.uuid().optional(),
});

const DeliveryList = z
  .object({
    data: z.array(
      z.object({
        id: z.string(),
        documentId: z.string(),
        contentType: z.string(),
        locale: z.string(),
        title: z.string(),
        slug: z.string().nullable(),
        publishedAt: z.string().nullable(),
      }),
    ),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'DeliveryList' });

const DELIVERY_CACHE = 'public, max-age=60, stale-while-revalidate=300';

export interface PublicRouteOptions {
  content: ContentService;
  gastronomy: GastronomyService;
  roleAssignments: RoleAssignmentRepository;
  previewSecret: string;
}

/**
 * Unauthenticated routes. Delivery returns only published snapshots; preview
 * requires a signed token and re-checks the issuing user's access.
 */
export function publicRoutes(options: PublicRouteOptions) {
  const { content } = options;
  return new OpenAPIHono<ApiEnv>()
    .openapi(
      createRoute({
        method: 'get',
        path: '/delivery/v1/{organizationId}/{contentType}',
        tags: ['Delivery'],
        summary: 'Published entries of a collection type, or the single-type entry',
        request: { params: DeliveryParams, query: DeliveryQuery },
        responses: {
          200: jsonResponse(z.union([DeliveryList, ResolvedContentSchema]), 'Published content'),
          ...errorResponses,
        },
      }),
      async (c) => {
        const { organizationId, contentType } = c.req.valid('param');
        const query = c.req.valid('query');
        c.header('cache-control', DELIVERY_CACHE);
        const definition = content.registry.findContentType(contentType);
        if (!definition) throw new NotFoundError('Content type', contentType);
        if (definition.kind === 'single') {
          return c.json(await content.delivery.get(organizationId, { contentType, ...query }), 200);
        }
        const page = await content.delivery.list(organizationId, { contentType, ...query });
        return c.json({ data: page.items, nextCursor: page.nextCursor }, 200);
      },
    )
    .openapi(
      createRoute({
        method: 'get',
        path: '/delivery/v1/{organizationId}/{contentType}/{slug}',
        tags: ['Delivery'],
        summary: 'One published entry with resolved references',
        request: {
          params: DeliveryParams.extend({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) }),
          query: DeliveryQuery.omit({ limit: true, cursor: true }),
        },
        responses: {
          200: jsonResponse(ResolvedContentSchema, 'Published entry'),
          ...errorResponses,
        },
      }),
      async (c) => {
        const { organizationId, contentType, slug } = c.req.valid('param');
        c.header('cache-control', DELIVERY_CACHE);
        return c.json(
          await content.delivery.get(organizationId, {
            contentType,
            slug,
            ...c.req.valid('query'),
          }),
          200,
        );
      },
    )
    .openapi(
      createRoute({
        method: 'get',
        path: '/preview',
        tags: ['Delivery'],
        summary: 'Draft preview for frontends (signed, short-lived token)',
        request: { query: z.object({ token: z.string().min(10).max(4096) }) },
        responses: { 200: jsonResponse(ResolvedContentSchema, 'Draft content'), ...errorResponses },
      }),
      async (c) => {
        c.header('cache-control', 'no-store');
        c.header('x-robots-tag', 'noindex, nofollow');
        c.header('referrer-policy', 'no-referrer');
        const payload = verifySignedToken(c.req.valid('query').token, {
          secret: options.previewSecret,
          purpose: 'content-preview',
        });
        const entryId = payload?.entryId;
        const organizationId = payload?.organizationId;
        const userId = payload?.userId;
        if (
          typeof entryId !== 'string' ||
          typeof organizationId !== 'string' ||
          typeof userId !== 'string'
        ) {
          throw new AuthenticationError('Invalid or expired preview token');
        }
        // The issuing user's access is checked again now (roles may have changed).
        const assignments = await options.roleAssignments.listForUser(userId);
        const tenant = await options.gastronomy.tenancy.resolve(
          // Preview carries no platform grants (SEC-06: deep-frozen server data only).
          createAuthorizationSubject({ userId, assignments, platformPermissions: [] }),
          organizationId,
          {
            auth: { method: 'system' },
          },
        );
        return c.json(await content.entries.preview(tenant, entryId), 200);
      },
    );
}
