import { z } from 'zod';
import { idSchema, nameSchema, slugSchema, timestampSchema } from './common.js';

/** Domain entity: a restaurant concept/brand owned by an organization. */
export interface Brand {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string | null;
  /** Incremented by every update (compare-and-set, `If-Match`). */
  revision: number;
  /** Set while archived (GAS-01, ADR 0017): read-only, hidden from default lists. */
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const createBrandInputSchema = z.object({
  name: nameSchema,
  slug: slugSchema.optional(),
  description: z.string().trim().max(2000).nullable().optional(),
});
export type CreateBrandInput = z.input<typeof createBrandInputSchema>;

export const updateBrandInputSchema = z
  .strictObject({
    name: nameSchema.optional(),
    slug: slugSchema.optional(),
    description: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { error: 'Nothing to update' });
export type UpdateBrandInput = z.input<typeof updateBrandInputSchema>;

export const brandDtoSchema = z.object({
  id: idSchema,
  organizationId: idSchema,
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  revision: z.number().int(),
  archivedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type BrandDto = z.infer<typeof brandDtoSchema>;

export function toBrandDto(brand: Brand): BrandDto {
  return {
    ...brand,
    archivedAt: brand.archivedAt?.toISOString() ?? null,
    createdAt: brand.createdAt.toISOString(),
    updatedAt: brand.updatedAt.toISOString(),
  };
}
