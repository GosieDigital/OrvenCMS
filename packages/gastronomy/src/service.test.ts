import { describe, expect, it, beforeEach } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
  brandScope,
  createEventBus,
  locationScope,
  organizationScope,
} from '@orven/core';
import { createNoopLogger } from '@orven/logger';
import {
  createTenantContext,
  type Role,
  type RoleAssignment,
  type TenantContext,
} from '@orven/permissions';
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

const auth = { method: 'bearer' as const };

function setup() {
  const repositories = createInMemoryGastronomyRepositories();
  const events = createEventBus<GastronomyEvents>({ logger: createNoopLogger() });
  const service = createGastronomyService({ repositories, events });
  /** Builds an actor whose assignments mirror what the database would return. */
  const actor = (userId: string, grants: [Role, RoleAssignment['scope']][] = []): Actor => ({
    userId,
    // Test actors may create organizations (ADR 0014); see the dedicated test below.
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
      ...grants.map(([role, scope], index): RoleAssignment => ({
        id: `${userId}-${index}`,
        userId,
        role,
        scope,
      })),
    ],
  });
  /** Resolves a tenant context the way the HTTP middleware does. */
  const tenant = (
    userId: string,
    organizationId: string,
    grants: [Role, RoleAssignment['scope']][] = [],
    narrow: { brandId?: string; locationId?: string } = {},
  ): Promise<TenantContext> =>
    service.tenancy.resolve(actor(userId, grants), organizationId, { auth, ...narrow });
  return { repositories, events, service, actor, tenant };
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
    const { service, actor, events, tenant } = ctx;
    const emitted: string[] = [];
    events.on('dish.created', ({ dish }) => {
      emitted.push(dish.name);
    });

    const organization = await service.organizations.create(actor('alice'), {
      name: 'Trattoria Group',
    });
    expect(organization).toMatchObject({ slug: 'trattoria-group', defaultCurrency: 'EUR' });

    const alice = await tenant('alice', organization.id);
    expect(alice.roles).toEqual(['owner']);
    expect(alice.permissions.has('organization:delete')).toBe(true);
    const brand = await service.brands.create(alice, { name: 'Trattoria' });
    const created = await service.locations.create(alice, brand.id, location);
    expect(created.address.line2).toBeNull();

    const dish = await service.dishes.create(alice, {
      brandId: brand.id,
      name: 'Spaghetti Carbonara',
      allergens: ['milk', 'gluten', 'eggs', 'milk'],
      basePrice: { amountMinor: 1450, currency: 'EUR' },
    });
    expect(dish.allergens).toEqual(['eggs', 'gluten', 'milk']);
    expect(dish.status).toBe('draft');
    expect(emitted).toEqual(['Spaghetti Carbonara']);

    await expect(service.dishes.get(alice, dish.id)).resolves.toEqual(dish);
    const list = await service.dishes.list(alice);
    expect(list.items.map((item) => item.id)).toEqual([dish.id]);
  });

  it('creates organizations only with the explicit platform grant (ADR 0014)', async () => {
    const { service, repositories } = ctx;
    const owner = { userId: 'eve', assignments: [] };
    await expect(service.organizations.create(owner, { name: 'Nope' })).rejects.toThrow(
      ForbiddenError,
    );
    // Holding the owner role somewhere is not a platform grant.
    const ownerElsewhere = {
      userId: 'eve',
      assignments: [
        { id: 'x', userId: 'eve', role: 'owner' as const, scope: organizationScope('o-1') },
      ],
      platformPermissions: ['platform:provision-membership' as const],
    };
    await expect(service.organizations.create(ownerElsewhere, { name: 'Nope' })).rejects.toThrow(
      ForbiddenError,
    );
    expect(repositories.ownerGrants).toHaveLength(0);
  });

  it('validates input at the service boundary', async () => {
    const { service, actor, tenant } = ctx;
    const organization = await service.organizations.create(actor('alice'), { name: 'Org' });
    await expect(
      service.dishes.create(await tenant('alice', organization.id), {
        name: '',
        allergens: ['bacon'],
      } as never),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects duplicate slugs within an organization', async () => {
    const { service, actor, tenant } = ctx;
    const organization = await service.organizations.create(actor('alice'), { name: 'Org' });
    const alice = await tenant('alice', organization.id);
    await service.dishes.create(alice, { name: 'Tiramisu' });
    await expect(service.dishes.create(alice, { name: 'Tiramisu' })).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it('maps the deprecated status field to the publication workflow (ADR 0015)', async () => {
    const { service, actor, tenant } = ctx;
    const organization = await service.organizations.create(actor('alice'), { name: 'Org' });
    const alice = await tenant('alice', organization.id);
    const dish = await service.dishes.create(alice, { name: 'Soup' });
    const published = await service.dishes.update(alice, dish.id, { status: 'published' });
    expect(published.publishedAt).toBeInstanceOf(Date);
    expect(published.publishedVersion).toBe(1);
    // `archived` is the deprecated name of `unpublished`.
    const archived = await service.dishes.update(alice, dish.id, { status: 'archived' });
    expect(archived.status).toBe('unpublished');
    const republished = await service.dishes.update(alice, archived.id, { status: 'published' });
    expect(republished).toMatchObject({ status: 'published', publishedVersion: 2 });
    const draft = await service.dishes.create(alice, { name: 'Salad' });
    await expect(
      service.dishes.update(alice, draft.id, { status: 'unpublished' }),
    ).rejects.toBeInstanceOf(InvalidStateError);
  });

  it('paginates with cursors', async () => {
    const { service, actor, tenant } = ctx;
    const org = await service.organizations.create(actor('owner'), { name: 'Group' });
    const owner = await tenant('owner', org.id);
    for (const name of ['A', 'B', 'C']) await service.dishes.create(owner, { name });
    const first = await service.dishes.list(owner, {}, { limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await service.dishes.list(
      owner,
      {},
      { limit: 2, cursor: first.nextCursor ?? '' },
    );
    expect(second.items.map((dish) => dish.name)).toEqual(['C']);
    expect(second.nextCursor).toBeNull();
  });
});

describe('tenant context resolution', () => {
  it('hides other organizations entirely (404, not 403)', async () => {
    const { service, actor, tenant } = setup();
    const orgA = await service.organizations.create(actor('alice'), { name: 'Org A' });
    const orgB = await service.organizations.create(actor('bob'), { name: 'Org B' });
    expect((await service.organizations.list(actor('alice'))).map((org) => org.id)).toEqual([
      orgA.id,
    ]);
    await expect(tenant('alice', orgB.id)).rejects.toBeInstanceOf(NotFoundError);
    // Unknown and malformed organization ids look exactly the same.
    await expect(tenant('alice', '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(tenant('alice', "' OR 1=1 --")).rejects.toBeInstanceOf(NotFoundError);
  });

  it('verifies a narrowed brand or location against the organization', async () => {
    const { service, actor, tenant } = setup();
    const orgA = await service.organizations.create(actor('alice'), { name: 'Org A' });
    const orgB = await service.organizations.create(actor('bob'), { name: 'Org B' });
    const bob = await tenant('bob', orgB.id);
    const brandB = await service.brands.create(bob, { name: 'Brand B' });
    const locationB = await service.locations.create(bob, brandB.id, location);
    const alice = await tenant('alice', orgA.id);
    const brandA = await service.brands.create(alice, { name: 'Brand A' });

    // Forged ids: a brand or location of org B named inside org A.
    await expect(tenant('alice', orgA.id, [], { brandId: brandB.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(tenant('alice', orgA.id, [], { locationId: locationB.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    // A location that exists but under another brand of the same request.
    await expect(
      tenant('bob', orgB.id, [], { brandId: brandB.id, locationId: locationB.id }),
    ).resolves.toMatchObject({ brandId: brandB.id, locationId: locationB.id });
    const narrowed = await tenant('alice', orgA.id, [], { brandId: brandA.id });
    expect(narrowed.scope).toEqual(brandScope(orgA.id, brandA.id));
  });

  it('rejects missing, hand-made and copied contexts in direct service calls', async () => {
    const { service, actor, tenant } = setup();
    const orgA = await service.organizations.create(actor('alice'), { name: 'Org A' });
    const orgB = await service.organizations.create(actor('bob'), { name: 'Org B' });
    const dishB = await service.dishes.create(await tenant('bob', orgB.id), { name: 'Secret' });
    const alice = await tenant('alice', orgA.id);

    const forgeries: unknown[] = [
      undefined,
      null,
      { ...alice, organizationId: orgB.id },
      Object.create(alice) as unknown,
      { userId: 'alice', organizationId: orgB.id, assignments: [] },
    ];
    for (const forged of forgeries) {
      await expect(service.dishes.get(forged as TenantContext, dishB.id)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(service.dishes.list(forged as TenantContext)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    }
    // Contexts are frozen: the organization cannot be swapped after creation.
    expect(() => {
      (alice as { organizationId: string }).organizationId = orgB.id;
    }).toThrow(TypeError);
    expect(alice.organizationId).toBe(orgA.id);
  });

  it('never lets a valid context reach records of another organization', async () => {
    const { service, actor, tenant } = setup();
    const orgA = await service.organizations.create(actor('alice'), { name: 'Org A' });
    const orgB = await service.organizations.create(actor('bob'), { name: 'Org B' });
    const bob = await tenant('bob', orgB.id);
    const brandB = await service.brands.create(bob, { name: 'Brand B' });
    const locationB = await service.locations.create(bob, brandB.id, location);
    const dishB = await service.dishes.create(bob, { name: 'Secret recipe' });
    const alice = await tenant('alice', orgA.id);

    await expect(service.dishes.get(alice, dishB.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.dishes.update(alice, dishB.id, { name: 'Stolen' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(service.dishes.delete(alice, dishB.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.brands.get(alice, brandB.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.locations.get(alice, locationB.id)).rejects.toBeInstanceOf(NotFoundError);
    // Nested: org B's brand used as a parent inside org A.
    await expect(
      service.dishes.create(alice, { name: 'Dish', brandId: brandB.id }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.locations.create(alice, brandB.id, location)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect((await service.dishes.list(alice)).items).toEqual([]);
  });
});

describe('hierarchical RBAC', () => {
  async function group() {
    const ctx = setup();
    const { service, actor, tenant } = ctx;
    const org = await service.organizations.create(actor('owner'), { name: 'Group' });
    const owner = await tenant('owner', org.id);
    const pizza = await service.brands.create(owner, { name: 'Pizza' });
    const sushi = await service.brands.create(owner, { name: 'Sushi' });
    const pizzaBerlin = await service.locations.create(owner, pizza.id, location);
    const pizzaHamburg = await service.locations.create(owner, pizza.id, {
      ...location,
      name: 'Hamburg',
    });
    const sushiBerlin = await service.locations.create(owner, sushi.id, location);
    const margherita = await service.dishes.create(owner, {
      name: 'Margherita',
      brandId: pizza.id,
    });
    const nigiri = await service.dishes.create(owner, { name: 'Nigiri', brandId: sushi.id });
    await service.dishes.create(owner, { name: 'Water' });
    return {
      ...ctx,
      org,
      owner,
      pizza,
      sushi,
      pizzaBerlin,
      pizzaHamburg,
      sushiBerlin,
      margherita,
      nigiri,
    };
  }

  it('limits brand-scoped editors to their brand', async () => {
    const { service, tenant, org, pizza, sushi, nigiri } = await group();
    const editor = await tenant('erin', org.id, [['editor', brandScope(org.id, pizza.id)]]);
    const visible = await service.dishes.list(editor);
    expect(visible.items.map((dish) => dish.name)).toEqual(['Margherita']);
    await expect(service.dishes.get(editor, nigiri.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      service.dishes.create(editor, { name: 'Calzone', brandId: sushi.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.dishes.create(editor, { name: 'Org-wide' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      service.dishes.create(editor, { name: 'Calzone', brandId: pizza.id }),
    ).resolves.toMatchObject({ brandId: pizza.id });
    await expect(service.brands.create(editor, { name: 'Burger' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // Moving a dish out of the editor's brand is an escalation and is refused.
    const calzone = (await service.dishes.list(editor)).items.find(
      (dish) => dish.name === 'Calzone',
    );
    await expect(
      service.dishes.update(editor, calzone?.id ?? '', { brandId: sushi.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('limits brand managers to their brand and its locations', async () => {
    const { service, tenant, org, pizza, sushi, pizzaBerlin, sushiBerlin } = await group();
    const manager = await tenant('mia', org.id, [['manager', brandScope(org.id, pizza.id)]]);
    const locations = await service.locations.list(manager);
    expect(locations.items.map((item) => item.brandId)).toEqual([pizza.id, pizza.id]);
    await expect(service.locations.get(manager, pizzaBerlin.id)).resolves.toMatchObject({
      id: pizzaBerlin.id,
    });
    await expect(service.locations.get(manager, sushiBerlin.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      service.locations.create(manager, pizza.id, { ...location, name: 'Munich' }),
    ).resolves.toMatchObject({ brandId: pizza.id });
    await expect(
      service.locations.create(manager, sushi.id, { ...location, name: 'Munich' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // A brand manager cannot narrow its context to another brand.
    await expect(
      tenant('mia', org.id, [['manager', brandScope(org.id, pizza.id)]], { brandId: sushi.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('limits location managers to their location', async () => {
    const { service, tenant, org, pizza, pizzaBerlin, pizzaHamburg, margherita } = await group();
    const grants: [Role, RoleAssignment['scope']][] = [
      ['manager', locationScope(org.id, pizza.id, pizzaBerlin.id)],
    ];
    const manager = await tenant('lea', org.id, grants);
    expect((await service.locations.list(manager)).items.map((item) => item.id)).toEqual([
      pizzaBerlin.id,
    ]);
    await expect(service.locations.get(manager, pizzaHamburg.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // Location roles never widen to brand-level catalog data.
    expect((await service.dishes.list(manager).catch(() => ({ items: [] }))).items).toEqual([]);
    await expect(service.dishes.get(manager, margherita.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.brands.get(manager, pizza.id)).rejects.toBeInstanceOf(ForbiddenError);
    // Narrowing to the own location works and exposes location-level permissions.
    const narrowed = await tenant('lea', org.id, grants, { locationId: pizzaBerlin.id });
    expect(narrowed.permissions.has('location:update')).toBe(true);
    expect(narrowed.can('brand:update', brandScope(org.id, pizza.id))).toBe(false);
    await expect(
      tenant('lea', org.id, grants, { locationId: pizzaHamburg.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('prevents viewers from writing', async () => {
    const { service, tenant, org } = await group();
    const viewer = await tenant('vic', org.id, [['viewer', organizationScope(org.id)]]);
    await expect(service.dishes.create(viewer, { name: 'Soup' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect((await service.dishes.list(viewer)).items).toHaveLength(3);
  });

  it('computes effective permissions with inheritance from parent scopes', async () => {
    const { org, pizza, pizzaBerlin } = await group();
    const subject: Actor = {
      userId: 'zoe',
      assignments: [
        { id: '1', userId: 'zoe', role: 'viewer', scope: organizationScope(org.id) },
        { id: '2', userId: 'zoe', role: 'editor', scope: brandScope(org.id, pizza.id) },
      ],
    };
    const atOrg = createTenantContext(subject, org.id, { auth });
    expect(atOrg.permissions.has('dish:create')).toBe(false);
    expect(atOrg.permissionsAt(locationScope(org.id, pizza.id, pizzaBerlin.id))).toContain(
      'dish:create',
    );
    expect(() => {
      atOrg.require('dish:read', organizationScope('another-org'));
    }).toThrow(NotFoundError);
  });
});
