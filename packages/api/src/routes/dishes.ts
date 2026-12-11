import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  toDishDto,
  toDishVersionDto,
  type Dish as DishRecord,
  type GastronomyService,
} from '@orven/gastronomy';
import { PreconditionFailedError } from '@orven/core';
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
import { jsonBody, jsonResponse, security, tenantOf } from './helpers.js';

const tags = ['Dishes'];

/**
 * `If-Match: "3"` (or `3`) → 3. The schema has validated the format. A weak
 * validator (`W/"3"`) never matches under `If-Match` (RFC 9110 §13.1.1, strong
 * comparison), so it fails the precondition: 412.
 */
function expectedRevision(headers: { 'if-match'?: string | undefined }): number | undefined {
  const value = headers['if-match'];
  if (value === undefined) return undefined;
  if (value.startsWith('W/')) {
    throw new PreconditionFailedError('If-Match needs the strong ETag of the dish, e.g. "3"');
  }
  return Number(value.replaceAll('"', ''));
}

/** Sets the dish revision as a strong ETag (for `If-Match`) and returns the DTO. */
function withEtag(c: Context, dish: DishRecord) {
  c.header('ETag', `"${String(dish.revision)}"`);
  return toDishDto(dish);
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
    'requires `dish:publish`.',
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
    'Requires `dish:publish`. Publishing an unchanged published dish is a no-op.',
  request: { params: DishParams, headers: DishWriteHeaders },
  responses: {
    200: { ...jsonResponse(Dish, 'The published dish'), headers: etag },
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
  return new OpenAPIHono<ApiEnv>()
    .openapi(createDish, async (c) => {
      const dish = await service.dishes.create(tenantOf(c), c.req.valid('json'));
      return c.json(withEtag(c, dish), 201);
    })
    .openapi(listDishes, async (c) => {
      const { brandId, status, ...pageQuery } = c.req.valid('query');
      const page = await service.dishes.list(tenantOf(c), { brandId, status }, pageQuery);
      return c.json({ data: page.items.map(toDishDto), nextCursor: page.nextCursor }, 200);
    })
    .openapi(getDish, async (c) => {
      const { dishId } = c.req.valid('param');
      return c.json(withEtag(c, await service.dishes.get(tenantOf(c), dishId)), 200);
    })
    .openapi(updateDish, async (c) => {
      const { dishId } = c.req.valid('param');
      const dish = await service.dishes.update(tenantOf(c), dishId, c.req.valid('json'), {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(withEtag(c, dish), 200);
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
      const dish = await service.dishes.publish(tenantOf(c), dishId, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(withEtag(c, dish), 200);
    })
    .openapi(unpublishDish, async (c) => {
      const { dishId } = c.req.valid('param');
      const dish = await service.dishes.unpublish(tenantOf(c), dishId, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(withEtag(c, dish), 200);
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
      return c.json(withEtag(c, dish), 200);
    });
}
