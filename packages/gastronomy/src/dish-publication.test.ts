import { beforeEach, describe, expect, it } from 'vitest';
import {
  ConflictError,
  PreconditionFailedError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  brandScope,
  createEventBus,
  locationScope,
  organizationScope,
} from '@orven/core';
import { createNoopLogger } from '@orven/logger';
import type { Role, RoleAssignment, TenantContext } from '@orven/permissions';
import {
  createGastronomyReferenceResolvers,
  createGastronomyService,
  hasUnpublishedChanges,
  type Actor,
  type GastronomyEvents,
} from './index.js';
import { createInMemoryGastronomyRepositories } from './testing/index.js';

/**
 * GAS-02 (ADR 0015): editors edit working copies, only `dish:publish` changes
 * what guests see, and published snapshots are immutable.
 */
const auth = { method: 'bearer' as const };

async function setup() {
  const repositories = createInMemoryGastronomyRepositories();
  const events = createEventBus<GastronomyEvents>({ logger: createNoopLogger() });
  const emitted: string[] = [];
  for (const type of ['dish.published', 'dish.unpublished', 'dish.deleted'] as const) {
    events.on(type, () => {
      emitted.push(type);
    });
  }
  const service = createGastronomyService({ repositories, events });
  const [dishResolver] = createGastronomyReferenceResolvers(repositories);
  if (!dishResolver) throw new Error('dish resolver missing');

  const actor = (userId: string, grants: [Role, RoleAssignment['scope']][] = []): Actor => ({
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
      ...grants.map(([role, scope], index): RoleAssignment => ({
        id: `${userId}-${index}`,
        userId,
        role,
        scope,
      })),
    ],
  });
  const tenant = (
    userId: string,
    organizationId: string,
    grants: [Role, RoleAssignment['scope']][] = [],
  ): Promise<TenantContext> =>
    service.tenancy.resolve(actor(userId, grants), organizationId, { auth });

  const organization = await service.organizations.create(actor('owner'), { name: 'Group' });
  const owner = await tenant('owner', organization.id);
  const brandA = await service.brands.create(owner, { name: 'Brand A' });
  const brandB = await service.brands.create(owner, { name: 'Brand B' });
  const location = await service.locations.create(owner, brandA.id, {
    name: 'Mitte',
    timeZone: 'Europe/Berlin',
    address: { line1: 'Torstraße 1', postalCode: '10119', city: 'Berlin', countryCode: 'DE' },
    openingHours: [],
  });
  const org = organizationScope(organization.id);
  const editor = await tenant('editor', organization.id, [['editor', org]]);
  const manager = await tenant('manager', organization.id, [['manager', org]]);
  const viewer = await tenant('viewer', organization.id, [['viewer', org]]);
  const managerA = await tenant('manager-a', organization.id, [
    ['manager', brandScope(organization.id, brandA.id)],
  ]);
  const managerB = await tenant('manager-b', organization.id, [
    ['manager', brandScope(organization.id, brandB.id)],
  ]);
  const locationManager = await tenant('manager-loc', organization.id, [
    ['manager', locationScope(organization.id, brandA.id, location.id)],
  ]);

  /** What guests receive for a dish (published delivery). */
  const delivered = async (dishId: string) =>
    (
      await dishResolver.resolve({
        organizationId: organization.id,
        ids: [dishId],
        mode: 'published',
      })
    ).get(dishId);

  return {
    service,
    repositories,
    emitted,
    tenant,
    organization,
    brandA,
    brandB,
    owner,
    editor,
    manager,
    viewer,
    managerA,
    managerB,
    locationManager,
    delivered,
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

describe('GAS-02: dish publication requires dish:publish (ADR 0015)', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setup();
  });

  it('reproduction: an editor can no longer publish through the status field', async () => {
    const { service, editor, delivered } = ctx;
    const dish = await service.dishes.create(editor, { name: 'Soup', allergens: ['celery'] });
    expect(dish.status).toBe('draft');
    await expect(
      service.dishes.update(editor, dish.id, { status: 'published' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.dishes.publish(editor, dish.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      service.dishes.create(editor, { name: 'Stew', status: 'published' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await service.dishes.get(editor, dish.id)).status).toBe('draft');
    expect(await delivered(dish.id)).toBeUndefined();
  });

  it('reproduction: an editor cannot change the allergens guests see', async () => {
    const { service, editor, manager, delivered } = ctx;
    const dish = await service.dishes.create(manager, {
      name: 'Tagliatelle',
      allergens: ['gluten', 'eggs'],
      status: 'published',
    });
    expect(await delivered(dish.id)).toMatchObject({ allergens: ['eggs', 'gluten'] });

    // The editor edits the working copy (allowed) …
    const edited = await service.dishes.update(editor, dish.id, {
      allergens: ['gluten'],
      name: 'Tagliatelle (new recipe)',
    });
    expect(edited).toMatchObject({ status: 'published', allergens: ['gluten'] });
    expect(hasUnpublishedChanges(edited)).toBe(true);
    // … but guests still get the published snapshot.
    expect(await delivered(dish.id)).toMatchObject({
      name: 'Tagliatelle',
      allergens: ['eggs', 'gluten'],
    });
    // Re-publishing (or unpublishing) is not possible for the editor.
    await expect(
      service.dishes.update(editor, dish.id, { status: 'published' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.dishes.unpublish(editor, dish.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      service.dishes.update(editor, dish.id, { status: 'archived' }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Only an authorized publish makes the change public.
    const republished = await service.dishes.publish(manager, dish.id);
    expect(republished).toMatchObject({ publishedVersion: 2 });
    expect(hasUnpublishedChanges(republished)).toBe(false);
    expect(await delivered(dish.id)).toMatchObject({
      name: 'Tagliatelle (new recipe)',
      allergens: ['gluten'],
    });
  });

  it('keeps every published snapshot immutable and lists the history', async () => {
    const { service, manager, viewer } = ctx;
    const dish = await service.dishes.create(manager, {
      name: 'Soup',
      allergens: ['celery'],
      status: 'published',
    });
    await service.dishes.update(manager, dish.id, { allergens: ['celery', 'mustard'] });
    await service.dishes.publish(manager, dish.id);
    const versions = await service.dishes.versions(viewer, dish.id);
    expect(versions.map((version) => version.version)).toEqual([2, 1]);
    expect(versions[1]?.snapshot.allergens).toEqual(['celery']);
    expect(versions[0]?.snapshot.allergens).toEqual(['celery', 'mustard']);
    expect(versions[0]?.publishedBy).toBe('manager');
    // Publishing without changes creates no new snapshot.
    await service.dishes.publish(manager, dish.id);
    expect(await service.dishes.versions(viewer, dish.id)).toHaveLength(2);
  });

  it('unpublishes without losing snapshots and republishes from unpublished', async () => {
    const { service, manager, delivered, emitted } = ctx;
    const dish = await service.dishes.create(manager, { name: 'Soup', status: 'published' });
    const unpublished = await service.dishes.unpublish(manager, dish.id);
    expect(unpublished.status).toBe('unpublished');
    expect(hasUnpublishedChanges(unpublished)).toBe(false);
    expect(await delivered(dish.id)).toBeUndefined();
    await expect(service.dishes.unpublish(manager, dish.id)).rejects.toBeInstanceOf(
      InvalidStateError,
    );
    expect(await service.dishes.versions(manager, dish.id)).toHaveLength(1);
    const republished = await service.dishes.publish(manager, dish.id);
    expect(republished).toMatchObject({ status: 'published', publishedVersion: 2 });
    expect(await delivered(dish.id)).toMatchObject({ name: 'Soup' });
    expect(emitted).toEqual(['dish.published', 'dish.unpublished', 'dish.published']);
  });

  it('restores a snapshot into the working copy only, and requires dish:publish', async () => {
    const { service, editor, manager, delivered } = ctx;
    const dish = await service.dishes.create(manager, {
      name: 'Soup',
      allergens: ['celery'],
      status: 'published',
    });
    await service.dishes.update(manager, dish.id, { allergens: ['milk'] });
    await service.dishes.publish(manager, dish.id);
    await expect(service.dishes.restoreVersion(editor, dish.id, 1)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const restored = await service.dishes.restoreVersion(manager, dish.id, 1);
    expect(restored.allergens).toEqual(['celery']);
    expect(hasUnpublishedChanges(restored)).toBe(true);
    expect(await delivered(dish.id)).toMatchObject({ allergens: ['milk'] });
    await expect(service.dishes.restoreVersion(manager, dish.id, 9)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('lets an editor delete drafts but not dishes that have been published', async () => {
    const { service, editor, manager, delivered, emitted } = ctx;
    const draft = await service.dishes.create(editor, { name: 'Draft' });
    await service.dishes.delete(editor, draft.id);
    const live = await service.dishes.create(manager, { name: 'Live', status: 'published' });
    await expect(service.dishes.delete(editor, live.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await delivered(live.id)).toMatchObject({ name: 'Live' });
    await service.dishes.unpublish(manager, live.id);
    // The kept snapshots are publication history: deleting them is a publishing decision too.
    await expect(service.dishes.delete(editor, live.id)).rejects.toBeInstanceOf(ForbiddenError);
    await service.dishes.delete(manager, live.id);
    await expect(service.dishes.get(manager, live.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(emitted).toContain('dish.deleted');
  });

  it('a viewer can read but neither edit nor publish', async () => {
    const { service, viewer, manager } = ctx;
    const dish = await service.dishes.create(manager, { name: 'Soup' });
    expect((await service.dishes.get(viewer, dish.id)).name).toBe('Soup');
    await expect(service.dishes.update(viewer, dish.id, { name: 'X' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(service.dishes.publish(viewer, dish.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('GAS-02: publication respects organization, brand and location scopes', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setup();
  });

  it('a brand manager publishes their brand dishes only', async () => {
    const { service, owner, managerA, brandA, brandB } = ctx;
    const dishA = await service.dishes.create(owner, { brandId: brandA.id, name: 'A' });
    const dishB = await service.dishes.create(owner, { brandId: brandB.id, name: 'B' });
    const orgWide = await service.dishes.create(owner, { name: 'Org' });
    expect((await service.dishes.publish(managerA, dishA.id)).status).toBe('published');
    await expect(service.dishes.publish(managerA, dishB.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.dishes.publish(managerA, orgWide.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('a location manager cannot publish brand or organization dishes', async () => {
    const { service, owner, locationManager, brandA } = ctx;
    const dish = await service.dishes.create(owner, { brandId: brandA.id, name: 'A' });
    await expect(service.dishes.publish(locationManager, dish.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      service.dishes.create(locationManager, {
        brandId: brandA.id,
        name: 'B',
        status: 'published',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('moving a published dish to another brand does not let that brand take over the public dish', async () => {
    const { service, owner, editor, managerB, brandA, brandB, delivered } = ctx;
    const dish = await service.dishes.create(owner, {
      brandId: brandA.id,
      name: 'Signature',
      status: 'published',
    });
    // An organization editor moves the working copy to brand B …
    await service.dishes.update(editor, dish.id, { brandId: brandB.id });
    // … brand B's manager may not publish or withdraw brand A's public dish.
    await expect(service.dishes.publish(managerB, dish.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.dishes.unpublish(managerB, dish.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await delivered(dish.id)).toMatchObject({ brandId: brandA.id });
    // The organization owner can.
    await service.dishes.publish(owner, dish.id);
    expect(await delivered(dish.id)).toMatchObject({ brandId: brandB.id });
  });

  it('never publishes, reads or delivers across organizations', async () => {
    const { service, tenant, manager, delivered, organization } = ctx;
    const dish = await service.dishes.create(manager, { name: 'Ours', status: 'published' });
    const otherOrg = await service.organizations.create(
      {
        userId: 'intruder',
        assignments: [],
        platformPermissions: ['platform:create-organization'],
      },
      { name: 'Other' },
    );
    const intruder = await tenant('intruder', otherOrg.id, [
      ['owner', organizationScope(otherOrg.id)],
    ]);
    await expect(service.dishes.publish(intruder, dish.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.dishes.unpublish(intruder, dish.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.dishes.versions(intruder, dish.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.dishes.restoreVersion(intruder, dish.id, 1)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(service.dishes.delete(intruder, dish.id)).rejects.toBeInstanceOf(NotFoundError);
    const [resolver] = createGastronomyReferenceResolvers(ctx.repositories);
    const foreign = await resolver?.resolve({
      organizationId: otherOrg.id,
      ids: [dish.id],
      mode: 'published',
    });
    expect(foreign?.size).toBe(0);
    expect(await delivered(dish.id)).toMatchObject({ name: 'Ours' });
    expect(organization.id).not.toBe(otherOrg.id);
  });
});

describe('P3-07: server-computed dish capabilities match enforcement', () => {
  type Scenario = 'draft A' | 'published A' | 'published org' | 'moved A to B' | 'unpublished A';
  type TenantName =
    'owner' | 'editor' | 'manager' | 'viewer' | 'managerA' | 'managerB' | 'locationManager';
  type Action = 'update' | 'publish' | 'unpublish' | 'delete' | 'restoreVersion';

  const scenarios: Scenario[] = [
    'draft A',
    'published A',
    'published org',
    'moved A to B',
    'unpublished A',
  ];
  const tenants: TenantName[] = [
    'owner',
    'editor',
    'manager',
    'viewer',
    'managerA',
    'managerB',
    'locationManager',
  ];
  const actions: Action[] = ['update', 'publish', 'unpublish', 'delete', 'restoreVersion'];

  /** A fresh organization with one dish in the given state. */
  async function arrange(scenario: Scenario) {
    const ctx = await setup();
    const { service, owner, brandA, brandB } = ctx;
    const brandId = scenario === 'published org' ? null : brandA.id;
    const dish = await service.dishes.create(owner, {
      brandId,
      name: 'Dish',
      status: scenario === 'draft A' ? 'draft' : 'published',
    });
    if (scenario === 'moved A to B')
      await service.dishes.update(owner, dish.id, { brandId: brandB.id });
    if (scenario === 'unpublished A') await service.dishes.unpublish(owner, dish.id);
    return { ctx, dish: await service.dishes.get(owner, dish.id) };
  }

  const attempt = async (ctx: Ctx, tenant: TenantContext, dishId: string, action: Action) => {
    const { service } = ctx;
    switch (action) {
      case 'update':
        return service.dishes.update(tenant, dishId, { name: 'Renamed' });
      case 'publish':
        return service.dishes.publish(tenant, dishId);
      case 'unpublish':
        return service.dishes.unpublish(tenant, dishId);
      case 'delete':
        return service.dishes.delete(tenant, dishId);
      case 'restoreVersion':
        return service.dishes.restoreVersion(tenant, dishId, 1);
    }
  };

  for (const scenario of scenarios) {
    for (const name of tenants) {
      it(`${scenario}, ${name}: every capability agrees with the server's decision`, async () => {
        for (const action of actions) {
          // A fresh arrangement per action: a successful write changes the dish.
          const { ctx, dish } = await arrange(scenario);
          const tenant = ctx[name];
          const [capabilities] = await ctx.service.dishes.capabilities(tenant, [dish]);
          if (!capabilities) throw new Error('no capabilities');
          const outcome = await attempt(ctx, tenant, dish.id, action).then(
            () => 'allowed',
            (error: unknown) => {
              // 403, invalid state, or (restore of a never-published dish) no snapshot.
              if (
                error instanceof ForbiddenError ||
                error instanceof InvalidStateError ||
                (action === 'restoreVersion' && error instanceof NotFoundError)
              ) {
                return 'refused';
              }
              throw error;
            },
          );
          expect({ action, outcome }).toEqual({
            action,
            outcome: capabilities[action] ? 'allowed' : 'refused',
          });
        }
      });
    }
  }

  it('brand change: brand B manager may edit but not publish a dish still delivered under brand A', async () => {
    const { ctx, dish } = await arrange('moved A to B');
    const [capabilities] = await ctx.service.dishes.capabilities(ctx.managerB, [dish]);
    expect(capabilities).toEqual({
      update: true,
      publish: false,
      unpublish: false,
      delete: false,
      restoreVersion: false,
    });
    // Brand A's manager cannot edit the moved working copy, nor publish brand B's scope.
    const [forA] = await ctx.service.dishes.capabilities(ctx.managerA, [dish]);
    expect(forA).toEqual({
      update: false,
      publish: false,
      unpublish: false,
      delete: false,
      restoreVersion: false,
    });
  });

  it('computes a page in input order with one snapshot lookup', async () => {
    const ctx = await setup();
    const { service, owner, managerA, brandA, brandB } = ctx;
    const a = await service.dishes.create(owner, { brandId: brandA.id, name: 'A' });
    const b = await service.dishes.create(owner, {
      brandId: brandB.id,
      name: 'B',
      status: 'published',
    });
    const org = await service.dishes.create(owner, { name: 'Org', status: 'published' });
    let lookups = 0;
    const original = ctx.repositories.dishes.findPublishedBrands.bind(ctx.repositories.dishes);
    ctx.repositories.dishes.findPublishedBrands = (organizationId, ids) => {
      lookups += 1;
      expect([...ids].sort()).toEqual([b.id, org.id].sort());
      return original(organizationId, ids);
    };
    const result = await service.dishes.capabilities(managerA, [a, b, org]);
    expect(lookups).toBe(1);
    expect(result.map((capability) => capability.publish)).toEqual([true, false, false]);
    expect(await service.dishes.capabilities(managerA, [])).toEqual([]);
  });
});

describe('DB-03: dish writes are compare-and-set on revision', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setup();
  });

  it('rejects a stale expected revision as a failed precondition', async () => {
    const { service, editor, manager } = ctx;
    const dish = await service.dishes.create(manager, { name: 'Soup' });
    expect(dish.revision).toBe(1);
    const first = await service.dishes.update(
      editor,
      dish.id,
      { name: 'A' },
      { expectedRevision: 1 },
    );
    expect(first.revision).toBe(2);
    await expect(
      service.dishes.update(editor, dish.id, { name: 'B' }, { expectedRevision: 1 }),
    ).rejects.toBeInstanceOf(PreconditionFailedError);
    await expect(
      service.dishes.publish(manager, dish.id, { expectedRevision: 1 }),
    ).rejects.toBeInstanceOf(PreconditionFailedError);
    await expect(
      service.dishes.delete(manager, dish.id, { expectedRevision: 1 }),
    ).rejects.toBeInstanceOf(PreconditionFailedError);
    expect((await service.dishes.get(manager, dish.id)).name).toBe('A');
  });

  it('the store rejects a write prepared from a stale read (lost update)', async () => {
    const { service, repositories, editor, manager, organization } = ctx;
    const dish = await service.dishes.create(manager, { name: 'Soup' });
    const staleRead = await repositories.dishes.findById(organization.id, dish.id);
    if (!staleRead) throw new Error('missing');
    await service.dishes.update(editor, dish.id, { name: 'Editor' });
    await expect(
      repositories.dishes.update({ ...staleRead, name: 'Stale', revision: 2 }, staleRead.revision),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await service.dishes.get(manager, dish.id)).name).toBe('Editor');
  });
});
