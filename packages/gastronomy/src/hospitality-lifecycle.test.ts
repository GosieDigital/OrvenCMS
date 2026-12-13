import { beforeEach, describe, expect, it } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  PreconditionFailedError,
  ValidationError,
  brandScope,
  createEventBus,
  locationScope,
  organizationScope,
} from '@orven/core';
import { createNoopLogger } from '@orven/logger';
import type { Role, RoleAssignment, TenantContext } from '@orven/permissions';
import {
  createGastronomyScopeWriteGuard,
  createGastronomyService,
  type Actor,
  type GastronomyEvents,
} from './index.js';
import { createInMemoryGastronomyRepositories } from './testing/index.js';

/**
 * GAS-01 (ADR 0017): organizations, brands and locations can be corrected;
 * brands and locations are archived instead of deleted, so nothing is
 * orphaned or destroyed.
 */
const auth = { method: 'bearer' as const };
const address = { line1: 'Torstraße 1', postalCode: '10119', city: 'Berlin', countryCode: 'DE' };

async function setup() {
  const repositories = createInMemoryGastronomyRepositories();
  const events = createEventBus<GastronomyEvents>({ logger: createNoopLogger() });
  const emitted: string[] = [];
  for (const type of [
    'organization.updated',
    'brand.updated',
    'brand.archived',
    'brand.restored',
    'location.updated',
    'location.archived',
    'location.restored',
  ] as const) {
    events.on(type, () => {
      emitted.push(type);
    });
  }
  const service = createGastronomyService({ repositories, events });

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
        id: `${userId}-${String(index)}`,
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
  const locationA = await service.locations.create(owner, brandA.id, {
    name: 'Mitte',
    timeZone: 'Europe/Berlin',
    address,
  });
  const locationB = await service.locations.create(owner, brandB.id, {
    name: 'Hafen',
    timeZone: 'Europe/Berlin',
    address,
  });
  const org = organizationScope(organization.id);

  const other = await service.organizations.create(actor('stranger'), { name: 'Other' });
  const stranger = await tenant('stranger', other.id);
  const foreignBrand = await service.brands.create(stranger, { name: 'Foreign' });
  const foreignLocation = await service.locations.create(stranger, foreignBrand.id, {
    name: 'Elsewhere',
    timeZone: 'Europe/Berlin',
    address,
  });

  return {
    service,
    repositories,
    emitted,
    organization,
    owner,
    brandA,
    brandB,
    locationA,
    locationB,
    stranger,
    foreignBrand,
    foreignLocation,
    admin: await tenant('admin', organization.id, [['admin', org]]),
    manager: await tenant('manager', organization.id, [['manager', org]]),
    editor: await tenant('editor', organization.id, [['editor', org]]),
    viewer: await tenant('viewer', organization.id, [['viewer', org]]),
    managerA: await tenant('manager-a', organization.id, [
      ['manager', brandScope(organization.id, brandA.id)],
    ]),
    locationManager: await tenant('manager-loc', organization.id, [
      ['manager', locationScope(organization.id, brandA.id, locationA.id)],
    ]),
    locationEditor: await tenant('editor-loc', organization.id, [
      ['editor', locationScope(organization.id, brandA.id, locationA.id)],
    ]),
  };
}

type Context = Awaited<ReturnType<typeof setup>>;
let ctx: Context;

beforeEach(async () => {
  ctx = await setup();
});

describe('GAS-01: organizations, brands and locations can be corrected', () => {
  it('reproduction: name, address, time zone and opening hours can be changed after creation', async () => {
    const { service, owner, brandA, locationA } = ctx;
    const organization = await service.organizations.update(owner, {
      name: 'Trattoria Group',
      defaultCurrency: 'CHF',
    });
    expect(organization).toMatchObject({ name: 'Trattoria Group', defaultCurrency: 'CHF' });
    expect(organization.revision).toBe(2);

    const brand = await service.brands.update(owner, brandA.id, {
      name: 'Trattoria',
      description: 'Fresh pasta',
    });
    expect(brand).toMatchObject({ name: 'Trattoria', description: 'Fresh pasta', revision: 2 });

    const location = await service.locations.update(owner, locationA.id, {
      timeZone: 'Europe/Vienna',
      address: { ...address, line1: 'Ringstraße 5', postalCode: '1010', city: 'Wien' },
      openingHours: [
        { day: 'monday', opens: '11:00', closes: '22:00' },
        { day: 'friday', opens: '18:00', closes: '02:00' },
      ],
    });
    expect(location).toMatchObject({
      timeZone: 'Europe/Vienna',
      address: { city: 'Wien', line2: null, region: null },
      revision: 2,
    });
    expect(location.openingHours).toHaveLength(2);
    expect(await service.locations.get(owner, locationA.id)).toMatchObject({
      openingHours: location.openingHours,
    });
    expect(ctx.emitted).toEqual(['organization.updated', 'brand.updated', 'location.updated']);
  });

  it('validates updates (nothing to change, bad opening hours, fixed brand and slug)', async () => {
    const { service, owner, brandA, locationA, brandB } = ctx;
    await expect(service.organizations.update(owner, {})).rejects.toThrow(ValidationError);
    await expect(service.brands.update(owner, brandA.id, {})).rejects.toThrow(ValidationError);
    await expect(
      service.locations.update(owner, locationA.id, {
        openingHours: [{ day: 'monday', opens: '25:00', closes: '22:00' }],
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      service.locations.update(owner, locationA.id, {
        openingHours: [{ day: 'monday', opens: '10:00', closes: '10:00' }],
      }),
    ).rejects.toThrow(ValidationError);
    // A location cannot move to another brand, and the organization slug is fixed.
    await expect(
      service.locations.update(owner, locationA.id, { brandId: brandB.id } as never),
    ).rejects.toThrow(ValidationError);
    await expect(service.organizations.update(owner, { slug: 'x' } as never)).rejects.toThrow(
      ValidationError,
    );
  });

  it('keeps slugs unique within their namespace', async () => {
    const { service, owner, brandA, brandB } = ctx;
    await expect(service.brands.update(owner, brandB.id, { slug: brandA.slug })).rejects.toThrow(
      ConflictError,
    );
  });

  it('requires organization:update for the organization', async () => {
    const { service, admin, manager, editor, viewer, managerA } = ctx;
    await expect(service.organizations.update(admin, { name: 'By admin' })).resolves.toBeDefined();
    for (const caller of [manager, editor, viewer, managerA]) {
      await expect(service.organizations.update(caller, { name: 'Nope' })).rejects.toThrow(
        ForbiddenError,
      );
    }
  });

  it('requires brand:update at the brand', async () => {
    const { service, brandA, brandB, managerA, manager, editor, viewer, locationManager } = ctx;
    await expect(service.brands.update(managerA, brandA.id, { name: 'A1' })).resolves.toBeDefined();
    await expect(service.brands.update(manager, brandB.id, { name: 'B1' })).resolves.toBeDefined();
    await expect(service.brands.update(managerA, brandB.id, { name: 'Taken' })).rejects.toThrow(
      ForbiddenError,
    );
    // Editors have no brand:update; location roles never reach the brand record.
    for (const caller of [editor, viewer, locationManager]) {
      await expect(service.brands.update(caller, brandA.id, { name: 'Nope' })).rejects.toThrow(
        ForbiddenError,
      );
    }
  });

  it('requires location:update at the location', async () => {
    const { service, locationA, locationB, managerA, editor, locationEditor, viewer } = ctx;
    for (const caller of [managerA, editor, locationEditor]) {
      await expect(
        service.locations.update(caller, locationA.id, { name: 'Renamed' }),
      ).resolves.toBeDefined();
    }
    await expect(
      service.locations.update(managerA, locationB.id, { name: 'Taken' }),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      service.locations.update(locationEditor, locationB.id, { name: 'Taken' }),
    ).rejects.toThrow(ForbiddenError);
    await expect(service.locations.update(viewer, locationA.id, { name: 'Nope' })).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('hides other organizations behind 404', async () => {
    const { service, owner, foreignBrand, foreignLocation } = ctx;
    const attempts = [
      service.brands.update(owner, foreignBrand.id, { name: 'Mine' }),
      service.brands.archive(owner, foreignBrand.id),
      service.brands.restore(owner, foreignBrand.id),
      service.locations.update(owner, foreignLocation.id, { name: 'Mine' }),
      service.locations.archive(owner, foreignLocation.id),
      service.locations.restore(owner, foreignLocation.id),
    ];
    for (const attempt of attempts) await expect(attempt).rejects.toThrow(NotFoundError);
    // The other organization is untouched.
    const foreign = await ctx.service.brands.get(ctx.stranger, foreignBrand.id);
    expect(foreign).toMatchObject({ name: 'Foreign', archivedAt: null, revision: 1 });
  });

  it('rejects a stale revision (412) and a lost update in the store (409)', async () => {
    const { service, repositories, owner, brandA, locationA, organization } = ctx;
    await service.locations.update(owner, locationA.id, { name: 'First' }, { expectedRevision: 1 });
    await expect(
      service.locations.update(owner, locationA.id, { name: 'Stale' }, { expectedRevision: 1 }),
    ).rejects.toThrow(PreconditionFailedError);
    await expect(service.brands.archive(owner, brandA.id, { expectedRevision: 9 })).rejects.toThrow(
      PreconditionFailedError,
    );
    await expect(
      service.organizations.update(owner, { name: 'Stale' }, { expectedRevision: 2 }),
    ).rejects.toThrow(PreconditionFailedError);

    const stale = await repositories.brands.findById(organization.id, brandA.id);
    if (!stale) throw new Error('missing');
    await service.brands.update(owner, brandA.id, { name: 'Winner' });
    const lost: unknown = await repositories.brands
      .update({ ...stale, name: 'Loser', revision: 2 }, stale.revision)
      .catch((error: unknown) => error);
    expect(lost).toBeInstanceOf(ConflictError);
    expect(lost).toMatchObject({ reason: 'stale_revision' });
    expect((await service.brands.get(owner, brandA.id)).name).toBe('Winner');
  });
});

describe('GAS-01: archive instead of delete', () => {
  it('archives a location: kept, read-only, hidden from default lists, restorable', async () => {
    const { service, managerA, owner, locationA } = ctx;
    const archived = await service.locations.archive(managerA, locationA.id);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    // Nothing is deleted: the record is still there with its data.
    expect(await service.locations.get(owner, locationA.id)).toMatchObject({
      name: 'Mitte',
      address: { city: 'Berlin' },
    });
    const listed = await service.locations.list(owner);
    expect(listed.items.map((location) => location.id)).not.toContain(locationA.id);
    const all = await service.locations.list(owner, { includeArchived: true });
    expect(all.items.map((location) => location.id)).toContain(locationA.id);

    await expect(service.locations.update(owner, locationA.id, { name: 'X' })).rejects.toThrow(
      InvalidStateError,
    );
    await expect(service.locations.archive(owner, locationA.id)).rejects.toThrow(InvalidStateError);

    const restored = await service.locations.restore(managerA, locationA.id);
    expect(restored.archivedAt).toBeNull();
    await expect(service.locations.restore(owner, locationA.id)).rejects.toThrow(InvalidStateError);
    expect(ctx.emitted).toEqual(['location.archived', 'location.restored']);
  });

  it('archives a brand only without active locations, and keeps its dishes', async () => {
    const { service, owner, brandA, locationA } = ctx;
    const dish = await service.dishes.create(owner, { name: 'Ragù', brandId: brandA.id });
    await expect(service.brands.archive(owner, brandA.id)).rejects.toThrow(InvalidStateError);

    await service.locations.archive(owner, locationA.id);
    const archived = await service.brands.archive(owner, brandA.id);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(await service.dishes.get(owner, dish.id)).toMatchObject({ brandId: brandA.id });
    expect((await service.brands.list(owner)).items.map((brand) => brand.id)).not.toContain(
      brandA.id,
    );
    expect(
      (await service.brands.list(owner, {}, { includeArchived: true })).items.map(
        (brand) => brand.id,
      ),
    ).toContain(brandA.id);

    // Read-only, and nothing new goes into it.
    await expect(service.brands.update(owner, brandA.id, { name: 'X' })).rejects.toThrow(
      InvalidStateError,
    );
    await expect(
      service.locations.create(owner, brandA.id, {
        name: 'New',
        timeZone: 'Europe/Berlin',
        address,
      }),
    ).rejects.toThrow(InvalidStateError);
    await expect(service.dishes.create(owner, { name: 'New', brandId: brandA.id })).rejects.toThrow(
      InvalidStateError,
    );
    const elsewhere = await service.dishes.create(owner, { name: 'Elsewhere' });
    await expect(
      service.dishes.update(owner, elsewhere.id, { brandId: brandA.id }),
    ).rejects.toThrow(InvalidStateError);
    // A location cannot be restored into an archived brand.
    await expect(service.locations.restore(owner, locationA.id)).rejects.toThrow(InvalidStateError);

    await service.brands.restore(owner, brandA.id);
    await expect(service.locations.restore(owner, locationA.id)).resolves.toMatchObject({
      archivedAt: null,
    });
  });

  it('needs brand:create to archive a brand and location:create at the brand for a location', async () => {
    const { service, brandB, locationA, admin, manager, managerA, editor, locationManager } = ctx;
    for (const caller of [manager, managerA, editor]) {
      await expect(service.brands.archive(caller, brandB.id)).rejects.toThrow(ForbiddenError);
    }
    // A location manager manages the location, not the brand's set of locations.
    for (const caller of [editor, locationManager]) {
      await expect(service.locations.archive(caller, locationA.id)).rejects.toThrow(ForbiddenError);
    }
    await expect(service.locations.archive(managerA, locationA.id)).resolves.toBeDefined();
    await expect(service.locations.restore(locationManager, locationA.id)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(service.locations.restore(admin, locationA.id)).resolves.toBeDefined();
  });

  it('refuses new content and media in archived scopes (scope write guard)', async () => {
    const { service, repositories, owner, organization, brandA, locationA } = ctx;
    const guard = createGastronomyScopeWriteGuard(repositories);
    const org = organizationScope(organization.id);
    const brand = brandScope(organization.id, brandA.id);
    const location = locationScope(organization.id, brandA.id, locationA.id);
    for (const scope of [org, brand, location]) await expect(guard(scope)).resolves.toBeUndefined();

    await service.locations.archive(owner, locationA.id);
    await expect(guard(location)).rejects.toThrow(InvalidStateError);
    await expect(guard(brand)).resolves.toBeUndefined();
    await service.brands.archive(owner, brandA.id);
    await expect(guard(brand)).rejects.toThrow(InvalidStateError);
    await expect(guard(org)).resolves.toBeUndefined();
  });

  it('the store keeps an active location from appearing under an archived brand', async () => {
    const { repositories, service, owner, brandA, locationA, organization } = ctx;
    await service.locations.archive(owner, locationA.id);
    await service.brands.archive(owner, brandA.id);
    const stored = await repositories.locations.findById(organization.id, locationA.id);
    if (!stored) throw new Error('missing');
    await expect(
      repositories.locations.update(
        { ...stored, archivedAt: null, revision: stored.revision + 1 },
        stored.revision,
      ),
    ).rejects.toThrow(InvalidStateError);
  });
});
