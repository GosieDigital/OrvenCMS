import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { toDishDto, type GastronomyService } from '@orven/gastronomy';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses } from '../problem.js';
import {
  CreateDish,
  Dish,
  DishListQuery,
  DishPage,
  DishParams,
  OrganizationParams,
  UpdateDish,
} from '../schemas.js';
import { jsonBody, jsonResponse, security } from './helpers.js';

const tags = ['Dishes'];

const createDish = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/dishes',
  tags,
  security,
  summary: 'Create a dish',
  description: 'Creates an organization-wide dish, or a brand dish when `brandId` is set.',
  request: { params: OrganizationParams, body: jsonBody(CreateDish, 'Dish to create') },
  responses: {
    201: jsonResponse(Dish, 'The created dish'),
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
  responses: { 200: jsonResponse(Dish, 'The dish'), ...errorResponses },
});

const updateDish = createRoute({
  method: 'patch',
  path: '/organizations/{organizationId}/dishes/{dishId}',
  tags,
  security,
  summary: 'Update a dish',
  description: 'Partial update. Status changes follow the publication workflow.',
  request: { params: DishParams, body: jsonBody(UpdateDish, 'Fields to change') },
  responses: {
    200: jsonResponse(Dish, 'The updated dish'),
    ...errorResponses,
    ...conflictResponse,
  },
});

const deleteDish = createRoute({
  method: 'delete',
  path: '/organizations/{organizationId}/dishes/{dishId}',
  tags,
  security,
  summary: 'Delete a dish',
  request: { params: DishParams },
  responses: { 204: { description: 'Deleted' }, ...errorResponses },
});

export function dishRoutes(service: GastronomyService) {
  return new OpenAPIHono<ApiEnv>()
    .openapi(createDish, async (c) => {
      const { organizationId } = c.req.valid('param');
      const dish = await service.dishes.create(c.get('actor'), organizationId, c.req.valid('json'));
      return c.json(toDishDto(dish), 201);
    })
    .openapi(listDishes, async (c) => {
      const { organizationId } = c.req.valid('param');
      const { brandId, status, ...pageQuery } = c.req.valid('query');
      const page = await service.dishes.list(
        c.get('actor'),
        organizationId,
        { brandId, status },
        pageQuery,
      );
      return c.json({ data: page.items.map(toDishDto), nextCursor: page.nextCursor }, 200);
    })
    .openapi(getDish, async (c) => {
      const { organizationId, dishId } = c.req.valid('param');
      return c.json(
        toDishDto(await service.dishes.get(c.get('actor'), organizationId, dishId)),
        200,
      );
    })
    .openapi(updateDish, async (c) => {
      const { organizationId, dishId } = c.req.valid('param');
      const dish = await service.dishes.update(
        c.get('actor'),
        organizationId,
        dishId,
        c.req.valid('json'),
      );
      return c.json(toDishDto(dish), 200);
    })
    .openapi(deleteDish, async (c) => {
      const { organizationId, dishId } = c.req.valid('param');
      await service.dishes.delete(c.get('actor'), organizationId, dishId);
      return c.body(null, 204);
    });
}
