import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { toBrandDto, toOrganizationDto, type GastronomyService } from '@orven/gastronomy';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses, preconditionFailedResponse } from '../problem.js';
import {
  Brand,
  BrandListQuery,
  BrandPage,
  BrandParams,
  CreateBrand,
  CreateOrganization,
  Organization,
  OrganizationPage,
  OrganizationParams,
  UpdateBrand,
  UpdateOrganization,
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
    201: {
      ...jsonResponse(Organization, 'The created organization'),
      headers: etagHeader('organization'),
    },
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
  responses: {
    200: { ...jsonResponse(Organization, 'The organization'), headers: etagHeader('organization') },
    ...errorResponses,
  },
});

const updateOrganization = createRoute({
  method: 'patch',
  path: '/organizations/{organizationId}',
  tags,
  security,
  summary: 'Update an organization',
  description:
    'Changes the name, default locale or default currency (needs `organization:update`). ' +
    'The slug is fixed. Send the revision in `If-Match` to avoid lost updates.',
  request: {
    params: OrganizationParams,
    headers: WriteHeaders,
    body: jsonBody(UpdateOrganization, 'Fields to change'),
  },
  responses: {
    200: {
      ...jsonResponse(Organization, 'The updated organization'),
      headers: etagHeader('organization'),
    },
    ...writeResponses,
  },
});

const createBrand = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/brands',
  tags: ['Brands'],
  security,
  summary: 'Create a brand',
  request: { params: OrganizationParams, body: jsonBody(CreateBrand, 'Brand to create') },
  responses: {
    201: { ...jsonResponse(Brand, 'The created brand'), headers: etagHeader('brand') },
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
  description: 'Active brands; `includeArchived=true` adds archived ones.',
  request: { params: OrganizationParams, query: BrandListQuery },
  responses: { 200: jsonResponse(BrandPage, 'Brands'), ...errorResponses },
});

const getBrand = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/brands/{brandId}',
  tags: ['Brands'],
  security,
  summary: 'Get a brand',
  request: { params: BrandParams },
  responses: {
    200: { ...jsonResponse(Brand, 'The brand'), headers: etagHeader('brand') },
    ...errorResponses,
  },
});

const updateBrand = createRoute({
  method: 'patch',
  path: '/organizations/{organizationId}/brands/{brandId}',
  tags: ['Brands'],
  security,
  summary: 'Update a brand',
  description: 'Needs `brand:update` at the brand. Archived brands are read-only (409).',
  request: {
    params: BrandParams,
    headers: WriteHeaders,
    body: jsonBody(UpdateBrand, 'Fields to change'),
  },
  responses: {
    200: { ...jsonResponse(Brand, 'The updated brand'), headers: etagHeader('brand') },
    ...writeResponses,
  },
});

const archiveBrand = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/brands/{brandId}/archive',
  tags: ['Brands'],
  security,
  summary: 'Archive a brand',
  description:
    'The reversible replacement for deleting a brand (ADR 0017): nothing is removed; the brand ' +
    'becomes read-only, is hidden from default lists and takes no new locations, dishes, ' +
    'content or media. Published content is not unpublished. Refused (409) while the brand ' +
    'has active locations. Needs `brand:create`.',
  request: { params: BrandParams, headers: WriteHeaders },
  responses: {
    200: { ...jsonResponse(Brand, 'The archived brand'), headers: etagHeader('brand') },
    ...writeResponses,
  },
});

const restoreBrand = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/brands/{brandId}/restore',
  tags: ['Brands'],
  security,
  summary: 'Restore an archived brand',
  description: 'Needs `brand:create`.',
  request: { params: BrandParams, headers: WriteHeaders },
  responses: {
    200: { ...jsonResponse(Brand, 'The restored brand'), headers: etagHeader('brand') },
    ...writeResponses,
  },
});

export function organizationRoutes(service: GastronomyService) {
  return new OpenAPIHono<ApiEnv>()
    .openapi(createOrganization, async (c) => {
      const organization = await service.organizations.create(c.get('actor'), c.req.valid('json'));
      return c.json(
        withRevisionEtag(c, organization.revision, toOrganizationDto(organization)),
        201,
      );
    })
    .openapi(listOrganizations, async (c) => {
      const organizations = await service.organizations.list(c.get('actor'));
      return c.json({ data: organizations.map(toOrganizationDto), nextCursor: null }, 200);
    })
    .openapi(getOrganization, async (c) => {
      const organization = await service.organizations.get(tenantOf(c));
      return c.json(
        withRevisionEtag(c, organization.revision, toOrganizationDto(organization)),
        200,
      );
    })
    .openapi(updateOrganization, async (c) => {
      const organization = await service.organizations.update(tenantOf(c), c.req.valid('json'), {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(
        withRevisionEtag(c, organization.revision, toOrganizationDto(organization)),
        200,
      );
    })
    .openapi(createBrand, async (c) => {
      const brand = await service.brands.create(tenantOf(c), c.req.valid('json'));
      return c.json(withRevisionEtag(c, brand.revision, toBrandDto(brand)), 201);
    })
    .openapi(listBrands, async (c) => {
      const { includeArchived, ...pageQuery } = c.req.valid('query');
      const page = await service.brands.list(tenantOf(c), pageQuery, { includeArchived });
      return c.json({ data: page.items.map(toBrandDto), nextCursor: page.nextCursor }, 200);
    })
    .openapi(getBrand, async (c) => {
      const { brandId } = c.req.valid('param');
      const brand = await service.brands.get(tenantOf(c), brandId);
      return c.json(withRevisionEtag(c, brand.revision, toBrandDto(brand)), 200);
    })
    .openapi(updateBrand, async (c) => {
      const { brandId } = c.req.valid('param');
      const brand = await service.brands.update(tenantOf(c), brandId, c.req.valid('json'), {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(withRevisionEtag(c, brand.revision, toBrandDto(brand)), 200);
    })
    .openapi(archiveBrand, async (c) => {
      const { brandId } = c.req.valid('param');
      const brand = await service.brands.archive(tenantOf(c), brandId, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(withRevisionEtag(c, brand.revision, toBrandDto(brand)), 200);
    })
    .openapi(restoreBrand, async (c) => {
      const { brandId } = c.req.valid('param');
      const brand = await service.brands.restore(tenantOf(c), brandId, {
        expectedRevision: expectedRevision(c.req.valid('header')),
      });
      return c.json(withRevisionEtag(c, brand.revision, toBrandDto(brand)), 200);
    });
}
