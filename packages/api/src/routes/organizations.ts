import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { toBrandDto, toOrganizationDto, type GastronomyService } from '@orven/gastronomy';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses } from '../problem.js';
import {
  Brand,
  BrandPage,
  BrandParams,
  CreateBrand,
  CreateOrganization,
  Organization,
  OrganizationPage,
  OrganizationParams,
  PageQuery,
} from '../schemas.js';
import { jsonBody, jsonResponse, security } from './helpers.js';

const tags = ['Organizations'];

const createOrganization = createRoute({
  method: 'post',
  path: '/organizations',
  tags,
  security,
  summary: 'Create an organization',
  description: 'Creates a tenant organization. The caller becomes its owner.',
  request: { body: jsonBody(CreateOrganization, 'Organization to create') },
  responses: {
    201: jsonResponse(Organization, 'The created organization'),
    ...errorResponses,
    ...conflictResponse,
  },
});

const listOrganizations = createRoute({
  method: 'get',
  path: '/organizations',
  tags,
  security,
  summary: 'List organizations the caller belongs to',
  responses: { 200: jsonResponse(OrganizationPage, 'Organizations'), ...errorResponses },
});

const getOrganization = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}',
  tags,
  security,
  summary: 'Get an organization',
  request: { params: OrganizationParams },
  responses: { 200: jsonResponse(Organization, 'The organization'), ...errorResponses },
});

const createBrand = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/brands',
  tags: ['Brands'],
  security,
  summary: 'Create a brand',
  request: { params: OrganizationParams, body: jsonBody(CreateBrand, 'Brand to create') },
  responses: {
    201: jsonResponse(Brand, 'The created brand'),
    ...errorResponses,
    ...conflictResponse,
  },
});

const listBrands = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/brands',
  tags: ['Brands'],
  security,
  summary: 'List brands visible to the caller',
  request: { params: OrganizationParams, query: PageQuery },
  responses: { 200: jsonResponse(BrandPage, 'Brands'), ...errorResponses },
});

const getBrand = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/brands/{brandId}',
  tags: ['Brands'],
  security,
  summary: 'Get a brand',
  request: { params: BrandParams },
  responses: { 200: jsonResponse(Brand, 'The brand'), ...errorResponses },
});

export function organizationRoutes(service: GastronomyService) {
  return new OpenAPIHono<ApiEnv>()
    .openapi(createOrganization, async (c) => {
      const organization = await service.organizations.create(c.get('actor'), c.req.valid('json'));
      return c.json(toOrganizationDto(organization), 201);
    })
    .openapi(listOrganizations, async (c) => {
      const organizations = await service.organizations.list(c.get('actor'));
      return c.json({ data: organizations.map(toOrganizationDto), nextCursor: null }, 200);
    })
    .openapi(getOrganization, async (c) => {
      const { organizationId } = c.req.valid('param');
      return c.json(
        toOrganizationDto(await service.organizations.get(c.get('actor'), organizationId)),
        200,
      );
    })
    .openapi(createBrand, async (c) => {
      const { organizationId } = c.req.valid('param');
      const brand = await service.brands.create(
        c.get('actor'),
        organizationId,
        c.req.valid('json'),
      );
      return c.json(toBrandDto(brand), 201);
    })
    .openapi(listBrands, async (c) => {
      const { organizationId } = c.req.valid('param');
      const page = await service.brands.list(c.get('actor'), organizationId, c.req.valid('query'));
      return c.json({ data: page.items.map(toBrandDto), nextCursor: page.nextCursor }, 200);
    })
    .openapi(getBrand, async (c) => {
      const { organizationId, brandId } = c.req.valid('param');
      return c.json(
        toBrandDto(await service.brands.get(c.get('actor'), organizationId, brandId)),
        200,
      );
    });
}
