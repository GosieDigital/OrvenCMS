import type { Brand } from './brand.js';
import type { Dish } from './dish.js';
import type { Location } from './location.js';
import type { Organization } from './organization.js';

/** Domain events emitted after successful state changes. */
export interface GastronomyEvents {
  [type: string]: unknown;
  'organization.created': { organization: Organization; actorUserId: string };
  'brand.created': { brand: Brand; actorUserId: string };
  'location.created': { location: Location; actorUserId: string };
  'dish.created': { dish: Dish; actorUserId: string };
  'dish.updated': { dish: Dish; previous: Dish; actorUserId: string };
  'dish.deleted': { dish: Dish; actorUserId: string };
}
