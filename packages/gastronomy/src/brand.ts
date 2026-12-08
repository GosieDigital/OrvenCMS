import { z } from 'zod';
import { idSchema, nameSchema, slugSchema, timestampSchema } from './common.js';

/** Domain entity: a restaurant concept/brand owned by an organization. */
export interface Brand {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const createBrandInputSchema = z.object({
  name: nameSchema,
  slug: slugSchema.optional(),
  description: z.string().trim().max(2000).nullable().optional(),
});
export type CreateBrandInput = z.input<typeof createBrandInputSchema>;

export const brandDtoSchema = z.object({
  id: idSchema,
  organizationId: idSchema,
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type BrandDto = z.infer<typeof brandDtoSchema>;

export function toBrandDto(brand: Brand): BrandDto {
  return {
    ...brand,
    createdAt: brand.createdAt.toISOString(),
    updatedAt: brand.updatedAt.toISOString(),
  };
}
