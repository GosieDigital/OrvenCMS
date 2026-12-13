import {
  coreContentModule,
  createContentReferenceResolvers,
  createContentService,
  createSchemaRegistry,
  type BlockInstance,
} from '@orven/content';
import {
  createInMemoryContentEntryRepository,
  createInMemoryMediaRepository,
  createInMemoryMediaStore,
} from '@orven/content/testing';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  createEventBus,
  organizationScope,
} from '@orven/core';
import { createNoopLogger } from '@orven/logger';
import type { RoleAssignment } from '@orven/permissions';
import { describe, expect, it } from 'vitest';
import {
  createGastronomyReferenceResolvers,
  createGastronomyScopeResolver,
  gastronomyContentModule,
} from './content.js';
import type { GastronomyEvents } from './events.js';
import { createGastronomyService, type Actor } from './service.js';
import { createInMemoryGastronomyRepositories } from './testing/index.js';

const auth = { method: 'session' as const };

async function setup() {
  const repositories = createInMemoryGastronomyRepositories();
  const gastronomy = createGastronomyService({
    repositories,
    events: createEventBus<GastronomyEvents>({ logger: createNoopLogger() }),
  });
  const registry = createSchemaRegistry()
    .use(coreContentModule)
    .use(gastronomyContentModule)
    .seal();
  const entries = createInMemoryContentEntryRepository();
  repositories.useContentReferences((organizationId, id) =>
    entries.referencesId(organizationId, id),
  );
  const media = { repository: createInMemoryMediaRepository(), store: createInMemoryMediaStore() };
  const content = createContentService({
    registry,
    entries,
    media,
    resolvers: [
      ...createGastronomyReferenceResolvers(repositories),
      ...createContentReferenceResolvers({ entries, media }),
    ],
    resolveScope: createGastronomyScopeResolver(repositories),
  });

  const actorFor = (userId: string, extra: RoleAssignment[] = []): Actor => ({
    userId,
    platformPermissions: ['platform:create-organization'],
    assignments: [
      ...repositories.ownerGrants
        .filter((grant) => grant.userId === userId)
        .map((grant): RoleAssignment => ({
          id: `owner-${grant.organizationId}`,
          userId,
          role: 'owner',
          scope: organizationScope(grant.organizationId),
        })),
      ...extra,
    ],
  });

  const owner = 'user-owner';
  const organization = await gastronomy.organizations.create(actorFor(owner), {
    name: 'Trattoria Group',
  });
  const tenant = await gastronomy.tenancy.resolve(actorFor(owner), organization.id, { auth });
  const brand = await gastronomy.brands.create(tenant, { name: 'Trattoria' });
  const location = await gastronomy.locations.create(tenant, brand.id, {
    name: 'Berlin Mitte',
    timeZone: 'Europe/Berlin',
    address: { line1: 'Torstraße 1', postalCode: '10119', city: 'Berlin', countryCode: 'DE' },
    openingHours: [{ day: 'monday', opens: '11:00', closes: '23:00' }],
  });
  const pasta = await gastronomy.dishes.create(tenant, {
    brandId: brand.id,
    name: 'Tagliatelle al ragù',
    allergens: ['gluten', 'eggs'],
    basePrice: { amountMinor: 1450, currency: 'EUR' },
    status: 'published',
  });
  const secret = await gastronomy.dishes.create(tenant, {
    brandId: brand.id,
    name: 'Secret special',
  });

  const other = 'user-other';
  const otherOrganization = await gastronomy.organizations.create(actorFor(other), {
    name: 'Other',
  });
  const otherTenant = await gastronomy.tenancy.resolve(actorFor(other), otherOrganization.id, {
    auth,
  });
  const foreignDish = await gastronomy.dishes.create(otherTenant, {
    name: 'Foreign',
    status: 'published',
  });

  return {
    registry,
    content,
    gastronomy,
    tenant,
    organization,
    brand,
    location,
    pasta,
    secret,
    foreignDish,
    otherTenant,
  };
}

const block = (type: string, data: Record<string, unknown>): BlockInstance => ({
  id: `${type}-1`,
  type,
  version: 1,
  data: data as BlockInstance['data'],
});

describe('gastronomy content module', () => {
  it('registers blocks and templates on top of the core library', async () => {
    const { registry } = await setup();
    expect(registry.getContentType('page').templates).toEqual(
      expect.arrayContaining(['standard', 'landing', 'locationPage', 'brandHome']),
    );
    expect(registry.getBlock('featured-dishes')?.source).toBe('gastronomy');
    const defaults = registry.createDefaults('page', 'locationPage');
    expect(
      (defaults.layout as unknown as BlockInstance[]).map((instance) => instance.type),
    ).toEqual(['restaurant-hero', 'location-info', 'opening-hours', 'featured-dishes']);
  });

  it('builds a location page that references real dishes and locations without copying them', async () => {
    const { content, tenant, organization, brand, location, pasta, secret } = await setup();
    const entry = await content.entries.create(tenant, {
      contentType: 'page',
      locale: 'en',
      title: 'Berlin Mitte',
      slug: 'berlin-mitte',
      template: 'locationPage',
      brandId: brand.id,
      locationId: location.id,
      data: {
        layout: [
          block('restaurant-hero', { heading: 'Trattoria Berlin', location: { id: location.id } }),
          block('location-info', { location: { id: location.id } }),
          block('opening-hours', { location: { id: location.id } }),
          block('featured-dishes', { dishes: [{ id: pasta.id }, { id: secret.id }] }),
        ],
      },
    });
    // Stored content holds ids only.
    expect(JSON.stringify(entry.data)).not.toContain('Tagliatelle');

    const preview = await content.entries.preview(tenant, entry.id);
    expect(Object.keys(preview.included.dish ?? {})).toHaveLength(2);

    await content.entries.publish(tenant, entry.id);
    const delivered = await content.delivery.get(organization.id, {
      contentType: 'page',
      locale: 'en',
      slug: 'berlin-mitte',
      brandId: brand.id,
      locationId: location.id,
    });
    expect(delivered.included.location?.[location.id]).toMatchObject({
      name: 'Berlin Mitte',
      openingHours: [{ day: 'monday', opens: '11:00', closes: '23:00' }],
    });
    // Live data: price and allergens come from the dish record.
    expect(delivered.included.dish?.[pasta.id]).toMatchObject({
      name: 'Tagliatelle al ragù',
      basePrice: { amountMinor: 1450, currency: 'EUR' },
      allergens: expect.arrayContaining(['gluten', 'eggs']) as unknown,
    });
    // Draft dishes are never delivered publicly.
    expect(delivered.included.dish?.[secret.id]).toBeUndefined();
  });

  it('refuses to delete a dish that draft or published content references (D7, GAS-03)', async () => {
    const { content, gastronomy, tenant, brand, pasta, secret } = await setup();
    const page = (dishes: string[]) => ({
      layout: [block('featured-dishes', { dishes: dishes.map((id) => ({ id })) })],
    });
    const entry = await content.entries.create(tenant, {
      contentType: 'page',
      locale: 'en',
      title: 'Menu',
      slug: 'menu',
      brandId: brand.id,
      data: page([pasta.id, secret.id]),
    });
    // Draft reference: refused, nothing is deleted.
    await expect(gastronomy.dishes.delete(tenant, secret.id)).rejects.toMatchObject({
      constructor: ConflictError,
      reason: 'reference_conflict',
    });
    expect(await gastronomy.dishes.get(tenant, secret.id)).toMatchObject({ id: secret.id });

    // Published reference that the draft no longer has: still refused.
    await content.entries.publish(tenant, entry.id);
    const published = await content.entries.get(tenant, entry.id);
    await content.entries.update(tenant, entry.id, {
      data: page([]),
      revision: published.revision,
    });
    await expect(gastronomy.dishes.delete(tenant, pasta.id)).rejects.toThrow(
      'This dish is used by content',
    );
    await expect(gastronomy.dishes.delete(tenant, secret.id)).rejects.toThrow(ConflictError);

    // Once no draft or published data references it, the dish can be deleted.
    await content.entries.unpublish(tenant, entry.id);
    await gastronomy.dishes.delete(tenant, secret.id);
    await expect(gastronomy.dishes.get(tenant, secret.id)).rejects.toThrow(NotFoundError);
  });

  it('rejects references to another organization and forged scopes', async () => {
    const { content, tenant, brand, foreignDish, otherTenant } = await setup();
    await expect(
      content.entries.create(tenant, {
        contentType: 'page',
        locale: 'en',
        title: 'Menu',
        slug: 'menu',
        template: 'standard',
        data: { layout: [block('featured-dishes', { dishes: [{ id: foreignDish.id }] })] },
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      content.entries.create(otherTenant, {
        contentType: 'page',
        locale: 'en',
        title: 'Hijack',
        slug: 'hijack',
        template: 'standard',
        brandId: brand.id,
      }),
    ).rejects.toThrow(NotFoundError);
  });
});
