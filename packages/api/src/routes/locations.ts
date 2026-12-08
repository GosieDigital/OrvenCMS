import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { toLocationDto, type GastronomyService } from '@orven/gastronomy';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses } from '../problem.js';
import {
  BrandParams,
  CreateLocation,
  Location,
  LocationListQuery,
  LocationPage,
  LocationParams,
  OrganizationParams,
} from '../schemas.js';
import { jsonBody, jsonResponse, security } from './helpers.js';

const tags = ['Locations'];

const createLocation = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/brands/{brandId}/locations',
  tags,
  security,
  summary: 'Create a location for a brand',
  request: { params: BrandParams, body: jsonBody(CreateLocation, 'Location to create') },
  responses: {
    201: jsonResponse(Location, 'The created location'),
    ...errorResponses,
    ...conflictResponse,
  },
});

const listLocations = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/locations',
  tags,
  security,
  summary: 'List locations visible to the caller',
  request: { params: OrganizationParams, query: LocationListQuery },
  responses: { 200: jsonResponse(LocationPage, 'Locations'), ...errorResponses },
});

const getLocation = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/locations/{locationId}',
  tags,
  security,
  summary: 'Get a location',
  request: { params: LocationParams },
  responses: { 200: jsonResponse(Location, 'The location'), ...errorResponses },
});

export function locationRoutes(service: GastronomyService) {
  return new OpenAPIHono<ApiEnv>()
    .openapi(createLocation, async (c) => {
      const { organizationId, brandId } = c.req.valid('param');
      const location = await service.locations.create(
        c.get('actor'),
        organizationId,
        brandId,
        c.req.valid('json'),
      );
      return c.json(toLocationDto(location), 201);
    })
    .openapi(listLocations, async (c) => {
      const { organizationId } = c.req.valid('param');
      const { brandId, ...pageQuery } = c.req.valid('query');
      const page = await service.locations.list(
        c.get('actor'),
        organizationId,
        { brandId },
        pageQuery,
      );
      return c.json({ data: page.items.map(toLocationDto), nextCursor: page.nextCursor }, 200);
    })
    .openapi(getLocation, async (c) => {
      const { organizationId, locationId } = c.req.valid('param');
      return c.json(
        toLocationDto(await service.locations.get(c.get('actor'), organizationId, locationId)),
        200,
      );
    });
}
