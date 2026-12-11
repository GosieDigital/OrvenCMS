import type {
  ContentModule,
  JsonObject,
  ReferenceResolver,
  ScopeResolver,
  ScopeWriteGuard,
} from '@orven/content';
import {
  InvalidStateError,
  NotFoundError,
  brandScope,
  locationScope,
  organizationScope,
} from '@orven/core';
import type { Brand } from './brand.js';
import { idSchema } from './common.js';
import type { Dish, PublishedDish } from './dish.js';
import type { Location } from './location.js';
import type { GastronomyRepositories } from './ports.js';

/**
 * Hospitality blocks for the page builder. Blocks store references (ids) to
 * dishes, locations and brands. The records themselves stay in the gastronomy
 * tables and are resolved at delivery time, so prices, allergens and opening
 * hours are never copied into content.
 */
export const gastronomyContentModule: ContentModule = {
  name: 'gastronomy',
  register(registry) {
    registry
      .registerReferenceTarget({ name: 'dish', label: 'Dish', source: 'gastronomy' })
      .registerReferenceTarget({ name: 'location', label: 'Location', source: 'gastronomy' })
      .registerReferenceTarget({ name: 'brand', label: 'Brand', source: 'gastronomy' });

    const heading = { name: 'heading', type: 'text', label: 'Heading', maxLength: 120 };
    const source = 'gastronomy';
    const category = 'Gastronomy';

    registry
      .registerBlock({
        type: 'restaurant-hero',
        label: 'Restaurant hero',
        description: 'Hero with the name and address of a location or brand',
        icon: 'utensils',
        category,
        source,
        fields: [
          { ...heading, required: true },
          { name: 'subheading', type: 'textarea', label: 'Subheading', maxLength: 300 },
          { name: 'image', type: 'media', label: 'Image' },
          { name: 'location', type: 'relationship', target: 'location', label: 'Location' },
          { name: 'brand', type: 'relationship', target: 'brand', label: 'Brand' },
          { name: 'action', type: 'component', component: 'button', label: 'Call to action' },
        ],
      })
      .registerBlock({
        type: 'featured-dishes',
        label: 'Featured dishes',
        description: 'Hand-picked dishes with live prices and allergens',
        icon: 'star',
        category,
        source,
        fields: [
          heading,
          { name: 'intro', type: 'textarea', label: 'Introduction', maxLength: 400 },
          {
            name: 'dishes',
            type: 'relationship',
            target: 'dish',
            multiple: true,
            maxItems: 12,
            label: 'Dishes',
            required: true,
          },
          { name: 'showPrices', type: 'boolean', label: 'Show prices', defaultValue: true },
          { name: 'showAllergens', type: 'boolean', label: 'Show allergens', defaultValue: true },
        ],
      })
      .registerBlock({
        type: 'dish-grid',
        label: 'Dish grid',
        description: 'Grid of dishes, e.g. a category of the menu',
        icon: 'layout-grid',
        category,
        source,
        fields: [
          heading,
          {
            name: 'dishes',
            type: 'relationship',
            target: 'dish',
            multiple: true,
            maxItems: 60,
            label: 'Dishes',
            required: true,
          },
          {
            name: 'columns',
            type: 'select',
            label: 'Columns',
            options: ['2', '3', '4'],
            defaultValue: '3',
          },
        ],
      })
      .registerBlock({
        type: 'dish-card',
        label: 'Dish card',
        description: 'A single dish with image and description',
        icon: 'square',
        category,
        source,
        fields: [
          { name: 'dish', type: 'relationship', target: 'dish', label: 'Dish', required: true },
          { name: 'image', type: 'media', label: 'Image' },
          { name: 'note', type: 'textarea', label: 'Note', maxLength: 300 },
        ],
      })
      .registerBlock({
        type: 'allergen-info',
        label: 'Allergen information',
        description: 'Allergen legend and notice; allergens come from the referenced dishes',
        icon: 'info',
        category,
        source,
        fields: [
          heading,
          { name: 'notice', type: 'richText', label: 'Notice' },
          {
            name: 'dishes',
            type: 'relationship',
            target: 'dish',
            multiple: true,
            maxItems: 100,
            label: 'Dishes',
          },
          {
            name: 'showLegend',
            type: 'boolean',
            label: 'Show allergen legend',
            defaultValue: true,
          },
        ],
      })
      .registerBlock({
        type: 'opening-hours',
        label: 'Opening hours',
        description: 'Live opening hours of a location',
        icon: 'clock',
        category,
        source,
        fields: [
          heading,
          {
            name: 'location',
            type: 'relationship',
            target: 'location',
            label: 'Location',
            required: true,
          },
          { name: 'note', type: 'textarea', label: 'Note (e.g. holidays)', maxLength: 300 },
        ],
      })
      .registerBlock({
        type: 'location-info',
        label: 'Location information',
        description: 'Address, map link and opening hours of a location',
        icon: 'map-pin',
        category,
        source,
        fields: [
          heading,
          {
            name: 'location',
            type: 'relationship',
            target: 'location',
            label: 'Location',
            required: true,
          },
          { name: 'showMap', type: 'boolean', label: 'Show map', defaultValue: true },
        ],
      })
      .registerBlock({
        type: 'location-selector',
        label: 'Location selector',
        description: 'List of locations to choose from',
        icon: 'map',
        category,
        source,
        fields: [
          heading,
          {
            name: 'locations',
            type: 'relationship',
            target: 'location',
            multiple: true,
            maxItems: 100,
            label: 'Locations',
            required: true,
          },
        ],
      })
      .registerBlock({
        type: 'brand-overview',
        label: 'Brand overview',
        description: 'Name and description of a brand',
        icon: 'award',
        category,
        source,
        fields: [
          { name: 'brand', type: 'relationship', target: 'brand', label: 'Brand', required: true },
          { name: 'image', type: 'media', label: 'Image' },
          { name: 'text', type: 'richText', label: 'Additional text' },
        ],
      })
      .registerBlock({
        type: 'reservation-link',
        label: 'Reservation link',
        description: 'Link to an external reservation system (no reservations are stored)',
        icon: 'calendar-check',
        category,
        source,
        fields: [
          { ...heading, label: 'Heading' },
          { name: 'label', type: 'text', label: 'Button label', required: true, maxLength: 60 },
          { name: 'url', type: 'url', label: 'Reservation URL', required: true },
          { name: 'location', type: 'relationship', target: 'location', label: 'Location' },
        ],
      })
      .registerBlock({
        type: 'restaurant-gallery',
        label: 'Restaurant gallery',
        description: 'Photos of a location',
        icon: 'images',
        category,
        source,
        fields: [
          heading,
          {
            name: 'images',
            type: 'media',
            label: 'Images',
            multiple: true,
            maxItems: 48,
            required: true,
          },
          { name: 'location', type: 'relationship', target: 'location', label: 'Location' },
        ],
      })
      .registerBlock({
        type: 'contact-information',
        label: 'Contact information',
        description: 'Address of a location with optional phone and email',
        icon: 'phone',
        category,
        source,
        fields: [
          heading,
          {
            name: 'location',
            type: 'relationship',
            target: 'location',
            label: 'Location',
            required: true,
          },
          { name: 'phone', type: 'text', label: 'Phone', maxLength: 40 },
          { name: 'email', type: 'email', label: 'Email' },
        ],
      });

    registry
      .registerTemplate({
        name: 'locationPage',
        label: 'Location page',
        description: 'Page of one restaurant location',
        contentTypes: ['page'],
        requiredBlocks: ['location-info'],
        uniqueBlocks: ['location-info', 'opening-hours'],
        firstBlock: ['restaurant-hero', 'hero'],
        defaultBlocks: [
          { type: 'restaurant-hero', data: {} },
          { type: 'location-info', data: {} },
          { type: 'opening-hours', data: {} },
          { type: 'featured-dishes', data: {} },
        ],
        maxBlocks: 40,
        source,
      })
      .registerTemplate({
        name: 'brandHome',
        label: 'Brand home page',
        description: 'Home page of a brand with its locations',
        contentTypes: ['page'],
        requiredBlocks: ['brand-overview'],
        uniqueBlocks: ['brand-overview', 'location-selector'],
        defaultBlocks: [
          { type: 'restaurant-hero', data: {} },
          { type: 'brand-overview', data: {} },
          { type: 'location-selector', data: {} },
        ],
        maxBlocks: 40,
        source,
      });
  },
};

function toDeliveredDish(dish: Dish): JsonObject {
  return {
    id: dish.id,
    brandId: dish.brandId,
    name: dish.name,
    slug: dish.slug,
    description: dish.description,
    allergens: dish.allergens,
    dietaryTags: dish.dietaryTags,
    basePrice: dish.basePrice,
    status: dish.status,
  };
}

/** Delivery reads the immutable published snapshot, never the working copy (ADR 0015). */
function toDeliveredSnapshot(dish: PublishedDish): JsonObject {
  const { snapshot } = dish;
  return {
    id: dish.id,
    brandId: snapshot.brandId,
    name: snapshot.name,
    slug: snapshot.slug,
    description: snapshot.description,
    allergens: snapshot.allergens,
    dietaryTags: snapshot.dietaryTags,
    basePrice: snapshot.basePrice,
    status: 'published',
  };
}

function toDeliveredLocation(location: Location): JsonObject {
  return {
    id: location.id,
    brandId: location.brandId,
    name: location.name,
    slug: location.slug,
    timeZone: location.timeZone,
    address: location.address,
    openingHours: location.openingHours,
  };
}

function toDeliveredBrand(brand: Brand): JsonObject {
  return { id: brand.id, name: brand.name, slug: brand.slug, description: brand.description };
}

const validIds = (ids: readonly string[]) => ids.filter((id) => idSchema.safeParse(id).success);

/**
 * Resolvers for gastronomy references. In draft mode the editor's access is
 * applied (a brand editor cannot reference another brand's dishes) and the
 * working copy is shown; in published mode only the latest published snapshot
 * of published dishes is returned (ADR 0015). Brands and locations are
 * public business information and have no draft state.
 */
export function createGastronomyReferenceResolvers(
  repositories: Pick<GastronomyRepositories, 'brands' | 'locations' | 'dishes'>,
): ReferenceResolver[] {
  return [
    {
      target: 'dish',
      async resolve({ organizationId, ids, mode, tenant }) {
        if (mode === 'published') {
          const published = await repositories.dishes.findPublishedByIds(
            organizationId,
            validIds(ids),
          );
          return new Map(published.map((dish) => [dish.id, toDeliveredSnapshot(dish)]));
        }
        // Draft mode (editor preview): the working copy, within the editor's access.
        const dishes = await repositories.dishes.findByIds(organizationId, validIds(ids));
        const visible = dishes.filter((dish) => {
          const scope =
            dish.brandId === null
              ? organizationScope(organizationId)
              : brandScope(organizationId, dish.brandId);
          return tenant?.can('dish:read', scope) ?? false;
        });
        return new Map(visible.map((dish) => [dish.id, toDeliveredDish(dish)]));
      },
    },
    {
      target: 'location',
      async resolve({ organizationId, ids, mode, tenant }) {
        const locations = await repositories.locations.findByIds(organizationId, validIds(ids));
        const visible = locations.filter(
          (location) =>
            mode === 'published' ||
            (tenant?.can(
              'location:read',
              locationScope(organizationId, location.brandId, location.id),
            ) ??
              false),
        );
        return new Map(visible.map((location) => [location.id, toDeliveredLocation(location)]));
      },
    },
    {
      target: 'brand',
      async resolve({ organizationId, ids, mode, tenant }) {
        const brands = await repositories.brands.findByIds(organizationId, validIds(ids));
        const visible = brands.filter(
          (brand) =>
            mode === 'published' ||
            (tenant?.can('brand:read', brandScope(organizationId, brand.id)) ?? false),
        );
        return new Map(visible.map((brand) => [brand.id, toDeliveredBrand(brand)]));
      },
    },
  ];
}

/** Verifies brand/location ids against the organization (the content engine's scope port). */
export function createGastronomyScopeResolver(
  repositories: Pick<GastronomyRepositories, 'brands' | 'locations'>,
): ScopeResolver {
  return async (organizationId, { brandId, locationId }) => {
    if (locationId) {
      const location = idSchema.safeParse(locationId).success
        ? await repositories.locations.findById(organizationId, locationId)
        : null;
      if (!location || (brandId && location.brandId !== brandId)) {
        throw new NotFoundError('Location', locationId);
      }
      return locationScope(organizationId, location.brandId, location.id);
    }
    if (brandId) {
      const brand = idSchema.safeParse(brandId).success
        ? await repositories.brands.findById(organizationId, brandId)
        : null;
      if (!brand) throw new NotFoundError('Brand', brandId);
      return brandScope(organizationId, brand.id);
    }
    return organizationScope(organizationId);
  };
}

/**
 * Refuses new content entries and media in archived brands and locations
 * (GAS-01, ADR 0017). The content service runs it after its permission check,
 * so callers without access never learn whether a scope is archived.
 */
export function createGastronomyScopeWriteGuard(
  repositories: Pick<GastronomyRepositories, 'brands' | 'locations'>,
): ScopeWriteGuard {
  return async (scope) => {
    if (scope.level === 'organization') return;
    const brand = await repositories.brands.findById(scope.organizationId, scope.brandId);
    if (!brand) throw new NotFoundError('Brand', scope.brandId);
    if (brand.archivedAt !== null) {
      throw new InvalidStateError('Brand is archived; restore it first');
    }
    if (scope.level === 'location') {
      const location = await repositories.locations.findById(
        scope.organizationId,
        scope.locationId,
      );
      if (!location) throw new NotFoundError('Location', scope.locationId);
      if (location.archivedAt !== null) {
        throw new InvalidStateError('Location is archived; restore it first');
      }
    }
  };
}
