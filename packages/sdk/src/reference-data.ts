import type { Allergen, DietaryTag } from '@orven/gastronomy';

/**
 * Reference values for UIs. Kept as plain constants so browser bundles do not
 * pull in the domain package or Zod; a unit test guarantees they match
 * @orven/gastronomy exactly.
 */
export const ALLERGENS: readonly Allergen[] = [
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
];

export const DIETARY_TAGS: readonly DietaryTag[] = [
  'vegetarian',
  'vegan',
  'halal',
  'kosher',
  'gluten-free',
  'lactose-free',
  'spicy',
];

export const PUBLICATION_STATUSES = ['draft', 'published', 'archived'] as const;

/** Publication states of dishes (ADR 0015); content entries use `PUBLICATION_STATUSES`. */
export const DISH_STATUSES = ['draft', 'published', 'unpublished'] as const;

/** Days of opening periods, Monday first. */
export const WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

/**
 * Built-in roles, for role pickers. The server validates every role and
 * computes permissions itself; clients read effective permissions from
 * `client.access(organizationId)`.
 */
export const ROLES = ['owner', 'admin', 'manager', 'editor', 'viewer'] as const;
