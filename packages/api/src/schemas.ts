/**
 * API schemas: the gastronomy wire contracts registered as named OpenAPI
 * components via Zod's native `.meta({ id })` (no prototype patching, so
 * import order does not matter). Request and response bodies are validated against exactly
 * these schemas, so the published OpenAPI document cannot drift from runtime.
 */
import { z } from '@hono/zod-openapi';
import {
  brandDtoSchema,
  createBrandInputSchema,
  createDishInputSchema,
  createLocationInputSchema,
  createOrganizationInputSchema,
  dishDtoSchema,
  dishStatusSchema,
  dishVersionDtoSchema,
  idSchema,
  locationDtoSchema,
  organizationDtoSchema,
  pageQuerySchema,
  pageSchema,
  updateBrandInputSchema,
  updateDishInputSchema,
  updateLocationInputSchema,
  updateOrganizationInputSchema,
} from '@orven/gastronomy';

export const Organization = organizationDtoSchema.meta({ id: 'Organization' });
export const Brand = brandDtoSchema.meta({ id: 'Brand' });
export const Location = locationDtoSchema.meta({ id: 'Location' });
export const Dish = dishDtoSchema.meta({ id: 'Dish' });
export const DishVersion = dishVersionDtoSchema.meta({ id: 'DishVersion' });

export const CreateOrganization = createOrganizationInputSchema.meta({ id: 'CreateOrganization' });
export const CreateBrand = createBrandInputSchema.meta({ id: 'CreateBrand' });
export const CreateLocation = createLocationInputSchema.meta({ id: 'CreateLocation' });
export const CreateDish = createDishInputSchema.meta({ id: 'CreateDish' });
export const UpdateDish = updateDishInputSchema.meta({ id: 'UpdateDish' });

export const OrganizationPage = pageSchema(Organization).meta({ id: 'OrganizationPage' });
export const BrandPage = pageSchema(Brand).meta({ id: 'BrandPage' });
export const LocationPage = pageSchema(Location).meta({ id: 'LocationPage' });
export const DishPage = pageSchema(Dish).meta({ id: 'DishPage' });

const uuidParam = (description: string) =>
  idSchema.meta({ description, example: '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f' });

export const OrganizationParams = z.object({ organizationId: uuidParam('Organization id') });
export const BrandParams = OrganizationParams.extend({ brandId: uuidParam('Brand id') });
export const LocationParams = OrganizationParams.extend({ locationId: uuidParam('Location id') });
export const DishParams = OrganizationParams.extend({ dishId: uuidParam('Dish id') });
export const DishVersionParams = DishParams.extend({
  version: z.coerce.number().int().min(1).meta({ description: 'Snapshot version', example: 1 }),
});

/**
 * Optimistic concurrency for dish writes (ADR 0015, DB-03): send the dish's
 * `revision` (also returned as the `ETag`) in `If-Match`. A stale or weak value
 * is 412 Precondition Failed; a write that loses a race after the check is 409.
 */
export const DishWriteHeaders = z.object({
  'if-match': z
    .string()
    .regex(/^(W\/)?"?[1-9]\d{0,9}"?$/, 'Expected the dish revision, e.g. "3"')
    .optional()
    .meta({ description: 'The dish revision the change is based on (ETag)', example: '"3"' }),
});

/**
 * Optimistic concurrency for organization, brand and location writes (GAS-01):
 * as {@link DishWriteHeaders}.
 */
export const WriteHeaders = z.object({
  'if-match': z
    .string()
    .regex(/^(W\/)?"?[1-9]\d{0,9}"?$/, 'Expected the revision, e.g. "3"')
    .optional()
    .meta({ description: 'The revision the change is based on (ETag)', example: '"3"' }),
});

export const UpdateOrganization = updateOrganizationInputSchema.meta({ id: 'UpdateOrganization' });
export const UpdateBrand = updateBrandInputSchema.meta({ id: 'UpdateBrand' });
export const UpdateLocation = updateLocationInputSchema.meta({ id: 'UpdateLocation' });

const includeArchived = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true')
  .meta({ description: 'Include archived records (default: active only)' });

export const PageQuery = pageQuerySchema;
export const BrandListQuery = pageQuerySchema.extend({ includeArchived });
export const LocationListQuery = pageQuerySchema.extend({
  brandId: idSchema.optional(),
  includeArchived,
});
export const DishListQuery = pageQuerySchema.extend({
  brandId: idSchema.optional(),
  status: dishStatusSchema.optional(),
});
