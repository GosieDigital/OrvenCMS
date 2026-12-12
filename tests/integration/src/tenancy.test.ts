/**
 * Multi-tenant isolation and RBAC against the real server and PostgreSQL:
 * cross-organization access, brand- and location-scoped roles, forged tenant
 * ids, privilege escalation, revocation, the last-owner rule and public
 * delivery. Every negative case asserts the exact status the API promises
 * (404 outside the caller's organization, 403 inside it without permission).
 *
 * Requires ORVEN_TEST_DATABASE_URL (see .env.example).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPostgresRepositories } from '@orven/database';
import {
  completeSetup,
  expectJson,
  locationBody,
  login,
  paragraph,
  pngForm,
  request,
  startTestServer,
  type Session,
  type TestServer,
} from './support/server.js';

interface Ref {
  id: string;
}
interface Member extends Ref {
  userId: string;
  role: string;
}

const MEMBER_PASSWORD = 'member passphrase for tests 7';
const BOB_PASSWORD = 'bob owns the other tenant 99';

let server: TestServer;
let alice: Session;
let bob: Session;

/** Organization A (setup) and organization B (second tenant, owned by bob only). */
const A = { org: '', brand1: '', brand2: '', loc1: '', loc2: '' };
const B = { org: '', brand: '', loc: '', dish: '', entry: '', media: '', bobMember: '' };
const dishes = { a1: '', a2: '' };
const entries = { a1: '', a2: '', loc1: '', loc2: '', orgLevel: '' };
let mediaA = '';
const users = {} as Record<'manager' | 'editor' | 'locationEditor' | 'viewer', Session>;
const memberIds: Record<string, string> = {};

const json = <T>(response: Promise<Response>, status: number) =>
  response.then((resolved) => expectJson<T>(resolved, status));

const orgPath = (organizationId: string) => `/v1/organizations/${organizationId}`;

async function createPage(
  session: Session,
  organizationId: string,
  input: { title: string; slug: string; brandId?: string; locationId?: string },
): Promise<string> {
  const entry = await json<Ref>(
    request(server, 'POST', `${orgPath(organizationId)}/content/entries`, {
      session,
      body: {
        contentType: 'page',
        locale: 'en',
        template: 'standard',
        ...input,
        data: {
          layout: [
            { id: 'intro', type: 'rich-text', version: 1, data: { body: paragraph(input.title) } },
          ],
        },
      },
    }),
    201,
  );
  return entry.id;
}

async function addMember(
  session: Session,
  organizationId: string,
  body: Record<string, unknown>,
): Promise<Member> {
  return json<Member>(
    request(server, 'POST', `${orgPath(organizationId)}/members`, {
      session,
      body: { password: MEMBER_PASSWORD, ...body },
    }),
    201,
  );
}

beforeAll(async () => {
  server = await startTestServer();

  // Organization A comes from the setup wizard (with one brand and location).
  const setup = await completeSetup(server, 'alice@example.test');
  alice = setup;
  A.org = setup.organizationId;
  const a = orgPath(A.org);
  const [brand1] = (
    await json<{ data: Ref[] }>(request(server, 'GET', `${a}/brands`, { session: alice }), 200)
  ).data;
  const [loc1] = (
    await json<{ data: Ref[] }>(request(server, 'GET', `${a}/locations`, { session: alice }), 200)
  ).data;
  if (!brand1 || !loc1) throw new Error('Setup created no brand/location');
  A.brand1 = brand1.id;
  A.loc1 = loc1.id;
  A.brand2 = (
    await json<Ref>(
      request(server, 'POST', `${a}/brands`, { session: alice, body: { name: 'Sushi Bar' } }),
      201,
    )
  ).id;
  A.loc2 = (
    await json<Ref>(
      request(server, 'POST', `${a}/brands/${A.brand2}/locations`, {
        session: alice,
        body: locationBody('Sushi Kreuzberg'),
      }),
      201,
    )
  ).id;
  dishes.a1 = (
    await json<Ref>(
      request(server, 'POST', `${a}/dishes`, {
        session: alice,
        body: { name: 'Tagliatelle', brandId: A.brand1 },
      }),
      201,
    )
  ).id;
  dishes.a2 = (
    await json<Ref>(
      request(server, 'POST', `${a}/dishes`, {
        session: alice,
        body: { name: 'Nigiri', brandId: A.brand2 },
      }),
      201,
    )
  ).id;
  entries.a1 = await createPage(alice, A.org, {
    title: 'Trattoria home',
    slug: 'trattoria',
    brandId: A.brand1,
  });
  entries.a2 = await createPage(alice, A.org, {
    title: 'Sushi home',
    slug: 'sushi',
    brandId: A.brand2,
  });
  entries.loc1 = await createPage(alice, A.org, {
    title: 'Mitte page',
    slug: 'mitte',
    brandId: A.brand1,
    locationId: A.loc1,
  });
  entries.loc2 = await createPage(alice, A.org, {
    title: 'Kreuzberg page',
    slug: 'kreuzberg',
    brandId: A.brand2,
    locationId: A.loc2,
  });
  entries.orgLevel = await createPage(alice, A.org, { title: 'Group home', slug: 'home' });
  mediaA = (
    await json<Ref>(request(server, 'POST', `${a}/media`, { session: alice, body: pngForm() }), 201)
  ).id;
  await json(
    request(server, 'POST', `${a}/content/entries/${entries.orgLevel}/publish`, { session: alice }),
    200,
  );

  // Organization B: created through the API (alice becomes owner), then handed
  // to bob via operator recovery, after which bob removes alice.
  B.org = (
    await json<Ref>(
      request(server, 'POST', '/v1/organizations', {
        session: alice,
        body: { name: 'Burger Collective' },
      }),
      201,
    )
  ).id;
  await server.application.accounts.recovery.grantOwner({
    email: 'bob@example.test',
    displayName: 'Bob',
    password: BOB_PASSWORD,
    organizationId: B.org,
  });
  bob = await login(server, 'bob@example.test', BOB_PASSWORD);
  const b = orgPath(B.org);
  const membersB = (
    await json<{ data: Member[] }>(request(server, 'GET', `${b}/members`, { session: bob }), 200)
  ).data;
  const aliceInB = membersB.find((member) => member.userId === alice.userId);
  const bobInB = membersB.find((member) => member.userId === bob.userId);
  if (!aliceInB || !bobInB) throw new Error('Unexpected members in organization B');
  B.bobMember = bobInB.id;
  expect(
    (await request(server, 'DELETE', `${b}/members/${aliceInB.id}`, { session: bob })).status,
  ).toBe(204);

  B.brand = (
    await json<Ref>(
      request(server, 'POST', `${b}/brands`, { session: bob, body: { name: 'Burger Brand' } }),
      201,
    )
  ).id;
  B.loc = (
    await json<Ref>(
      request(server, 'POST', `${b}/brands/${B.brand}/locations`, {
        session: bob,
        body: locationBody('Burger Prenzlauer Berg'),
      }),
      201,
    )
  ).id;
  B.dish = (
    await json<Ref>(
      request(server, 'POST', `${b}/dishes`, {
        session: bob,
        body: { name: 'Secret sauce', brandId: B.brand },
      }),
      201,
    )
  ).id;
  B.entry = await createPage(bob, B.org, { title: 'Burger home', slug: 'home' });
  B.media = (
    await json<Ref>(
      request(server, 'POST', `${b}/media`, {
        session: bob,
        body: pngForm('burger.png', 'Burger'),
      }),
      201,
    )
  ).id;
  await json(
    request(server, 'POST', `${b}/content/entries/${B.entry}/publish`, { session: bob }),
    200,
  );

  // Scoped members of organization A.
  const manager = await addMember(alice, A.org, {
    email: 'manager@example.test',
    role: 'manager',
    brandId: A.brand1,
  });
  const editor = await addMember(alice, A.org, {
    email: 'editor@example.test',
    role: 'editor',
    brandId: A.brand1,
  });
  const locationEditor = await addMember(alice, A.org, {
    email: 'location-editor@example.test',
    role: 'editor',
    brandId: A.brand1,
    locationId: A.loc1,
  });
  const viewer = await addMember(alice, A.org, { email: 'viewer@example.test', role: 'viewer' });
  Object.assign(memberIds, {
    manager: manager.id,
    editor: editor.id,
    locationEditor: locationEditor.id,
    viewer: viewer.id,
  });
  users.manager = await login(server, 'manager@example.test', MEMBER_PASSWORD);
  users.editor = await login(server, 'editor@example.test', MEMBER_PASSWORD);
  users.locationEditor = await login(server, 'location-editor@example.test', MEMBER_PASSWORD);
  users.viewer = await login(server, 'viewer@example.test', MEMBER_PASSWORD);
});

afterAll(async () => {
  await server.close();
});

async function statusOf(
  session: Session,
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<number> {
  const response = await request(server, method, path, {
    session,
    ...(body !== undefined && { body }),
    ...(headers && { headers }),
  });
  await response.body?.cancel();
  return response.status;
}

async function expectStatuses(
  session: Session,
  cases: readonly (readonly [string, string, unknown?])[],
  expected: number,
): Promise<void> {
  for (const [method, path, body] of cases) {
    expect(await statusOf(session, method, path, body), `${method} ${path}`).toBe(expected);
  }
}

describe('cross-organization isolation', () => {
  it('hides every resource of another organization behind 404', async () => {
    const b = orgPath(B.org);
    await expectStatuses(
      alice,
      [
        ['GET', b],
        ['GET', `${b}/access`],
        ['GET', `${b}/brands`],
        ['GET', `${b}/brands/${B.brand}`],
        ['POST', `${b}/brands`, { name: 'Hijack' }],
        ['GET', `${b}/locations`],
        ['GET', `${b}/locations/${B.loc}`],
        ['POST', `${b}/brands/${B.brand}/locations`, locationBody('Hijack')],
        ['GET', `${b}/dishes`],
        ['GET', `${b}/dishes/${B.dish}`],
        ['POST', `${b}/dishes`, { name: 'Injected' }],
        ['PATCH', `${b}/dishes/${B.dish}`, { name: 'Stolen' }],
        ['DELETE', `${b}/dishes/${B.dish}`],
        ['GET', `${b}/content/entries?contentType=page`],
        ['GET', `${b}/content/entries/${B.entry}`],
        ['PATCH', `${b}/content/entries/${B.entry}`, { revision: 2, title: 'Stolen' }],
        ['POST', `${b}/content/entries/${B.entry}/publish`],
        ['POST', `${b}/content/entries/${B.entry}/unpublish`],
        ['POST', `${b}/content/entries/${B.entry}/preview-token`],
        ['GET', `${b}/content/entries/${B.entry}/preview`],
        ['GET', `${b}/content/entries/${B.entry}/versions`],
        ['DELETE', `${b}/content/entries/${B.entry}`],
        ['GET', `${b}/media`],
        ['PATCH', `${b}/media/${B.media}`, { alt: 'Stolen' }],
        ['DELETE', `${b}/media/${B.media}`],
        ['GET', `${b}/members`],
        ['POST', `${b}/members`, { email: 'alice@example.test', role: 'owner' }],
        ['DELETE', `${b}/members/${B.bobMember}`],
      ],
      404,
    );
    const upload = await request(server, 'POST', `${b}/media`, { session: alice, body: pngForm() });
    expect(upload.status).toBe(404);
    await upload.body?.cancel();

    // Organization B is untouched.
    expect(await statusOf(bob, 'GET', `${b}/dishes/${B.dish}`)).toBe(200);
    const dish = await json<{ name: string }>(
      request(server, 'GET', `${b}/dishes/${B.dish}`, { session: bob }),
      200,
    );
    expect(dish.name).toBe('Secret sauce');
    const members = await json<{ data: Member[] }>(
      request(server, 'GET', `${b}/members`, { session: bob }),
      200,
    );
    expect(members.data.map((member) => member.userId)).toEqual([bob.userId]);
    expect(
      (
        await json<{ data: Ref[] }>(
          request(server, 'GET', '/v1/organizations', { session: alice }),
          200,
        )
      ).data.map((organization) => organization.id),
    ).toEqual([A.org]);
  });

  it('does not resolve ids of another organization under the caller’s own organization', async () => {
    const a = orgPath(A.org);
    await expectStatuses(
      alice,
      [
        ['GET', `${a}/brands/${B.brand}`],
        ['GET', `${a}/locations/${B.loc}`],
        ['GET', `${a}/dishes/${B.dish}`],
        ['PATCH', `${a}/dishes/${B.dish}`, { name: 'Stolen' }],
        ['DELETE', `${a}/dishes/${B.dish}`],
        ['GET', `${a}/content/entries/${B.entry}`],
        ['PATCH', `${a}/content/entries/${B.entry}`, { revision: 2, title: 'Stolen' }],
        ['POST', `${a}/content/entries/${B.entry}/publish`],
        ['DELETE', `${a}/content/entries/${B.entry}`],
        ['PATCH', `${a}/media/${B.media}`, { alt: 'Stolen' }],
        ['DELETE', `${a}/media/${B.media}`],
        ['DELETE', `${a}/members/${B.bobMember}`],
        // Foreign ids inside request bodies.
        ['POST', `${a}/dishes`, { name: 'Injected', brandId: B.brand }],
        ['POST', `${a}/brands/${B.brand}/locations`, locationBody('Injected')],
        [
          'POST',
          `${a}/members`,
          { email: 'x@example.test', role: 'viewer', brandId: B.brand, password: MEMBER_PASSWORD },
        ],
        [
          'POST',
          `${a}/content/entries`,
          {
            contentType: 'page',
            locale: 'en',
            title: 'Injected',
            slug: 'injected',
            template: 'standard',
            brandId: B.brand,
          },
        ],
        [
          'POST',
          `${a}/content/entries`,
          {
            contentType: 'page',
            locale: 'en',
            title: 'Injected',
            slug: 'injected',
            template: 'standard',
            locationId: B.loc,
          },
        ],
      ],
      404,
    );
    // References to another organization's records inside content data are rejected.
    const reference = await request(server, 'POST', `${a}/content/entries`, {
      session: alice,
      body: {
        contentType: 'page',
        locale: 'en',
        title: 'Foreign references',
        slug: 'foreign-references',
        template: 'standard',
        data: {
          layout: [
            {
              id: 'dishes',
              type: 'featured-dishes',
              version: 1,
              data: { dishes: [{ id: B.dish }] },
            },
            {
              id: 'gallery',
              type: 'image-gallery',
              version: 1,
              data: { images: [{ id: B.media }] },
            },
          ],
        },
      },
    });
    const problem = await expectJson<{ issues: { message: string }[] }>(reference, 400);
    expect(problem.issues.map((issue) => issue.message)).toEqual([
      'Referenced dish not found',
      'Referenced media not found',
    ]);

    const bobDish = await json<{ name: string; brandId: string }>(
      request(server, 'GET', `${orgPath(B.org)}/dishes/${B.dish}`, { session: bob }),
      200,
    );
    expect(bobDish).toMatchObject({ name: 'Secret sauce', brandId: B.brand });
  });

  it('ignores a forged organizationId in request bodies', async () => {
    const a = orgPath(A.org);
    const dish = await json<{ organizationId: string; id: string }>(
      request(server, 'POST', `${a}/dishes`, {
        session: alice,
        body: { name: 'Body forgery', organizationId: B.org },
      }),
      201,
    );
    expect(dish.organizationId).toBe(A.org);
    const entry = await json<{ organizationId: string }>(
      request(server, 'POST', `${a}/content/entries`, {
        session: alice,
        body: {
          contentType: 'page',
          locale: 'en',
          title: 'Body forgery',
          slug: 'body-forgery',
          template: 'standard',
          organizationId: B.org,
        },
      }),
      201,
    );
    expect(entry.organizationId).toBe(A.org);
    const { db } = server.database;
    const leaked = await db
      .selectFrom('dishes')
      .select('id')
      .where('organizationId', '=', B.org)
      .where('name', '=', 'Body forgery')
      .execute();
    expect(leaked).toEqual([]);
    expect(await statusOf(alice, 'DELETE', `${a}/dishes/${dish.id}`)).toBe(204);
  });

  it('rejects forged active brand/location headers and mismatched nesting', async () => {
    const access = `${orgPath(A.org)}/access`;
    expect(await statusOf(alice, 'GET', access, undefined, { 'x-orven-brand': B.brand })).toBe(404);
    expect(await statusOf(alice, 'GET', access, undefined, { 'x-orven-location': B.loc })).toBe(
      404,
    );
    expect(
      await statusOf(alice, 'GET', access, undefined, { 'x-orven-location': 'not-an-id' }),
    ).toBe(404);
    // A location of brand 1 presented as belonging to brand 2.
    expect(
      await statusOf(alice, 'GET', access, undefined, {
        'x-orven-brand': A.brand2,
        'x-orven-location': A.loc1,
      }),
    ).toBe(404);
    expect(
      await statusOf(alice, 'GET', `${orgPath(A.org)}/dishes`, undefined, {
        'x-orven-brand': B.brand,
      }),
    ).toBe(404);
    // The same mismatch in a request body: content and role assignments.
    expect(
      await statusOf(alice, 'POST', `${orgPath(A.org)}/content/entries`, {
        contentType: 'page',
        locale: 'en',
        title: 'Mismatch',
        slug: 'mismatch',
        template: 'standard',
        brandId: A.brand2,
        locationId: A.loc1,
      }),
    ).toBe(404);
    expect(
      await statusOf(alice, 'POST', `${orgPath(A.org)}/members`, {
        email: 'mismatch@example.test',
        role: 'viewer',
        brandId: A.brand2,
        locationId: A.loc1,
        password: MEMBER_PASSWORD,
      }),
    ).toBe(404);
    // Valid headers narrow the scope.
    const narrowed = await json<{ brandId: string; locationId: string | null }>(
      request(server, 'GET', access, {
        session: alice,
        headers: { 'x-orven-brand': A.brand1, 'x-orven-location': A.loc1 },
      }),
      200,
    );
    expect(narrowed).toMatchObject({ brandId: A.brand1, locationId: A.loc1 });
  });

  it('SEC-06: request-controlled scope headers never widen a scoped role', async () => {
    const access = `${orgPath(A.org)}/access`;
    const permissionsOf = async (session: Session, headers: Record<string, string>) =>
      (
        await json<{ permissions: string[] }>(
          request(server, 'GET', access, { session, headers }),
          200,
        )
      ).permissions;
    // A brand-1 manager cannot select brand 2 of the same organization.
    expect(
      await statusOf(users.manager, 'GET', access, undefined, { 'x-orven-brand': A.brand2 }),
    ).toBe(403);
    // At its own brand, an editor holds editing permissions but never publishing or members.
    const editorAtBrand = await permissionsOf(users.editor, { 'x-orven-brand': A.brand1 });
    expect(editorAtBrand).toContain('content:update');
    expect(editorAtBrand).not.toContain('content:publish');
    expect(editorAtBrand).not.toContain('member:manage');
    // A location editor selecting the parent brand gains nothing at brand level.
    const locationEditorAtBrand = await permissionsOf(users.locationEditor, {
      'x-orven-brand': A.brand1,
    });
    expect(locationEditorAtBrand).not.toContain('content:update');
    // Body fields that look like authorization data are ignored.
    expect(
      await statusOf(users.editor, 'POST', `${orgPath(A.org)}/members`, {
        email: 'sneaky@example.test',
        role: 'viewer',
        brandId: A.brand1,
        password: MEMBER_PASSWORD,
        assignments: [{ role: 'owner', scope: { level: 'organization', organizationId: A.org } }],
        platformPermissions: ['platform:provision-membership'],
      }),
    ).toBe(400);
    expect(
      await statusOf(users.editor, 'POST', `${orgPath(A.org)}/members`, {
        email: 'sneaky@example.test',
        role: 'viewer',
        brandId: A.brand1,
        password: MEMBER_PASSWORD,
      }),
    ).toBe(403);
  });

  it('never delivers one organization’s content for another organization', async () => {
    const delivered = async (organizationId: string, path = '/page/home?locale=en') => {
      const response = await fetch(`${server.baseUrl}/delivery/v1/${organizationId}${path}`);
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    const homeA = await delivered(A.org);
    const homeB = await delivered(B.org);
    expect(homeA.status).toBe(200);
    expect(homeB.status).toBe(200);
    expect(homeA.body).toMatchObject({ entry: { id: entries.orgLevel, title: 'Group home' } });
    expect(homeB.body).toMatchObject({ entry: { id: B.entry, title: 'Burger home' } });
    expect(JSON.stringify(homeB.body)).not.toContain(A.org);
    expect(JSON.stringify(homeB.body)).not.toContain('Group home');

    const listB = await delivered(B.org, '/page?locale=en');
    expect(listB.status).toBe(200);
    expect((listB.body.data as Ref[]).map((entry) => entry.id)).toEqual([B.entry]);
    // Drafts of A (even with a matching slug) are not reachable through B.
    expect((await delivered(B.org, '/page/trattoria?locale=en')).status).toBe(404);
    expect((await delivered(A.org, `/page/trattoria?locale=en&brandId=${B.brand}`)).status).toBe(
      404,
    );
  });

  it('scopes repository lookups by organization', async () => {
    const repositories = createPostgresRepositories(server.database.db);
    expect(await repositories.contentEntries.findById(B.org, entries.orgLevel)).toBeNull();
    expect(await repositories.contentEntries.findById(A.org, entries.orgLevel)).toMatchObject({
      id: entries.orgLevel,
      organizationId: A.org,
    });
    const found = await repositories.contentEntries.findByIds(B.org, [
      entries.orgLevel,
      entries.a1,
      B.entry,
    ]);
    expect(found.map((entry) => entry.id)).toEqual([B.entry]);
    expect(
      await repositories.contentEntries.findPublished(B.org, {
        contentType: 'page',
        locale: 'en',
        slug: 'home',
        brandId: null,
        locationId: null,
      }),
    ).toMatchObject({ id: B.entry });
    expect(await repositories.contentEntries.listVersions(B.org, entries.orgLevel)).toEqual([]);
    expect(await repositories.media.findById(B.org, mediaA)).toBeNull();
    expect(await repositories.media.findById(A.org, mediaA)).toMatchObject({ id: mediaA });
  });
});

describe('scoped roles inside one organization', () => {
  it('confines a brand manager to its brand', async () => {
    const a = orgPath(A.org);
    const session = users.manager;
    const visibleDishes = await json<{ data: Ref[] }>(
      request(server, 'GET', `${a}/dishes`, { session }),
      200,
    );
    expect(visibleDishes.data.map((dish) => dish.id)).toContain(dishes.a1);
    expect(visibleDishes.data.map((dish) => dish.id)).not.toContain(dishes.a2);
    const brands = await json<{ data: Ref[] }>(
      request(server, 'GET', `${a}/brands`, { session }),
      200,
    );
    expect(brands.data.map((brand) => brand.id)).toEqual([A.brand1]);
    const pages = await json<{ data: Ref[] }>(
      request(server, 'GET', `${a}/content/entries?contentType=page`, { session }),
      200,
    );
    expect(pages.data.map((entry) => entry.id).sort()).toEqual([entries.a1, entries.loc1].sort());

    await expectStatuses(
      session,
      [
        ['GET', `${a}/dishes/${dishes.a2}`],
        ['PATCH', `${a}/dishes/${dishes.a2}`, { name: 'Taken over' }],
        ['DELETE', `${a}/dishes/${dishes.a2}`],
        ['POST', `${a}/dishes`, { name: 'Maki', brandId: A.brand2 }],
        ['POST', `${a}/dishes`, { name: 'Org-wide special' }],
        ['GET', `${a}/brands/${A.brand2}`],
        ['GET', `${a}/locations/${A.loc2}`],
        ['POST', `${a}/brands`, { name: 'Burger' }],
        ['POST', `${a}/brands/${A.brand2}/locations`, locationBody('Elsewhere')],
        [
          'POST',
          `${a}/content/entries`,
          {
            contentType: 'page',
            locale: 'en',
            title: 'Other brand',
            slug: 'other-brand',
            template: 'standard',
            brandId: A.brand2,
          },
        ],
      ],
      403,
    );
    // Entries outside the visible scope look missing.
    await expectStatuses(
      session,
      [
        ['GET', `${a}/content/entries/${entries.a2}`],
        ['GET', `${a}/content/entries/${entries.orgLevel}`],
        ['POST', `${a}/content/entries/${entries.a2}/publish`],
      ],
      404,
    );
    // Within its brand the manager works normally, including publishing.
    expect(
      await statusOf(session, 'PATCH', `${a}/dishes/${dishes.a1}`, { description: 'Hand made' }),
    ).toBe(200);
    expect(await statusOf(session, 'POST', `${a}/content/entries/${entries.loc1}/publish`)).toBe(
      200,
    );
  });

  it('ADM-01: describes scoped access per scope and lists only manageable members', async () => {
    const a = orgPath(A.org);
    const access = await json<{
      permissions: string[];
      scopes: { scope: { level: string; brandId?: string }; permissions: string[] }[];
      permissionsAnywhere: string[];
    }>(request(server, 'GET', `${a}/access`, { session: users.manager }), 200);
    // Nothing is widened to the organization …
    expect(access.permissions).not.toContain('content:create');
    const organizationEntry = access.scopes.find((entry) => entry.scope.level === 'organization');
    expect(organizationEntry?.permissions ?? []).not.toContain('content:create');
    // … the brand entry carries the role, and no other brand is named.
    const brandEntries = access.scopes.filter((entry) => entry.scope.level === 'brand');
    expect(brandEntries.map((entry) => entry.scope.brandId)).toEqual([A.brand1]);
    for (const permission of ['content:create', 'content:publish', 'member:manage']) {
      expect(brandEntries[0]?.permissions).toContain(permission);
    }
    expect(access.permissionsAnywhere).toContain('member:manage');
    expect(JSON.stringify(access)).not.toContain(A.brand2);

    // The brand manager sees the roles of its brand and its locations only.
    const visible = await json<{ data: Member[] }>(
      request(server, 'GET', `${a}/members`, { session: users.manager }),
      200,
    );
    expect(visible.data.map((member) => member.id).sort()).toEqual(
      [memberIds.manager, memberIds.editor, memberIds.locationEditor].sort(),
    );
    // Without member:manage or organization-wide read, the list stays closed.
    expect(await statusOf(users.editor, 'GET', `${a}/members`)).toBe(403);
    // An organization-wide viewer still reads every member.
    const all = await json<{ data: Member[] }>(
      request(server, 'GET', `${a}/members`, { session: users.viewer }),
      200,
    );
    expect(all.data.map((member) => member.id)).toContain(memberIds.viewer);
    expect(all.data.map((member) => member.id)).toContain(memberIds.manager);
    expect(all.data.length).toBeGreaterThan(visible.data.length);
  });

  it('scopes media to the organization, brands and locations', async () => {
    const a = orgPath(A.org);
    const upload = (session: Session, scope: { brandId?: string; locationId?: string } = {}) => {
      const form = pngForm('scoped.png', 'Scoped');
      if (scope.brandId) form.set('brandId', scope.brandId);
      if (scope.locationId) form.set('locationId', scope.locationId);
      return request(server, 'POST', `${a}/media`, { session, body: form });
    };
    const created = async (response: Promise<Response>) =>
      (await json<Ref & { brandId: string | null; locationId: string | null }>(response, 201)).id;
    // One asset per scope, uploaded by the owner (mediaA is organization-wide).
    const brand1 = await created(upload(alice, { brandId: A.brand1 }));
    const brand2 = await created(upload(alice, { brandId: A.brand2 }));
    const loc1 = await created(upload(alice, { brandId: A.brand1, locationId: A.loc1 }));
    const loc2 = await created(upload(alice, { brandId: A.brand2, locationId: A.loc2 }));
    const listed = async (session: Session) =>
      (
        await json<{ data: Ref[] }>(
          request(server, 'GET', `${a}/media?limit=200`, { session }),
          200,
        )
      ).data.map((asset) => asset.id);

    // Organization level: owner and organization-wide viewer see everything.
    for (const session of [alice, users.viewer]) {
      expect(await listed(session)).toEqual(
        expect.arrayContaining([mediaA, brand1, brand2, loc1, loc2]),
      );
    }

    // Brand manager (brand 1): its brand and its locations, nothing else.
    const managerSees = await listed(users.manager);
    expect(managerSees).toEqual(expect.arrayContaining([brand1, loc1]));
    for (const hidden of [mediaA, brand2, loc2]) expect(managerSees).not.toContain(hidden);
    expect(
      await statusOf(users.manager, 'PATCH', `${a}/media/${brand1}`, { alt: 'Brand logo' }),
    ).toBe(200);
    expect(await statusOf(users.manager, 'PATCH', `${a}/media/${loc1}`, { alt: 'Terrace' })).toBe(
      200,
    );
    const managerUpload = await upload(users.manager, { brandId: A.brand1 });
    expect(managerUpload.status).toBe(201);
    await managerUpload.body?.cancel();
    for (const forbidden of [{}, { brandId: A.brand2 }]) {
      const response = await upload(users.manager, forbidden);
      expect(response.status, JSON.stringify(forbidden)).toBe(403);
      await response.body?.cancel();
    }
    await expectStatuses(
      users.manager,
      [
        ['PATCH', `${a}/media/${mediaA}`, { alt: 'Taken over' }],
        ['PATCH', `${a}/media/${brand2}`, { alt: 'Taken over' }],
        ['DELETE', `${a}/media/${loc2}`],
      ],
      404,
    );

    // Location editor (location 1): only its location.
    const session = users.locationEditor;
    const locationSees = await listed(session);
    expect(locationSees).toContain(loc1);
    for (const hidden of [mediaA, brand1, brand2, loc2]) expect(locationSees).not.toContain(hidden);
    const own = await upload(session, { brandId: A.brand1, locationId: A.loc1 });
    expect(own.status).toBe(201);
    await own.body?.cancel();
    for (const forbidden of [{ brandId: A.brand1 }, { brandId: A.brand2, locationId: A.loc2 }]) {
      const response = await upload(session, forbidden);
      expect(response.status, JSON.stringify(forbidden)).toBe(403);
      await response.body?.cancel();
    }
    await expectStatuses(
      session,
      [
        ['PATCH', `${a}/media/${brand1}`, { alt: 'x' }],
        ['DELETE', `${a}/media/${loc2}`],
      ],
      404,
    );

    // A location claimed for the wrong brand, or a brand of another organization.
    const mismatched = await upload(alice, { brandId: A.brand2, locationId: A.loc1 });
    expect(mismatched.status).toBe(404);
    await mismatched.body?.cancel();
    const foreign = await upload(alice, { brandId: B.brand });
    expect(foreign.status).toBe(404);
    await foreign.body?.cancel();

    // Viewers read at every scope but never write.
    await expectStatuses(users.viewer, [['DELETE', `${a}/media/${loc1}`]], 403);
    expect(await statusOf(users.manager, 'DELETE', `${a}/media/${loc1}`)).toBe(204);
  });

  it('prevents privilege escalation through role grants', async () => {
    const a = orgPath(A.org);
    const grant = (body: Record<string, unknown>) =>
      statusOf(users.manager, 'POST', `${a}/members`, { password: MEMBER_PASSWORD, ...body });
    // Organization-level roles, other brands and stronger roles are refused.
    expect(await grant({ email: 'esc1@example.test', role: 'editor' })).toBe(403);
    expect(await grant({ email: 'esc2@example.test', role: 'admin' })).toBe(403);
    expect(await grant({ email: 'esc3@example.test', role: 'admin', brandId: A.brand1 })).toBe(403);
    expect(await grant({ email: 'esc4@example.test', role: 'editor', brandId: A.brand2 })).toBe(
      403,
    );
    expect(await grant({ email: 'esc5@example.test', role: 'owner' })).toBe(403);
    expect(await grant({ email: 'manager@example.test', role: 'admin' })).toBe(403);
    // Revoking an organization-level role is just as forbidden.
    expect(await statusOf(users.manager, 'DELETE', `${a}/members/${memberIds.viewer ?? ''}`)).toBe(
      403,
    );
    // Editors hold no member:manage at all.
    expect(
      await statusOf(users.editor, 'POST', `${a}/members`, {
        email: 'esc6@example.test',
        role: 'viewer',
        brandId: A.brand1,
        password: MEMBER_PASSWORD,
      }),
    ).toBe(403);

    const { db } = server.database;
    const created = await db
      .selectFrom('users')
      .select('email')
      .where('email', 'like', 'esc%')
      .execute();
    expect(created).toEqual([]);
    const managerRoles = await db
      .selectFrom('roleAssignments')
      .select(['role', 'brandId'])
      .where('userId', '=', users.manager.userId)
      .execute();
    expect(managerRoles).toEqual([{ role: 'manager', brandId: A.brand1 }]);

    // Creating an account is reserved for organization owners and admins
    // (its creator knows the password), even inside the manager's brand…
    expect(
      await grant({ email: 'brand-viewer@example.test', role: 'viewer', brandId: A.brand1 }),
    ).toBe(403);
    // …but a grant to an existing member within the manager's brand and strength is allowed.
    expect(
      await statusOf(alice, 'POST', `${a}/members`, {
        email: 'brand-viewer@example.test',
        role: 'viewer',
        brandId: A.brand1,
        password: MEMBER_PASSWORD,
      }),
    ).toBe(201);
    expect(
      await statusOf(users.manager, 'POST', `${a}/members`, {
        email: 'brand-viewer@example.test',
        role: 'editor',
        brandId: A.brand1,
      }),
    ).toBe(201);
  });

  it('does not link a local account created by another organization', async () => {
    // The owner of organization B creates an account for an address with a password they know…
    expect(
      await statusOf(bob, 'POST', `${orgPath(B.org)}/members`, {
        email: 'prehijack@example.test',
        role: 'viewer',
        displayName: 'Planted',
        password: MEMBER_PASSWORD,
      }),
    ).toBe(201);
    // …organization A's owner cannot then grant that account a role in A: an
    // address never links an account that is not a member (SEC-01, ADR 0014),
    expect(
      await statusOf(alice, 'POST', `${orgPath(A.org)}/members`, {
        email: 'prehijack@example.test',
        role: 'admin',
      }),
    ).toBe(404);
    // and a password for an existing account is refused rather than ignored.
    expect(
      await statusOf(alice, 'POST', `${orgPath(A.org)}/members`, {
        email: 'prehijack@example.test',
        role: 'admin',
        password: MEMBER_PASSWORD,
      }),
    ).toBe(409);
  });

  it('lets a brand editor edit but not publish within its brand', async () => {
    const a = orgPath(A.org);
    const session = users.editor;
    const dish = await json<Ref>(
      request(server, 'POST', `${a}/dishes`, {
        session,
        body: { name: 'Calzone', brandId: A.brand1 },
      }),
      201,
    );
    expect(await statusOf(session, 'DELETE', `${a}/dishes/${dish.id}`)).toBe(204);
    expect(
      await statusOf(session, 'POST', `${a}/dishes`, { name: 'Maki', brandId: A.brand2 }),
    ).toBe(403);
    expect(await statusOf(session, 'GET', `${a}/dishes/${dishes.a2}`)).toBe(403);
    expect(await statusOf(session, 'POST', `${a}/content/entries/${entries.a1}/publish`)).toBe(403);
    expect(await statusOf(session, 'GET', `${a}/content/entries/${entries.a2}`)).toBe(404);
    const current = await json<{ revision: number }>(
      request(server, 'GET', `${a}/content/entries/${entries.a1}`, { session }),
      200,
    );
    expect(
      await statusOf(session, 'PATCH', `${a}/content/entries/${entries.a1}`, {
        revision: current.revision,
        title: 'Trattoria home (edited)',
      }),
    ).toBe(200);
  });

  it('GAS-02: a brand editor edits dishes but only a manager changes what guests see', async () => {
    const a = orgPath(A.org);
    const editor = users.editor;
    const manager = users.manager;
    // Reproduction of GAS-02: an editor publishing allergen data directly.
    expect(
      await statusOf(editor, 'POST', `${a}/dishes`, {
        name: 'Risotto',
        brandId: A.brand1,
        allergens: ['milk'],
        status: 'published',
      }),
    ).toBe(403);
    const dish = await json<Ref & { revision: number }>(
      request(server, 'POST', `${a}/dishes`, {
        session: editor,
        body: { name: 'Risotto', brandId: A.brand1, allergens: ['milk'] },
      }),
      201,
    );
    const dishPath = `${a}/dishes/${dish.id}`;
    expect(await statusOf(editor, 'PATCH', dishPath, { status: 'published' })).toBe(403);
    expect(await statusOf(editor, 'POST', `${dishPath}/publish`)).toBe(403);
    // Brand 2's dish and organization-level publishing stay out of reach for brand 1's manager.
    expect(await statusOf(manager, 'POST', `${a}/dishes/${dishes.a2}/publish`)).toBe(403);
    expect(await statusOf(users.locationEditor, 'POST', `${dishPath}/publish`)).toBe(403);
    expect(await statusOf(users.viewer, 'POST', `${dishPath}/publish`)).toBe(403);
    // Organization B cannot see or publish it.
    expect(await statusOf(bob, 'POST', `${orgPath(B.org)}/dishes/${dish.id}/publish`)).toBe(404);
    expect(await statusOf(bob, 'POST', `${dishPath}/publish`)).toBe(404);

    await json(request(server, 'POST', `${dishPath}/publish`, { session: manager }), 200);

    // A published page shows the dish to guests.
    const page = await json<Ref>(
      request(server, 'POST', `${a}/content/entries`, {
        session: alice,
        body: {
          contentType: 'page',
          locale: 'en',
          template: 'standard',
          title: 'Allergens',
          slug: 'allergen-check',
          data: {
            layout: [
              {
                id: 'dishes-1',
                type: 'featured-dishes',
                version: 1,
                data: { dishes: [{ id: dish.id }] },
              },
            ],
          },
        },
      }),
      201,
    );
    await json(
      request(server, 'POST', `${a}/content/entries/${page.id}/publish`, { session: alice }),
      200,
    );
    const deliveredAllergens = async () => {
      const response = await fetch(
        `${server.baseUrl}/delivery/v1/${A.org}/page/allergen-check?locale=en`,
      );
      const body = (await response.json()) as {
        included: { dish?: Record<string, { allergens: string[]; name: string }> };
      };
      return body.included.dish?.[dish.id];
    };
    expect(await deliveredAllergens()).toMatchObject({ allergens: ['milk'] });

    // The editor removes an allergen: the working copy changes, guests still see "milk".
    const edited = await json<{ revision: number; hasUnpublishedChanges: boolean }>(
      request(server, 'PATCH', dishPath, { session: editor, body: { allergens: [] } }),
      200,
    );
    expect(edited.hasUnpublishedChanges).toBe(true);
    expect(await deliveredAllergens()).toMatchObject({ allergens: ['milk'] });
    expect(await statusOf(editor, 'POST', `${dishPath}/unpublish`)).toBe(403);
    expect(await statusOf(editor, 'DELETE', dishPath)).toBe(403);

    // A stale revision fails the precondition (412); the current one publishes the change.
    expect(
      await statusOf(manager, 'POST', `${dishPath}/publish`, undefined, {
        'if-match': `"${String(dish.revision)}"`,
      }),
    ).toBe(412);
    await json(
      request(server, 'POST', `${dishPath}/publish`, {
        session: manager,
        headers: { 'if-match': `"${String(edited.revision)}"` },
      }),
      200,
    );
    expect(await deliveredAllergens()).toMatchObject({ allergens: [] });
    const versions = await json<{ data: { version: number }[] }>(
      request(server, 'GET', `${dishPath}/versions`, { session: editor }),
      200,
    );
    expect(versions.data.map((version) => version.version)).toEqual([2, 1]);

    // Unpublishing takes it offline; the editor still cannot delete it.
    await json(request(server, 'POST', `${dishPath}/unpublish`, { session: manager }), 200);
    expect(await deliveredAllergens()).toBeUndefined();
    expect(await statusOf(editor, 'DELETE', dishPath)).toBe(403);
    // D7: the page still references the dish (draft and published data), so
    // deleting it is refused (409, nothing cascades) until the page is gone.
    expect(await statusOf(manager, 'DELETE', dishPath)).toBe(409);
    await json(
      request(server, 'POST', `${a}/content/entries/${page.id}/unpublish`, { session: alice }),
      200,
    );
    expect(await statusOf(manager, 'DELETE', dishPath)).toBe(409);
    expect(
      (await request(server, 'DELETE', `${a}/content/entries/${page.id}`, { session: alice }))
        .status,
    ).toBe(204);
    expect(await statusOf(manager, 'DELETE', dishPath)).toBe(204);
  });

  it('P3-07: dish capabilities follow the original publishing brand after a brand change', async () => {
    const a = orgPath(A.org);
    type Capabilities = Record<
      'update' | 'publish' | 'unpublish' | 'delete' | 'restoreVersion',
      boolean
    >;
    type DishWithCapabilities = Ref & { brandId: string; capabilities: Capabilities };
    // Published under brand 2 by the owner, then moved to brand 1.
    const dish = await json<DishWithCapabilities>(
      request(server, 'POST', `${a}/dishes`, {
        session: alice,
        body: { name: 'Wandering dish', brandId: A.brand2, status: 'published' },
      }),
      201,
    );
    const dishPath = `${a}/dishes/${dish.id}`;
    await json(
      request(server, 'PATCH', dishPath, { session: alice, body: { brandId: A.brand1 } }),
      200,
    );
    const read = (session: Session) =>
      json<DishWithCapabilities>(request(server, 'GET', dishPath, { session }), 200);

    // Brand 1's manager holds dish:publish at brand 1, but the delivered snapshot is brand 2's.
    const forManager = await read(users.manager);
    expect(forManager.brandId).toBe(A.brand1);
    expect(forManager.capabilities).toEqual({
      update: true,
      publish: false,
      unpublish: false,
      delete: false,
      restoreVersion: false,
    });
    // The capabilities agree with enforcement.
    expect(await statusOf(users.manager, 'POST', `${dishPath}/publish`)).toBe(403);
    expect(await statusOf(users.manager, 'POST', `${dishPath}/unpublish`)).toBe(403);
    expect(await statusOf(users.manager, 'DELETE', dishPath)).toBe(403);
    // The list reports the same for the same caller.
    const list = await json<{ data: DishWithCapabilities[] }>(
      request(server, 'GET', `${a}/dishes?brandId=${A.brand1}&limit=100`, {
        session: users.manager,
      }),
      200,
    );
    expect(list.data.find((item) => item.id === dish.id)?.capabilities).toEqual(
      forManager.capabilities,
    );

    // Brand 1's editor may edit only; the viewer nothing.
    expect((await read(users.editor)).capabilities).toEqual({
      update: true,
      publish: false,
      unpublish: false,
      delete: false,
      restoreVersion: false,
    });
    expect(Object.values((await read(users.viewer)).capabilities)).not.toContain(true);

    // The owner may do everything, and publishing under brand 1 succeeds.
    expect(Object.values((await read(alice)).capabilities)).not.toContain(false);
    await json(request(server, 'POST', `${dishPath}/publish`, { session: alice }), 200);
    // Now the snapshot is brand 1's: brand 1's manager may publish, unpublish and delete.
    expect((await read(users.manager)).capabilities).toEqual({
      update: true,
      publish: true,
      unpublish: true,
      delete: true,
      restoreVersion: true,
    });
    expect(await statusOf(users.manager, 'POST', `${dishPath}/unpublish`)).toBe(200);
    expect(await statusOf(users.manager, 'DELETE', dishPath)).toBe(204);
  });

  it('confines a location editor to its location', async () => {
    const a = orgPath(A.org);
    const session = users.locationEditor;
    const pages = await json<{ data: Ref[] }>(
      request(server, 'GET', `${a}/content/entries?contentType=page`, { session }),
      200,
    );
    expect(pages.data.map((entry) => entry.id)).toEqual([entries.loc1]);
    const locations = await json<{ data: Ref[] }>(
      request(server, 'GET', `${a}/locations`, { session }),
      200,
    );
    expect(locations.data.map((location) => location.id)).toEqual([A.loc1]);
    // Dishes live at brand level; a location role does not widen access to them.
    const visibleDishes = await json<{ data: Ref[] }>(
      request(server, 'GET', `${a}/dishes`, { session }),
      200,
    );
    expect(visibleDishes.data).toEqual([]);

    await expectStatuses(
      session,
      [
        ['GET', `${a}/content/entries/${entries.a1}`],
        ['GET', `${a}/content/entries/${entries.loc2}`],
        ['PATCH', `${a}/content/entries/${entries.loc2}`, { revision: 1, title: 'Taken over' }],
      ],
      404,
    );
    await expectStatuses(
      session,
      [
        ['GET', `${a}/locations/${A.loc2}`],
        ['GET', `${a}/brands/${A.brand1}`],
        ['POST', `${a}/dishes`, { name: 'Pizza', brandId: A.brand1 }],
        [
          'POST',
          `${a}/content/entries`,
          {
            contentType: 'page',
            locale: 'en',
            title: 'Brand page',
            slug: 'brand-page',
            template: 'standard',
            brandId: A.brand1,
          },
        ],
        [
          'POST',
          `${a}/content/entries`,
          {
            contentType: 'page',
            locale: 'en',
            title: 'Other location',
            slug: 'other-location',
            template: 'standard',
            brandId: A.brand2,
            locationId: A.loc2,
          },
        ],
      ],
      403,
    );
    const own = await request(server, 'POST', `${a}/content/entries`, {
      session,
      body: {
        contentType: 'page',
        locale: 'en',
        title: 'Mitte news',
        slug: 'mitte-news',
        template: 'standard',
        brandId: A.brand1,
        locationId: A.loc1,
      },
    });
    expect((await expectJson<{ locationId: string }>(own, 201)).locationId).toBe(A.loc1);
  });

  it('keeps viewers read-only', async () => {
    const a = orgPath(A.org);
    const session = users.viewer;
    expect(await statusOf(session, 'GET', `${a}/dishes/${dishes.a2}`)).toBe(200);
    expect(await statusOf(session, 'GET', `${a}/content/entries/${entries.a1}`)).toBe(200);
    expect(await statusOf(session, 'GET', `${a}/media`)).toBe(200);
    await expectStatuses(
      session,
      [
        ['POST', `${a}/brands`, { name: 'Viewer brand' }],
        ['POST', `${a}/brands/${A.brand1}/locations`, locationBody('Viewer location')],
        ['POST', `${a}/dishes`, { name: 'Viewer dish', brandId: A.brand1 }],
        ['PATCH', `${a}/dishes/${dishes.a1}`, { name: 'Viewer edit' }],
        ['DELETE', `${a}/dishes/${dishes.a1}`],
        [
          'POST',
          `${a}/content/entries`,
          {
            contentType: 'page',
            locale: 'en',
            title: 'Viewer page',
            slug: 'viewer-page',
            template: 'standard',
          },
        ],
        ['PATCH', `${a}/content/entries/${entries.a1}`, { revision: 1, title: 'Viewer edit' }],
        ['POST', `${a}/content/entries/${entries.a1}/publish`],
        ['DELETE', `${a}/content/entries/${entries.a1}`],
        ['PATCH', `${a}/media/${mediaA}`, { alt: 'Viewer edit' }],
        ['DELETE', `${a}/media/${mediaA}`],
        [
          'POST',
          `${a}/members`,
          { email: 'friend@example.test', role: 'viewer', password: MEMBER_PASSWORD },
        ],
      ],
      403,
    );
    const upload = await request(server, 'POST', `${a}/media`, { session, body: pngForm() });
    expect(upload.status).toBe(403);
    await upload.body?.cancel();
  });

  it('applies a revoked membership on the very next request', async () => {
    const a = orgPath(A.org);
    const member = await addMember(alice, A.org, {
      email: 'temp@example.test',
      role: 'editor',
      brandId: A.brand1,
    });
    const session = await login(server, 'temp@example.test', MEMBER_PASSWORD);
    expect(await statusOf(session, 'GET', `${a}/dishes/${dishes.a1}`)).toBe(200);
    const token = await json<{ url: string }>(
      request(server, 'POST', `${a}/content/entries/${entries.a1}/preview-token`, { session }),
      201,
    );
    expect((await fetch(`${server.baseUrl}${token.url}`)).status).toBe(200);

    expect(await statusOf(alice, 'DELETE', `${a}/members/${member.id}`)).toBe(204);

    // Same session, no re-login: the organization is gone for this user.
    expect(await statusOf(session, 'GET', `${a}/dishes/${dishes.a1}`)).toBe(404);
    expect(await statusOf(session, 'GET', a)).toBe(404);
    expect(
      await statusOf(session, 'POST', `${a}/dishes`, { name: 'After revoke', brandId: A.brand1 }),
    ).toBe(404);
    const me = await json<{ memberships: unknown[] }>(
      request(server, 'GET', '/v1/auth/session', { session }),
      200,
    );
    expect(me.memberships).toEqual([]);
    // Outstanding preview links die with the role.
    expect((await fetch(`${server.baseUrl}${token.url}`)).status).toBe(404);
  });

  it('refuses to remove the last owner of an organization', async () => {
    const b = orgPath(B.org);
    const response = await request(server, 'DELETE', `${b}/members/${B.bobMember}`, {
      session: bob,
    });
    expect((await expectJson<{ code: string }>(response, 409)).code).toBe('conflict');
    expect(await statusOf(bob, 'GET', `${b}/members`)).toBe(200);

    const members = await json<{ data: Member[] }>(
      request(server, 'GET', `${orgPath(A.org)}/members`, { session: alice }),
      200,
    );
    const aliceOwner = members.data.find(
      (member) => member.userId === alice.userId && member.role === 'owner',
    );
    expect(
      await statusOf(alice, 'DELETE', `${orgPath(A.org)}/members/${aliceOwner?.id ?? ''}`),
    ).toBe(409);
  });
});

describe('GAS-01: organization, brand and location lifecycle', () => {
  it('edits and archives only within scope, and archives without deleting', async () => {
    const a = orgPath(A.org);
    // A brand and location of its own, so the other tests keep their fixtures.
    const popUp = await json<Ref>(
      request(server, 'POST', `${a}/brands`, { session: alice, body: { name: 'Pop-up' } }),
      201,
    );
    const stand = await json<Ref>(
      request(server, 'POST', `${a}/brands/${popUp.id}/locations`, {
        session: alice,
        body: locationBody('Pop-up Mitte'),
      }),
      201,
    );

    // Outside its brand a brand manager changes nothing; it never updates the organization.
    await expectStatuses(
      users.manager,
      [
        ['PATCH', a, { name: 'Taken over' }],
        ['PATCH', `${a}/brands/${popUp.id}`, { name: 'Taken over' }],
        ['POST', `${a}/brands/${popUp.id}/archive`],
        ['PATCH', `${a}/locations/${stand.id}`, { name: 'Taken over' }],
        ['POST', `${a}/locations/${stand.id}/archive`],
        ['POST', `${a}/brands/${A.brand1}/archive`],
      ],
      403,
    );
    await expectStatuses(
      users.locationEditor,
      [
        ['PATCH', `${a}/locations/${A.loc2}`, { name: 'Taken over' }],
        ['POST', `${a}/locations/${A.loc1}/archive`],
      ],
      403,
    );
    expect(await statusOf(users.viewer, 'PATCH', `${a}/locations/${A.loc1}`, { name: 'x' })).toBe(
      403,
    );
    // Editors have no brand:update, organization:update or archive rights, even in their own
    // brand; the admin hides these forms for them (ADM-04), and the server refuses them.
    await expectStatuses(
      users.editor,
      [
        ['PATCH', a, { name: 'Taken over' }],
        ['PATCH', `${a}/brands/${A.brand1}`, { name: 'Taken over' }],
        ['POST', `${a}/brands/${A.brand1}/archive`],
        ['POST', `${a}/locations/${A.loc1}/archive`],
      ],
      403,
    );

    // A brand editor edits opening hours of its location, with optimistic concurrency.
    const current = await request(server, 'GET', `${a}/locations/${A.loc1}`, {
      session: users.editor,
    });
    const etag = current.headers.get('etag') ?? '';
    await current.body?.cancel();
    const openingHours = [{ day: 'sunday', opens: '10:00', closes: '15:00' }];
    const updated = await json<{ openingHours: unknown }>(
      request(server, 'PATCH', `${a}/locations/${A.loc1}`, {
        session: users.editor,
        body: { openingHours },
        headers: { 'if-match': etag },
      }),
      200,
    );
    expect(updated.openingHours).toEqual(openingHours);
    expect(
      await statusOf(
        users.editor,
        'PATCH',
        `${a}/locations/${A.loc1}`,
        { name: 'x' },
        {
          'if-match': etag,
        },
      ),
    ).toBe(412);

    // Archiving: a brand with an active location is refused, then archived after it.
    expect(await statusOf(alice, 'POST', `${a}/brands/${popUp.id}/archive`)).toBe(409);
    expect(await statusOf(alice, 'POST', `${a}/locations/${stand.id}/archive`)).toBe(200);
    expect(await statusOf(alice, 'POST', `${a}/brands/${popUp.id}/archive`)).toBe(200);
    const ids = async (path: string) =>
      (await json<{ data: Ref[] }>(request(server, 'GET', path, { session: alice }), 200)).data.map(
        (item) => item.id,
      );
    expect(await ids(`${a}/brands`)).not.toContain(popUp.id);
    expect(await ids(`${a}/brands?includeArchived=true`)).toContain(popUp.id);
    expect(await ids(`${a}/locations?includeArchived=true`)).toContain(stand.id);

    // Nothing new lands under the archived brand or location.
    await expectStatuses(
      alice,
      [
        ['POST', `${a}/brands/${popUp.id}/locations`, locationBody('Later')],
        ['POST', `${a}/dishes`, { name: 'Street food', brandId: popUp.id }],
        [
          'POST',
          `${a}/content/entries`,
          {
            contentType: 'page',
            locale: 'en',
            title: 'Pop-up',
            slug: 'pop-up',
            template: 'standard',
            brandId: popUp.id,
            locationId: stand.id,
          },
        ],
        ['PATCH', `${a}/brands/${popUp.id}`, { name: 'Renamed' }],
        ['POST', `${a}/locations/${stand.id}/restore`],
      ],
      409,
    );

    // Another organization's owner cannot reach any of it.
    await expectStatuses(
      bob,
      [
        ['POST', `${a}/brands/${popUp.id}/restore`],
        ['PATCH', `${orgPath(B.org)}/brands/${popUp.id}`, { name: 'x' }],
        ['POST', `${orgPath(B.org)}/locations/${stand.id}/restore`],
      ],
      404,
    );

    expect(await statusOf(alice, 'POST', `${a}/brands/${popUp.id}/restore`)).toBe(200);
    expect(await statusOf(alice, 'POST', `${a}/locations/${stand.id}/restore`)).toBe(200);
    expect(await ids(`${a}/locations`)).toContain(stand.id);
  });
});
