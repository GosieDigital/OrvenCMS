import { describe, expect, it } from 'vitest';
import { PUBLICATION_STATUSES as DOMAIN_STATUSES } from '@orven/content';
import {
  ALLERGENS as DOMAIN_ALLERGENS,
  DIETARY_TAGS as DOMAIN_TAGS,
  DISH_STATUSES as DOMAIN_DISH_STATUSES,
  WEEKDAYS as DOMAIN_WEEKDAYS,
} from '@orven/gastronomy';
import { ALLERGENS, DIETARY_TAGS, DISH_STATUSES, PUBLICATION_STATUSES, WEEKDAYS } from './index.js';

describe('reference data', () => {
  it('matches the domain definitions', () => {
    expect(ALLERGENS).toEqual(DOMAIN_ALLERGENS);
    expect(DIETARY_TAGS).toEqual(DOMAIN_TAGS);
    expect(PUBLICATION_STATUSES).toEqual(DOMAIN_STATUSES);
    expect(DISH_STATUSES).toEqual(DOMAIN_DISH_STATUSES);
    expect(WEEKDAYS).toEqual(DOMAIN_WEEKDAYS);
  });
});
