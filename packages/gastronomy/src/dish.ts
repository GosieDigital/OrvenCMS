import { publicationStatusSchema, type PublicationStatus } from '@orven/content';
import { z } from 'zod';
import { allergenSchema, dietaryTagSchema, type Allergen, type DietaryTag } from './allergens.js';
import {
  idSchema,
  moneySchema,
  nameSchema,
  slugSchema,
  timestampSchema,
  type Money,
} from './common.js';

/**
 * Domain entity: a dish in the catalog of an organization, optionally owned by
 * a brand. Location-specific prices and availability belong to menu items.
 */
export interface Dish {
  id: string;
  organizationId: string;
  /** `null` = organization-wide dish shared by all brands. */
  brandId: string | null;
  name: string;
  slug: string;
  description: string | null;
  allergens: Allergen[];
  dietaryTags: DietaryTag[];
  basePrice: Money | null;
  status: PublicationStatus;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const createDishInputSchema = z.object({
  brandId: idSchema.nullable().default(null),
  name: nameSchema,
  slug: slugSchema.optional(),
  description: z.string().trim().max(2000).nullable().default(null),
  allergens: z.array(allergenSchema).max(14).default([]),
  dietaryTags: z.array(dietaryTagSchema).max(20).default([]),
  basePrice: moneySchema.nullable().default(null),
  status: publicationStatusSchema.default('draft'),
});
export type CreateDishInput = z.input<typeof createDishInputSchema>;

export const updateDishInputSchema = z
  .object({
    brandId: idSchema.nullable(),
    name: nameSchema,
    slug: slugSchema,
    description: z.string().trim().max(2000).nullable(),
    allergens: z.array(allergenSchema).max(14),
    dietaryTags: z.array(dietaryTagSchema).max(20),
    basePrice: moneySchema.nullable(),
    status: publicationStatusSchema,
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'At least one field must be provided');
export type UpdateDishInput = z.input<typeof updateDishInputSchema>;

export const dishListFilterSchema = z.object({
  brandId: idSchema.optional(),
  status: publicationStatusSchema.optional(),
});
export type DishListFilter = z.infer<typeof dishListFilterSchema>;

export const dishDtoSchema = z.object({
  id: idSchema,
  organizationId: idSchema,
  brandId: idSchema.nullable(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  allergens: z.array(allergenSchema),
  dietaryTags: z.array(dietaryTagSchema),
  basePrice: moneySchema.nullable(),
  status: publicationStatusSchema,
  publishedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type DishDto = z.infer<typeof dishDtoSchema>;

export function toDishDto(dish: Dish): DishDto {
  return {
    ...dish,
    publishedAt: dish.publishedAt?.toISOString() ?? null,
    createdAt: dish.createdAt.toISOString(),
    updatedAt: dish.updatedAt.toISOString(),
  };
}
