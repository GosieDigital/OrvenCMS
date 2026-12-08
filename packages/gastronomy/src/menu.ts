/**
 * Prepared domain models for menus, ingredients, availability and media.
 *
 * These schemas define the target shape of the hospitality model so that
 * contracts, admin UI and integrations can be designed against them. They are
 * NOT yet persisted or exposed through the REST API (planned after 0.0.1, see
 * docs/roadmap.md).
 */
import { publicationStatusSchema } from '@orven/content';
import { z } from 'zod';
import { allergenSchema } from './allergens.js';
import { idSchema, moneySchema, nameSchema } from './common.js';
import { weekdaySchema } from './opening-hours.js';

export const ingredientSchema = z.object({
  id: idSchema,
  organizationId: idSchema,
  name: nameSchema,
  allergens: z.array(allergenSchema),
});
export type Ingredient = z.infer<typeof ingredientSchema>;

/** Reference to an asset managed by @orven/storage. */
export const mediaReferenceSchema = z.object({
  assetId: idSchema,
  alt: z.string().max(300).nullable(),
});
export type MediaReference = z.infer<typeof mediaReferenceSchema>;

/** A price, optionally limited to a validity window (e.g. seasonal pricing). */
export const priceSchema = moneySchema.extend({
  label: z.string().max(60).nullable(),
  validFrom: z.iso.date().nullable(),
  validUntil: z.iso.date().nullable(),
});
export type Price = z.infer<typeof priceSchema>;

/** When something can be ordered, in the location's local time. */
export const availabilitySchema = z.object({
  days: z.array(weekdaySchema).min(1),
  from: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  until: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
});
export type Availability = z.infer<typeof availabilitySchema>;

export const menuItemSchema = z.object({
  id: idSchema,
  dishId: idSchema,
  prices: z.array(priceSchema).min(1),
  availability: z.array(availabilitySchema),
  soldOut: z.boolean(),
  position: z.int().min(0),
});
export type MenuItem = z.infer<typeof menuItemSchema>;

export const menuCategorySchema = z.object({
  id: idSchema,
  name: nameSchema,
  position: z.int().min(0),
  items: z.array(menuItemSchema),
});
export type MenuCategory = z.infer<typeof menuCategorySchema>;

export const menuSchema = z.object({
  id: idSchema,
  organizationId: idSchema,
  brandId: idSchema,
  /** Locations the menu is served at. Empty = all locations of the brand. */
  locationIds: z.array(idSchema),
  name: nameSchema,
  status: publicationStatusSchema,
  categories: z.array(menuCategorySchema),
});
export type Menu = z.infer<typeof menuSchema>;
