import { describe, expect, it, beforeEach } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
  brandScope,
  createEventBus,
  organizationScope,
} from '@orven/core';
import { createNoopLogger } from '@orven/logger';
import type { Role, RoleAssignment } from '@orven/permissions';
import {
  createGastronomyService,
  slugify,
  type Actor,
  type CreateLocationInput,
  type GastronomyEvents,
} from './index.js';
import { createInMemoryGastronomyRepositories } from './testing/index.js';

const location: CreateLocationInput = {
  name: 'Berlin Mitte',
  timeZone: 'Europe/Berlin',
  address: { line1: 'Torstraße 1', postalCode: '10119', city: 'Berlin', countryCode: 'DE' },
  openingHours: [{ day: 'monday', opens: '11:00', closes: '23:00' }],
};

function setup() {
  const repositories = createInMemoryGastronomyRepositories();
  const events = createEventBus<GastronomyEvents>({ logger: createNoopLogger() });
  const service = createGastronomyService({ repositories, events });
  /** Builds an actor whose assignments mirror what the database would return. */
  const actor = (userId: string, grants: [Role, RoleAssignment['scope']][] = []): Actor => ({
    userId,
    assignments: [
      ...repositories.ownerGrants
        .filter((grant) => grant.userId === userId)
        .map((grant): RoleAssignment => ({
          id: `owner-${grant.organizationId}`,
          userId,
          role: 'owner',
          scope: organizationScope(grant.organizationId),
        })),
      ...grants.map(([role, scope], index): RoleAssignment => ({
        id: `${userId}-${index}`,
        userId,
        role,
        scope,
      })),
    ],
  });
  return { repositories, events, service, actor };
}

describe('slugify', () => {
  it('creates URL-safe slugs', () => {
    expect(slugify('Wiener Schnitzel & Erdäpfelsalat')).toBe('wiener-schnitzel-erdapfelsalat');
    expect(slugify('Straße')).toBe('strasse');
    expect(slugify('***')).toBe('item');
  });
});

describe('gastronomy service – vertical slice', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it('creates organization → brand → location → dish and reads the dish back', async () => {
    const { service, actor, events } = ctx;
    const emitted: string[] = [];
    events.on('dish.created', ({ dish }) => {
      emitted.push(dish.name);
    });

    const organization = await service.organizations.create(actor('alice'), {
      name: 'Trattoria Group',
    });
    expect(organization).toMatchObject({ slug: 'trattoria-group', defaultCurrency: 'EUR' });

    const alice = actor('alice');
    const brand = await service.brands.create(alice, organization.id, { name: 'Trattoria' });
    const created = await service.locations.create(alice, organization.id, brand.id, location);
    expect(created.address.line2).toBeNull();

    const dish = await service.dishes.create(alice, organization.id, {
      brandId: brand.id,
      name: 'Spaghetti Carbonara',
      allergens: ['milk', 'gluten', 'eggs', 'milk'],
      basePrice: { amountMinor: 1450, currency: 'EUR' },
    });
    expect(dish.allergens).toEqual(['eggs', 'gluten', 'milk']);
    expect(dish.status).toBe('draft');
    expect(emitted).toEqual(['Spaghetti Carbonara']);

    await expect(service.dishes.get(alice, organization.id, dish.id)).resolves.toEqual(dish);
    const list = await service.dishes.list(alice, organization.id);
    expect(list.items.map((item) => item.id)).toEqual([dish.id]);
  });

  it('validates input at the service boundary', async () => {
    const { service, actor } = ctx;
    const organization = await service.organizations.create(actor('alice'), { name: 'Org' });
    await expect(
      service.dishes.create(actor('alice'), organization.id, {
        name: '',
        allergens: ['bacon'],
      } as never),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects duplicate slugs within an organization', async () => {
    const { service, actor } = ctx;
    const organization = await service.organizations.create(actor('alice'), { name: 'Org' });
    const alice = actor('alice');
    await service.dishes.create(alice, organization.id, { name: 'Tiramisu' });
    await expect(
      service.dishes.create(alice, organization.id, { name: 'Tiramisu' }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('applies the publication workflow on update', async () => {
    const { service, actor } = ctx;
    const organization = await service.organizations.create(actor('alice'), { name: 'Org' });
    const alice = actor('alice');
    const dish = await service.dishes.create(alice, organization.id, { name: 'Soup' });
    const published = await service.dishes.update(alice, organization.id, dish.id, {
      status: 'published',
    });
    expect(published.publishedAt).toBeInstanceOf(Date);
    const archived = await service.dishes.update(alice, organization.id, dish.id, {
      status: 'archived',
    });
    await expect(
      service.dishes.update(alice, organization.id, archived.id, { status: 'published' }),
    ).rejects.toBeInstanceOf(InvalidStateError);
  });
});

describe('gastronomy service – tenant isolation and RBAC', () => {
  it('hides other organizations entirely', async () => {
    const { service, actor } = setup();
    const orgA = await service.organizations.create(actor('alice'), { name: 'Org A' });
    const orgB = await service.organizations.create(actor('bob'), { name: 'Org B' });
    const dishB = await service.dishes.create(actor('bob'), orgB.id, { name: 'Secret recipe' });

    const alice = actor('alice');
    expect((await service.organizations.list(alice)).map((org) => org.id)).toEqual([orgA.id]);
    await expect(service.organizations.get(alice, orgB.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.dishes.get(alice, orgB.id, dishB.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(service.dishes.list(alice, orgB.id)).rejects.toBeInstanceOf(NotFoundError);
    // Asking for org B's dish through org A's path must not find it either.
    await expect(service.dishes.get(alice, orgA.id, dishB.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      service.dishes.update(alice, orgA.id, dishB.id, { name: 'Stolen' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses to attach records to a brand of another organization', async () => {
    const { service, actor } = setup();
    const orgA = await service.organizations.create(actor('alice'), { name: 'Org A' });
    const orgB = await service.organizations.create(actor('bob'), { name: 'Org B' });
    const brandB = await service.brands.create(actor('bob'), orgB.id, { name: 'Brand B' });
    const alice = actor('alice');
    await expect(
      service.dishes.create(alice, orgA.id, { name: 'Dish', brandId: brandB.id }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      service.locations.create(alice, orgA.id, brandB.id, location),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('limits brand-scoped editors to their brand', async () => {
    const { service, actor } = setup();
    const org = await service.organizations.create(actor('owner'), { name: 'Group' });
    const owner = actor('owner');
    const pizza = await service.brands.create(owner, org.id, { name: 'Pizza' });
    const sushi = await service.brands.create(owner, org.id, { name: 'Sushi' });
    await service.dishes.create(owner, org.id, { name: 'Margherita', brandId: pizza.id });
    const nigiri = await service.dishes.create(owner, org.id, {
      name: 'Nigiri',
      brandId: sushi.id,
    });
    await service.dishes.create(owner, org.id, { name: 'Water' });

    const editor = actor('erin', [['editor', brandScope(org.id, pizza.id)]]);
    const visible = await service.dishes.list(editor, org.id);
    expect(visible.items.map((dish) => dish.name)).toEqual(['Margherita']);
    await expect(service.dishes.get(editor, org.id, nigiri.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      service.dishes.create(editor, org.id, { name: 'Calzone', brandId: sushi.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      service.dishes.create(editor, org.id, { name: 'Org-wide' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      service.dishes.create(editor, org.id, { name: 'Calzone', brandId: pizza.id }),
    ).resolves.toMatchObject({ brandId: pizza.id });
    await expect(service.brands.create(editor, org.id, { name: 'Burger' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('prevents viewers from writing', async () => {
    const { service, actor } = setup();
    const org = await service.organizations.create(actor('owner'), { name: 'Group' });
    const viewer = actor('vic', [['viewer', organizationScope(org.id)]]);
    await expect(service.dishes.create(viewer, org.id, { name: 'Soup' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(service.dishes.list(viewer, org.id)).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('paginates with cursors', async () => {
    const { service, actor } = setup();
    const org = await service.organizations.create(actor('owner'), { name: 'Group' });
    const owner = actor('owner');
    for (const name of ['A', 'B', 'C']) await service.dishes.create(owner, org.id, { name });
    const first = await service.dishes.list(owner, org.id, {}, { limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await service.dishes.list(
      owner,
      org.id,
      {},
      { limit: 2, cursor: first.nextCursor ?? '' },
    );
    expect(second.items.map((dish) => dish.name)).toEqual(['C']);
    expect(second.nextCursor).toBeNull();
  });
});
