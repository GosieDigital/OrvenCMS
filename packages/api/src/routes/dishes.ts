import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  toDishDto,
  toDishVersionDto,
  type Dish as DishRecord,
  type GastronomyService,
} from '@orven/gastronomy';
import type { TenantContext } from '@orven/permissions';
import type { Context } from 'hono';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses, preconditionFailedResponse } from '../problem.js';
import {
  CreateDish,
  Dish,
  DishListQuery,
  DishPage,
  DishParams,
  DishVersion,
  DishVersionParams,
  DishWriteHeaders,
  OrganizationParams,
  UpdateDish,
} from '../schemas.js';
import {
  createDeprecatedPublishSignal,
  deprecationHeader,
  expectedRevision,
  jsonBody,
  jsonResponse,
  security,
  tenantOf,
  withRevisionEtag,
} from './helpers.js';

const tags = ['Dishes'];

/**
 * Dish responses carry the caller's capabilities (P3-07), so they depend on
 * who asks: shared caches must not store them, and clients revalidate. The
 * ETag is the revision only: if conditional GETs (304) are ever supported,
 * the validator must also cover the caller's permissions.
 */
function privateResponse(c: Context): void {
  c.header('cache-control', 'private, no-cache');
  c.header('vary', 'authorization, cookie', { append: true });
}

/** DTOs with the caller's capabilities, computed by the gastronomy service. */
async function present(
  service: GastronomyService,
  tenant: TenantContext,
  dishes: readonly DishRecord[],
) {
  const capabilities = await service.dishes.capabilities(tenant, dishes);
  return dishes.map((dish, index) => {
    const allowed = capabilities[index];
    if (!allowed) throw new Error('capabilities missing for a dish');
    return toDishDto(dish, allowed);
  });
}

const etag = { ETag: { description: 'The dish revision', schema: { type: 'string' as const } } };

const createDish = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/dishes',
  tags,
  security,
  summary: 'Create a dish',
  description: 'Creates an organization-wide dish, or a brand dish when `brandId` is set.',
  request: { params: OrganizationParams, body: jsonBody(CreateDish, 'Dish to create') },
  responses: {
    201: { ...jsonResponse(Dish, 'The created dish'), headers: etag },
    ...errorResponses,
    ...conflictResponse,
  },
});

const listDishes = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/dishes',
  tags,
  security,
  summary: 'List dishes visible to the caller',
  request: { params: OrganizationParams, query: DishListQuery },
  responses: { 200: jsonResponse(DishPage, 'Dishes'), ...errorResponses },
});

const getDish = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/dishes/{dishId}',
  tags,
  security,
  summary: 'Get a dish',
  request: { params: DishParams },
  responses: { 200: { ...jsonResponse(Dish, 'The dish'), headers: etag }, ...errorResponses },
});

const updateDish = createRoute({
  method: 'patch',
  path: '/organizations/{organizationId}/dishes/{dishId}',
  tags,
  security,
  summary: 'Update a dish',
  description:
    'Edits the working copy. What is delivered changes only when the dish is published ' +
    '(`dish:publish`). `status` is deprecated: use the publish and unpublish operations; ' +
    'any status change through this route also requires `dish:publish`.',
  request: {
    params: DishParams,
    headers: DishWriteHeaders,
    body: jsonBody(UpdateDish, 'Fields to change'),
  },
  responses: {
    200: { ...jsonResponse(Dish, 'The updated dish'), headers: etag },
    ...errorResponses,
    ...conflictResponse,
    ...preconditionFailedResponse,
  },
});

const deleteDish = createRoute({
  method: 'delete',
  path: '/organizations/{organizationId}/dishes/{dishId}',
  tags,
  security,
  summary: 'Delete a dish',
  description:
    'Deletes the dish and its published snapshots. A dish that has been published also ' +
    'requires `dish:publish`. Returns 409 while the draft or published data of any content ' +
    'entry references the dish; remove it from that content first (nothing is cascaded).',
  request: { params: DishParams, headers: DishWriteHeaders },
  responses: {
    204: { description: 'Deleted' },
    ...errorResponses,
    ...conflictResponse,
    ...preconditionFailedResponse,
  },
});

const publishDish = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/dishes/{dishId}/publish',
  tags,
  security,
  summary: 'Publish a dish',
  description:
    'Publishes the working copy as a new immutable snapshot, which delivery then serves. ' +
    'Requires `dish:publish`. Publishing an unchanged published dish is a no-op. Send ' +
    '`If-Match` with the revision you reviewed: a stale one answers 412. Publishing without ' +
    '`If-Match` is deprecated (the response carries a `Deprecation` header) and will be ' +
    'refused with 428.',
  request: { params: DishParams, headers: DishWriteHeaders },
  responses: {
    200: {
      ...jsonResponse(Dish, 'The published dish'),
      headers: { ...etag, ...deprecationHeader },
    },
    ...errorResponses,
    ...conflictResponse,
    ...preconditionFailedResponse,
  },
});

const unpublishDish = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/dishes/{dishId}/unpublish',
  tags,
  security,
  summary: 'Unpublish a dish',
  description: 'Stops delivery. Snapshots are kept. Requires `dish:publish`.',
  request: { params: DishParams, headers: DishWriteHeaders },
  responses: {
    200: { ...jsonResponse(Dish, 'The unpublished dish'), headers: etag },
    ...errorResponses,
    ...conflictResponse,
    ...preconditionFailedResponse,
  },
});

const listDishVersions = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/dishes/{dishId}/versions',
  tags,
  security,
  summary: 'List published snapshots of a dish',
  request: { params: DishParams },
  responses: {
    200: jsonResponse(z.object({ data: z.array(DishVersion) }), 'Snapshots, newest first'),
    ...errorResponses,
  },
});

const restoreDishVersion = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/dishes/{dishId}/versions/{version}/restore',
  tags,
  security,
  summary: 'Copy a published snapshot into the working copy',
  description:
    'Does not publish: publish the dish afterwards to deliver it. Requires `dish:update` ' +
    'and `dish:publish`.',
  request: { params: DishVersionParams, headers: DishWriteHeaders },
  responses: {
    200: { ...jsonResponse(Dish, 'The dish with the restored working copy'), headers: etag },
    ...errorResponses,
    ...conflictResponse,
    ...preconditionFailedResponse,
  },
});

export function dishRoutes(service: GastronomyService) {
  const deprecatedPublish = createDeprecatedPublishSignal('dish');
  /** Sets the dish revision as a strong ETag (for `If-Match`) and returns the DTO. */
  const withEtag = async (c: Context<ApiEnv>, dish: DishRecord) => {
    const [dto] = await present(service, tenantOf(c), [dish]);
    if (!dto) throw new Error('dish DTO missing');
    privateResponse(c);
    return withRevisionEtag(c, dish.revision, dto);
  };

  return new OpenAPIHono<ApiEnv>()
    .openapi(createDish, async (c) => {
      const dish = await service.dishes.create(tenantOf(c), c.req.valid('json'));
      return c.json(await withEtag(c, dish), 201);
    })
    .openapi(listDishes, async (c) => {
      const { brandId, status, ...pageQuery } = c.req.valid('query');
      const page = await service.dishes.list(tenantOf(c), { brandId, status }, pageQuery);
      const data = await present(service, tenantOf(c), page.items);
      privateResponse(c);
      return c.json({ data, nextCursor: page.nextCursor }, 200);
    })
    .openapi(getDish, async (c) => {
      const { dishId } = c.req.valid('param');
      return c.json(await withEtag(c, await service.dishes.get(tenantOf(c), dishId)), 200);
    })
    .openapi(updateDish, async (c) => {
      const { dishId } = c.req.valid('param');
      const dish = await service.dishes.update(tenantOf(c), dishId, c.req.valid('json'), {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(await withEtag(c, dish), 200);
    })
    .openapi(deleteDish, async (c) => {
      const { dishId } = c.req.valid('param');
      await service.dishes.delete(tenantOf(c), dishId, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.body(null, 204);
    })
    .openapi(publishDish, async (c) => {
      const { dishId } = c.req.valid('param');
      const tenant = tenantOf(c);
      const revision = expectedRevision(c.req.valid('header'));
      const deprecated = revision === undefined;
      if (deprecated) deprecatedPublish.mark(c);
      const dish = await service.dishes.publish(tenant, dishId, { expectedRevision: revision });
      if (deprecated) deprecatedPublish.published(c, tenant.organizationId);
      return c.json(await withEtag(c, dish), 200);
    })
    .openapi(unpublishDish, async (c) => {
      const { dishId } = c.req.valid('param');
      const dish = await service.dishes.unpublish(tenantOf(c), dishId, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(await withEtag(c, dish), 200);
    })
    .openapi(listDishVersions, async (c) => {
      const { dishId } = c.req.valid('param');
      const versions = await service.dishes.versions(tenantOf(c), dishId);
      return c.json({ data: versions.map(toDishVersionDto) }, 200);
    })
    .openapi(restoreDishVersion, async (c) => {
      const { dishId, version } = c.req.valid('param');
      const dish = await service.dishes.restoreVersion(tenantOf(c), dishId, version, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(await withEtag(c, dish), 200);
    });
}
