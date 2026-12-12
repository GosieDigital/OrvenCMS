import type { Brand } from './brand.js';
import type { Dish, DishVersion } from './dish.js';
import type { Location } from './location.js';
import type { Organization } from './organization.js';

/** Domain events emitted after successful state changes. */
export interface GastronomyEvents {
  [type: string]: unknown;
  'organization.created': { organization: Organization; actorUserId: string };
  'organization.updated': {
    organization: Organization;
    previous: Organization;
    actorUserId: string;
  };
  'brand.created': { brand: Brand; actorUserId: string };
  'brand.updated': { brand: Brand; previous: Brand; actorUserId: string };
  'brand.archived': { brand: Brand; actorUserId: string };
  'brand.restored': { brand: Brand; actorUserId: string };
  'location.created': { location: Location; actorUserId: string };
  'location.updated': { location: Location; previous: Location; actorUserId: string };
  'location.archived': { location: Location; actorUserId: string };
  'location.restored': { location: Location; actorUserId: string };
  'dish.created': { dish: Dish; actorUserId: string };
  'dish.updated': { dish: Dish; previous: Dish; actorUserId: string };
  'dish.published': { dish: Dish; version: DishVersion; actorUserId: string };
  'dish.unpublished': { dish: Dish; previous: Dish; actorUserId: string };
  'dish.deleted': { dish: Dish; actorUserId: string };
}
