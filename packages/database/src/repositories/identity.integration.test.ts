import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConflictError,
  NotFoundError,
  brandScope,
  generateId,
  organizationScope,
} from '@orven/core';
import type { Location } from '@orven/gastronomy';
import { sql } from 'kysely';
import { createPostgresRepositories, type PostgresRepositories } from '../index.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';

let database: TestDatabase;
let repos: PostgresRepositories;

beforeAll(async () => {
  database = await createTestDatabase();
  repos = createPostgresRepositories(database.db);
});

afterAll(async () => {
  await database.dispose();
});

const now = () => new Date();

async function createUser(subject: string) {
  return repos.users.upsertFromIdentity({ issuer: 'test', subject });
}

async function createOrganization(name: string) {
  const owner = await createUser(`${name}-owner-${generateId()}`);
  const organization = await repos.gastronomy.organizations.create(
    {
      id: generateId(),
      name,
      slug: `${name}-${generateId().slice(-8)}`,
      defaultLocale: 'en',
      defaultCurrency: 'EUR',
      revision: 1,
      createdAt: now(),
      updatedAt: now(),
    },
    { userId: owner.id },
  );
  const brand = await repos.gastronomy.brands.create({
    id: generateId(),
    organizationId: organization.id,
    name: 'Brand',
    slug: 'brand',
    description: null,
    revision: 1,
    archivedAt: null,
    createdAt: now(),
    updatedAt: now(),
  });
  const location: Location = await repos.gastronomy.locations.create({
    id: generateId(),
    organizationId: organization.id,
    brandId: brand.id,
    name: 'Main',
    slug: 'main',
    timeZone: 'Europe/Vienna',
    address: {
      line1: 'Ring 1',
      line2: null,
      postalCode: '1010',
      city: 'Wien',
      region: null,
      countryCode: 'AT',
    },
    openingHours: [],
    revision: 1,
    archivedAt: null,
    createdAt: now(),
    updatedAt: now(),
  });
  const dish = await repos.gastronomy.dishes.create({
    id: generateId(),
    organizationId: organization.id,
    brandId: brand.id,
    name: 'Soup',
    slug: 'soup',
    description: null,
    allergens: [],
    dietaryTags: [],
    basePrice: null,
    status: 'draft',
    publishedAt: null,
    revision: 1,
    publishedVersion: null,
    publishedRevision: null,
    createdAt: now(),
    updatedAt: now(),
  });
  return { owner, organization, brand, location, dish };
}

describe('gastronomy findByIds', () => {
  it('returns only rows of the given organization and ignores unknown ids', async () => {
    const a = await createOrganization('fbi-a');
    const b = await createOrganization('fbi-b');
    const unknown = generateId();

    expect(await repos.gastronomy.brands.findByIds(a.organization.id, [])).toEqual([]);
    expect(await repos.gastronomy.locations.findByIds(a.organization.id, [])).toEqual([]);
    expect(await repos.gastronomy.dishes.findByIds(a.organization.id, [])).toEqual([]);

    const brands = await repos.gastronomy.brands.findByIds(a.organization.id, [
      a.brand.id,
      b.brand.id,
      unknown,
      'not-a-uuid',
    ]);
    expect(brands).toEqual([a.brand]);

    const locations = await repos.gastronomy.locations.findByIds(a.organization.id, [
      a.location.id,
      b.location.id,
      a.location.id,
    ]);
    expect(locations).toEqual([a.location]);

    const dishes = await repos.gastronomy.dishes.findByIds(a.organization.id, [
      b.dish.id,
      a.dish.id,
    ]);
    expect(dishes).toEqual([a.dish]);

    expect(await repos.gastronomy.dishes.findByIds(b.organization.id, [a.dish.id])).toEqual([]);
  });
});

describe('role assignments', () => {
  it('lists, finds and revokes assignments inside one organization only', async () => {
    const a = await createOrganization('ra-a');
    const b = await createOrganization('ra-b');
    const editor = await createUser(`editor-${generateId()}`);
    const assignment = await repos.roleAssignments.assign({
      userId: editor.id,
      role: 'manager',
      scope: brandScope(a.organization.id, a.brand.id),
    });

    const listed = await repos.roleAssignments.listForOrganization(a.organization.id);
    expect(listed.map((item) => item.role).sort()).toEqual(['manager', 'owner']);
    expect(
      (await repos.roleAssignments.listForOrganization(b.organization.id)).map((item) => item.id),
    ).not.toContain(assignment.id);

    expect(await repos.roleAssignments.findById(a.organization.id, assignment.id)).toEqual(
      assignment,
    );
    expect(await repos.roleAssignments.findById(b.organization.id, assignment.id)).toBeNull();
    expect(await repos.roleAssignments.findById(a.organization.id, 'nope')).toBeNull();

    // Another organization cannot revoke it.
    await expect(
      repos.roleAssignments.revoke(b.organization.id, assignment.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await repos.roleAssignments.revoke(a.organization.id, assignment.id);
    expect(await repos.roleAssignments.findById(a.organization.id, assignment.id)).toBeNull();
    await expect(
      repos.roleAssignments.revoke(a.organization.id, assignment.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      repos.roleAssignments.revoke(a.organization.id, generateId()),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses to revoke the last organization-level owner', async () => {
    const a = await createOrganization('last-owner');
    // A brand-level owner does not count as an organization owner.
    await repos.roleAssignments.assign({
      userId: (await createUser(`brand-owner-${generateId()}`)).id,
      role: 'owner',
      scope: brandScope(a.organization.id, a.brand.id),
    });
    const [ownerAssignment] = (await repos.roleAssignments.listForUser(a.owner.id)).filter(
      (item) => item.scope.organizationId === a.organization.id,
    );
    if (!ownerAssignment) throw new Error('owner assignment missing');

    await expect(
      repos.roleAssignments.revoke(a.organization.id, ownerAssignment.id),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await repos.roleAssignments.findById(a.organization.id, ownerAssignment.id)).toEqual(
      ownerAssignment,
    );

    // With a second organization owner, one of them can go.
    const second = await repos.roleAssignments.assign({
      userId: (await createUser(`owner-2-${generateId()}`)).id,
      role: 'owner',
      scope: organizationScope(a.organization.id),
    });
    await repos.roleAssignments.revoke(a.organization.id, ownerAssignment.id);
    await expect(repos.roleAssignments.revoke(a.organization.id, second.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it('leaves at least one owner when two owners are revoked concurrently', async () => {
    const a = await createOrganization('concurrent-owners');
    const [first] = (await repos.roleAssignments.listForUser(a.owner.id)).filter(
      (item) => item.scope.organizationId === a.organization.id,
    );
    if (!first) throw new Error('owner assignment missing');
    const second = await repos.roleAssignments.assign({
      userId: (await createUser(`owner-b-${generateId()}`)).id,
      role: 'owner',
      scope: organizationScope(a.organization.id),
    });

    // Hold the owner rows so both revokes are guaranteed to wait on each other.
    let pending: Promise<PromiseSettledResult<void>[]> | undefined;
    await database.db.transaction().execute(async (trx) => {
      await trx
        .selectFrom('roleAssignments')
        .select('id')
        .where('organizationId', '=', a.organization.id)
        .forUpdate()
        .execute();
      pending = Promise.allSettled([
        repos.roleAssignments.revoke(a.organization.id, first.id),
        repos.roleAssignments.revoke(a.organization.id, second.id),
      ]);
      await sql`select pg_sleep(0.2)`.execute(trx);
    });
    const results = await (pending ?? Promise.reject(new Error('not started')));

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ConflictError);
    const owners = (await repos.roleAssignments.listForOrganization(a.organization.id)).filter(
      (item) => item.role === 'owner' && item.scope.level === 'organization',
    );
    expect(owners).toHaveLength(1);
  });

  it('serializes unsynchronized concurrent revokes of all owners', async () => {
    const a = await createOrganization('race-owners');
    const extra = await Promise.all(
      [1, 2].map(async (index) =>
        repos.roleAssignments.assign({
          userId: (await createUser(`owner-${index}-${generateId()}`)).id,
          role: 'owner',
          scope: organizationScope(a.organization.id),
        }),
      ),
    );
    const all = (await repos.roleAssignments.listForOrganization(a.organization.id)).filter(
      (item) => item.role === 'owner',
    );
    expect(all).toHaveLength(1 + extra.length);
    const results = await Promise.allSettled(
      all.map((item) => repos.roleAssignments.revoke(a.organization.id, item.id)),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    const owners = (await repos.roleAssignments.listForOrganization(a.organization.id)).filter(
      (item) => item.role === 'owner',
    );
    expect(owners).toHaveLength(1);
  });
});

describe('SEC-01: platform grants and atomic local members', () => {
  it('stores explicit platform grants idempotently and revokes them', async () => {
    const user = await createUser('operator');
    expect(await repos.platformGrants.listForUser(user.id)).toEqual([]);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await repos.platformGrants.grant({
        userId: user.id,
        permission: 'platform:create-organization',
        grantedBy: null,
        source: 'test',
      });
    }
    expect(await repos.platformGrants.listForUser(user.id)).toEqual([
      'platform:create-organization',
    ]);
    expect(await repos.platformGrants.list()).toEqual([
      expect.objectContaining({ userId: user.id, source: 'test', grantedBy: null }),
    ]);
    expect(await repos.platformGrants.revoke(user.id, 'platform:create-organization')).toBe(true);
    expect(await repos.platformGrants.revoke(user.id, 'platform:create-organization')).toBe(false);
    expect(await repos.platformGrants.listForUser('not-a-uuid')).toEqual([]);
    await expect(
      repos.platformGrants.grant({
        userId: generateId(),
        permission: 'platform:create-organization',
        grantedBy: null,
        source: 'test',
      }),
    ).rejects.toThrow();
  });

  it('creates a local account and its first role in one transaction', async () => {
    const { organization } = await createOrganization('atomic');
    const scope = { level: 'organization' as const, organizationId: organization.id };
    const user = await repos.accounts.createLocalUser(
      { id: generateId(), email: 'new@example.com', displayName: 'New' },
      'hash',
      { role: 'viewer', scope },
    );
    expect(await repos.roleAssignments.listForUser(user.id)).toEqual([
      expect.objectContaining({ role: 'viewer', scope }),
    ]);
    // A failing role insert (unknown organization) leaves no account behind.
    await expect(
      repos.accounts.createLocalUser(
        { id: generateId(), email: 'orphan@example.com', displayName: 'Orphan' },
        'hash',
        { role: 'viewer', scope: { level: 'organization', organizationId: generateId() } },
      ),
    ).rejects.toThrow();
    expect(await repos.accounts.findUsersByEmail('orphan@example.com')).toEqual([]);
    expect(await repos.accounts.findLocalAccountByEmail('orphan@example.com')).toBeNull();
  });

  it('settles concurrent creation of one address in two organizations', async () => {
    const first = await createOrganization('race-a');
    const second = await createOrganization('race-b');
    const results = await Promise.allSettled(
      [first.organization.id, second.organization.id].map((organizationId) =>
        repos.accounts.createLocalUser(
          { id: generateId(), email: 'contested@example.com', displayName: 'C' },
          'hash',
          { role: 'admin', scope: { level: 'organization', organizationId } },
        ),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const [user, ...others] = await repos.accounts.findUsersByEmail('contested@example.com');
    expect(others).toEqual([]);
    expect(await repos.roleAssignments.listForUser(user?.id ?? '')).toHaveLength(1);
  });

  it('lists every identity sharing an address without preferring local accounts', async () => {
    const local = await repos.accounts.createLocalUser(
      { id: generateId(), email: 'shared@example.com', displayName: 'Local' },
      'hash',
    );
    const external = await repos.users.upsertFromIdentity({
      issuer: 'https://idp.example',
      subject: 'shared',
      email: 'Shared@Example.com',
    });
    const found = await repos.accounts.findUsersByEmail('SHARED@example.com');
    expect(found.map((user) => user.id).sort()).toEqual([local.id, external.id].sort());
  });
});
