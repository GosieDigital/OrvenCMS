import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { toLocationDto, type GastronomyService } from '@orven/gastronomy';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses, preconditionFailedResponse } from '../problem.js';
import {
  BrandParams,
  CreateLocation,
  Location,
  LocationListQuery,
  LocationPage,
  LocationParams,
  OrganizationParams,
  UpdateLocation,
  WriteHeaders,
} from '../schemas.js';
import {
  etagHeader,
  expectedRevision,
  jsonBody,
  jsonResponse,
  security,
  tenantOf,
  withRevisionEtag,
} from './helpers.js';

const writeResponses = {
  ...errorResponses,
  ...conflictResponse,
  ...preconditionFailedResponse,
} as const;

const tags = ['Locations'];

const createLocation = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/brands/{brandId}/locations',
  tags,
  security,
  summary: 'Create a location for a brand',
  request: { params: BrandParams, body: jsonBody(CreateLocation, 'Location to create') },
  responses: {
    201: { ...jsonResponse(Location, 'The created location'), headers: etagHeader('location') },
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
  description: 'Active locations; `includeArchived=true` adds archived ones.',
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
  responses: {
    200: { ...jsonResponse(Location, 'The location'), headers: etagHeader('location') },
    ...errorResponses,
  },
});

const updateLocation = createRoute({
  method: 'patch',
  path: '/organizations/{organizationId}/locations/{locationId}',
  tags,
  security,
  summary: 'Update a location',
  description:
    'Name, slug, time zone, address and opening hours (needs `location:update` at the ' +
    'location). The brand is fixed. Location data is not versioned: delivery shows the change ' +
    'at once. Archived locations are read-only (409).',
  request: {
    params: LocationParams,
    headers: WriteHeaders,
    body: jsonBody(UpdateLocation, 'Fields to change'),
  },
  responses: {
    200: { ...jsonResponse(Location, 'The updated location'), headers: etagHeader('location') },
    ...writeResponses,
  },
});

const archiveLocation = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/locations/{locationId}/archive',
  tags,
  security,
  summary: 'Archive a location',
  description:
    'The reversible replacement for deleting a location (ADR 0017): nothing is removed; the ' +
    'location becomes read-only, is hidden from default lists and takes no new content or ' +
    'media. Published content is not unpublished. Needs `location:create` at the brand.',
  request: { params: LocationParams, headers: WriteHeaders },
  responses: {
    200: { ...jsonResponse(Location, 'The archived location'), headers: etagHeader('location') },
    ...writeResponses,
  },
});

const restoreLocation = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/locations/{locationId}/restore',
  tags,
  security,
  summary: 'Restore an archived location',
  description: 'Needs `location:create` at the brand; the brand must be active.',
  request: { params: LocationParams, headers: WriteHeaders },
  responses: {
    200: { ...jsonResponse(Location, 'The restored location'), headers: etagHeader('location') },
    ...writeResponses,
  },
});

export function locationRoutes(service: GastronomyService) {
  return new OpenAPIHono<ApiEnv>()
    .openapi(createLocation, async (c) => {
      const { brandId } = c.req.valid('param');
      const location = await service.locations.create(tenantOf(c), brandId, c.req.valid('json'));
      return c.json(withRevisionEtag(c, location.revision, toLocationDto(location)), 201);
    })
    .openapi(listLocations, async (c) => {
      const { brandId, includeArchived, ...pageQuery } = c.req.valid('query');
      const page = await service.locations.list(
        tenantOf(c),
        { brandId, includeArchived },
        pageQuery,
      );
      return c.json({ data: page.items.map(toLocationDto), nextCursor: page.nextCursor }, 200);
    })
    .openapi(getLocation, async (c) => {
      const { locationId } = c.req.valid('param');
      const location = await service.locations.get(tenantOf(c), locationId);
      return c.json(withRevisionEtag(c, location.revision, toLocationDto(location)), 200);
    })
    .openapi(updateLocation, async (c) => {
      const { locationId } = c.req.valid('param');
      const location = await service.locations.update(
        tenantOf(c),
        locationId,
        c.req.valid('json'),
        { expectedRevision: expectedRevision(c.req.valid('header')) },
      );
      return c.json(withRevisionEtag(c, location.revision, toLocationDto(location)), 200);
    })
    .openapi(archiveLocation, async (c) => {
      const { locationId } = c.req.valid('param');
      const location = await service.locations.archive(tenantOf(c), locationId, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(withRevisionEtag(c, location.revision, toLocationDto(location)), 200);
    })
    .openapi(restoreLocation, async (c) => {
      const { locationId } = c.req.valid('param');
      const location = await service.locations.restore(tenantOf(c), locationId, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(withRevisionEtag(c, location.revision, toLocationDto(location)), 200);
    });
}
