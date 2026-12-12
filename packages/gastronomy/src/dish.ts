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
 * Publication states of a dish (ADR 0015):
 *
 * - `draft`: never published, not delivered;
 * - `published`: the latest published snapshot is delivered;
 * - `unpublished`: was published and withdrawn; not delivered, snapshots kept.
 *
 *   draft ──publish──▶ published ──unpublish──▶ unpublished
 *                         ▲                          │
 *                         └─────────publish──────────┘
 */
export const DISH_STATUSES = ['draft', 'published', 'unpublished'] as const;
export const dishStatusSchema = z.enum(DISH_STATUSES);
export type DishStatus = z.infer<typeof dishStatusSchema>;

/**
 * Status values accepted in requests. `archived` is the pre-ADR-0015 name and
 * is deprecated: on update it means `unpublished` (or nothing for a draft), on
 * create it means `draft`. It is never returned.
 */
const requestedDishStatusSchema = z.enum([...DISH_STATUSES, 'archived']);
export type RequestedDishStatus = z.infer<typeof requestedDishStatusSchema>;

/**
 * Domain entity: a dish in the catalog of an organization, optionally owned by
 * a brand. Location-specific prices and availability belong to menu items.
 *
 * The record is the **working copy** (ADR 0015). Editing it never changes what
 * guests see: delivery reads the latest published snapshot (`DishVersion`).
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
  status: DishStatus;
  /** Time of the latest publication, `null` if never published. */
  publishedAt: Date | null;
  /** Advances with every write; compare-and-set token (`If-Match`). */
  revision: number;
  /** Number of the latest published snapshot, `null` while a draft. */
  publishedVersion: number | null;
  /** Working-copy revision the latest snapshot matches, `null` while a draft. */
  publishedRevision: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The publicly delivered part of a dish, frozen at publication time. */
export interface DishSnapshot {
  brandId: string | null;
  name: string;
  slug: string;
  description: string | null;
  allergens: Allergen[];
  dietaryTags: DietaryTag[];
  basePrice: Money | null;
}

/** An immutable published snapshot of a dish. */
export interface DishVersion {
  organizationId: string;
  dishId: string;
  version: number;
  snapshot: DishSnapshot;
  publishedBy: string | null;
  publishedAt: Date;
}

/** The latest published snapshot of a delivered dish. */
export interface PublishedDish {
  id: string;
  organizationId: string;
  version: number;
  snapshot: DishSnapshot;
  publishedAt: Date;
}

export function snapshotOf(dish: Dish): DishSnapshot {
  return {
    brandId: dish.brandId,
    name: dish.name,
    slug: dish.slug,
    description: dish.description,
    allergens: [...dish.allergens],
    dietaryTags: [...dish.dietaryTags],
    basePrice: dish.basePrice === null ? null : { ...dish.basePrice },
  };
}

/** Whether the working copy differs from the latest published snapshot. */
export function hasUnpublishedChanges(dish: Dish): boolean {
  return dish.publishedRevision !== null && dish.publishedRevision !== dish.revision;
}

export const createDishInputSchema = z.object({
  brandId: idSchema.nullable().default(null),
  name: nameSchema,
  slug: slugSchema.optional(),
  description: z.string().trim().max(2000).nullable().default(null),
  allergens: z.array(allergenSchema).max(14).default([]),
  dietaryTags: z.array(dietaryTagSchema).max(20).default([]),
  basePrice: moneySchema.nullable().default(null),
  /** `published` publishes immediately and requires `dish:publish`. */
  status: requestedDishStatusSchema.default('draft'),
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
    /**
     * Deprecated: use the publish and unpublish operations. Any status change,
     * and `published` (re-publish), requires `dish:publish`.
     */
    status: requestedDishStatusSchema,
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'At least one field must be provided');
export type UpdateDishInput = z.input<typeof updateDishInputSchema>;

export const dishListFilterSchema = z.object({
  brandId: idSchema.optional(),
  status: dishStatusSchema.optional(),
});
export type DishListFilter = z.infer<typeof dishListFilterSchema>;

/**
 * What the caller may do with a dish right now, computed by the server with the
 * same checks that authorize the request (P3-07). The server still authorizes
 * every request; these only tell a client which actions to offer.
 */
export const dishCapabilitiesSchema = z
  .object({
    /** Edit the working copy (`dish:update` at the dish scope). */
    update: z.boolean(),
    /**
     * Publish the working copy: `dish:publish` at the dish scope and, when the
     * delivered snapshot belongs to another brand, at that brand too (ADR 0015).
     */
    publish: z.boolean(),
    /** Stop delivery: the publish rule, and the dish is published. */
    unpublish: z.boolean(),
    /** Delete: `dish:delete`, plus the publish rule once the dish has been published. */
    delete: z.boolean(),
    /**
     * Restore a published snapshot: the dish has one, plus `dish:update` and the
     * publish rule. Restoring a snapshot of another brand also needs both
     * permissions at that brand.
     */
    restoreVersion: z.boolean(),
  })
  .meta({ id: 'DishCapabilities' });
export type DishCapabilities = z.infer<typeof dishCapabilitiesSchema>;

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
  status: dishStatusSchema,
  publishedAt: timestampSchema.nullable(),
  revision: z.int().min(1),
  publishedVersion: z.int().min(1).nullable(),
  /** The working copy differs from what is delivered; publish to make it live. */
  hasUnpublishedChanges: z.boolean(),
  /** Actions the caller may take on this dish; see `DishCapabilities`. */
  capabilities: dishCapabilitiesSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type DishDto = z.infer<typeof dishDtoSchema>;

export function toDishDto(dish: Dish, capabilities: DishCapabilities): DishDto {
  const { publishedRevision: _publishedRevision, ...rest } = dish;
  return {
    ...rest,
    hasUnpublishedChanges: hasUnpublishedChanges(dish),
    capabilities: { ...capabilities },
    publishedAt: dish.publishedAt?.toISOString() ?? null,
    createdAt: dish.createdAt.toISOString(),
    updatedAt: dish.updatedAt.toISOString(),
  };
}

export const dishSnapshotSchema = z.object({
  brandId: idSchema.nullable(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  allergens: z.array(allergenSchema),
  dietaryTags: z.array(dietaryTagSchema),
  basePrice: moneySchema.nullable(),
});

export const dishVersionDtoSchema = z.object({
  dishId: idSchema,
  version: z.int().min(1),
  snapshot: dishSnapshotSchema,
  publishedBy: idSchema.nullable(),
  publishedAt: timestampSchema,
});
export type DishVersionDto = z.infer<typeof dishVersionDtoSchema>;

export function toDishVersionDto(version: DishVersion): DishVersionDto {
  return {
    dishId: version.dishId,
    version: version.version,
    snapshot: version.snapshot,
    publishedBy: version.publishedBy,
    publishedAt: version.publishedAt.toISOString(),
  };
}
