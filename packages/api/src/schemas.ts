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
  idSchema,
  locationDtoSchema,
  organizationDtoSchema,
  pageQuerySchema,
  pageSchema,
  updateDishInputSchema,
} from '@orven/gastronomy';
import { publicationStatusSchema } from '@orven/content';

export const Organization = organizationDtoSchema.meta({ id: 'Organization' });
export const Brand = brandDtoSchema.meta({ id: 'Brand' });
export const Location = locationDtoSchema.meta({ id: 'Location' });
export const Dish = dishDtoSchema.meta({ id: 'Dish' });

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

export const PageQuery = pageQuerySchema;
export const LocationListQuery = pageQuerySchema.extend({ brandId: idSchema.optional() });
export const DishListQuery = pageQuerySchema.extend({
  brandId: idSchema.optional(),
  status: publicationStatusSchema.optional(),
});
