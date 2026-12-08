import { z } from 'zod';

/**
 * The 14 allergens that must be declared in the EU
 * (Regulation (EU) No 1169/2011, Annex II).
 */
export const ALLERGENS = [
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soybeans',
  'milk',
  'nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
] as const;
export const allergenSchema = z.enum(ALLERGENS);
export type Allergen = z.infer<typeof allergenSchema>;

export const DIETARY_TAGS = [
  'vegetarian',
  'vegan',
  'halal',
  'kosher',
  'gluten-free',
  'lactose-free',
  'spicy',
] as const;
export const dietaryTagSchema = z.enum(DIETARY_TAGS);
export type DietaryTag = z.infer<typeof dietaryTagSchema>;

/** De-duplicates and sorts so persisted lists are canonical. */
export function normalizeTags<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values)].sort();
}
