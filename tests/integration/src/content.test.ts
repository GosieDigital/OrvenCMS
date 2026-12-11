/**
 * Dynamic pages against the real server and PostgreSQL: build a page from
 * blocks (hero, rich text, image gallery with an uploaded image, featured
 * dishes, opening hours), reorder, preview, publish, deliver with resolved
 * references, version history, restore and unpublish.
 *
 * Requires ORVEN_TEST_DATABASE_URL (see .env.example).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TINY_PNG,
  completeSetup,
  expectJson,
  locationBody,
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
interface Entry extends Ref {
  revision: number;
  status: string;
  publishedRevision: number | null;
  hasUnpublishedChanges: boolean;
  title: string;
  data: { layout: { id: string }[] };
}
interface Resolved {
  entry: { id: string; title: string; status: string; revision: number };
  data: { layout: { id: string; type: string }[] };
  included: Record<string, Record<string, Record<string, unknown>> | undefined>;
  unavailableBlocks: unknown[];
}

const OPENING_HOURS = [
  { day: 'monday', opens: '11:30', closes: '22:00' },
  { day: 'friday', opens: '18:00', closes: '02:00' },
];

let server: TestServer;
let admin: Session;
let organizationId: string;
let base: string;
let brandId: string;
let locationId: string;
let publishedDish: { id: string; name: string };
let draftDish: { id: string; name: string };
let media: { id: string; url: string; contentType: string };

const json = <T>(response: Promise<Response>, status: number) =>
  response.then((resolved) => expectJson<T>(resolved, status));

const hero = (heading: string) => ({ id: 'hero-1', type: 'hero', version: 2, data: { heading } });
const intro = (text: string) => ({
  id: 'intro-1',
  type: 'rich-text',
  version: 1,
  data: { body: paragraph(text) },
});
const gallery = () => ({
  id: 'gallery-1',
  type: 'image-gallery',
  version: 1,
  data: { heading: 'Impressions', images: [{ id: media.id, alt: 'Pasta on the pass' }] },
});
const featured = () => ({
  id: 'dishes-1',
  type: 'featured-dishes',
  version: 1,
  data: { dishes: [{ id: publishedDish.id }, { id: draftDish.id }] },
});
const hours = () => ({
  id: 'hours-1',
  type: 'opening-hours',
  version: 1,
  data: { location: { id: locationId } },
});

function deliveryPath(slug: string): string {
  return `/delivery/v1/${organizationId}/page/${slug}?locale=en&brandId=${brandId}&locationId=${locationId}`;
}

async function deliver(slug: string): Promise<Response> {
  return fetch(`${server.baseUrl}${deliveryPath(slug)}`);
}

async function createPage(slug: string, layout: unknown[]): Promise<Entry> {
  return json<Entry>(
    request(server, 'POST', `${base}/content/entries`, {
      session: admin,
      body: {
        contentType: 'page',
        locale: 'en',
        title: `Page ${slug}`,
        slug,
        template: 'standard',
        brandId,
        locationId,
        data: { layout },
      },
    }),
    201,
  );
}

async function save(entry: { id: string; revision: number }, changes: Record<string, unknown>) {
  return json<Entry>(
    request(server, 'PATCH', `${base}/content/entries/${entry.id}`, {
      session: admin,
      body: { revision: entry.revision, ...changes },
    }),
    200,
  );
}

const action = (entryId: string, name: string) =>
  json<Entry>(
    request(server, 'POST', `${base}/content/entries/${entryId}/${name}`, { session: admin }),
    200,
  );

beforeAll(async () => {
  server = await startTestServer();
  const setup = await completeSetup(server, 'chef@example.test');
  admin = setup;
  organizationId = setup.organizationId;
  base = `/v1/organizations/${organizationId}`;
  const brands = await json<{ data: Ref[] }>(
    request(server, 'GET', `${base}/brands`, { session: admin }),
    200,
  );
  brandId = brands.data[0]?.id ?? '';
  locationId = (
    await json<Ref>(
      request(server, 'POST', `${base}/brands/${brandId}/locations`, {
        session: admin,
        body: locationBody('Prenzlauer Berg', OPENING_HOURS),
      }),
      201,
    )
  ).id;
  publishedDish = await json(
    request(server, 'POST', `${base}/dishes`, {
      session: admin,
      body: {
        brandId,
        name: 'Tagliatelle',
        status: 'published',
        basePrice: { amountMinor: 1450, currency: 'EUR' },
      },
    }),
    201,
  );
  draftDish = await json(
    request(server, 'POST', `${base}/dishes`, {
      session: admin,
      body: { brandId, name: 'Secret special' },
    }),
    201,
  );
  media = await json(
    request(server, 'POST', `${base}/media`, { session: admin, body: pngForm() }),
    201,
  );
});

afterAll(async () => {
  await server.close();
});

describe('dynamic pages', () => {
  it('builds, previews, publishes and delivers a page with resolved references', async () => {
    const schema = await json<{ blocks: { type: string }[] }>(
      request(server, 'GET', '/v1/content/schema', { session: admin }),
      200,
    );
    expect(schema.blocks.map((block) => block.type)).toEqual(
      expect.arrayContaining([
        'hero',
        'rich-text',
        'image-gallery',
        'featured-dishes',
        'opening-hours',
      ]),
    );

    const created = await createPage('berlin', [
      hero('Welcome'),
      intro('Fresh pasta daily'),
      gallery(),
      featured(),
      hours(),
    ]);
    expect(created).toMatchObject({ status: 'draft', revision: 1, publishedRevision: null });

    // Drag and drop: move the dishes to the top and save.
    const reordered = await save(created, {
      data: {
        layout: [featured(), hero('Welcome'), gallery(), intro('Fresh pasta daily'), hours()],
      },
    });
    expect(reordered.revision).toBe(2);
    expect(reordered.data.layout.map((block) => block.id)).toEqual([
      'dishes-1',
      'hero-1',
      'gallery-1',
      'intro-1',
      'hours-1',
    ]);

    // A save based on the old revision is a conflict and changes nothing.
    const stale = await request(server, 'PATCH', `${base}/content/entries/${created.id}`, {
      session: admin,
      body: { revision: created.revision, title: 'Stale' },
    });
    expect((await expectJson<{ code: string }>(stale, 409)).code).toBe('conflict');
    const stored = await json<Entry>(
      request(server, 'GET', `${base}/content/entries/${created.id}`, { session: admin }),
      200,
    );
    expect(stored).toMatchObject({ revision: 2, title: 'Page berlin' });

    // Drafts are never delivered.
    const notYet = await deliver('berlin');
    expect(notYet.status).toBe(404);
    await notYet.body?.cancel();

    // The preview link works without a session and shows the draft.
    const link = await json<{ url: string; token: string; expiresAt: string }>(
      request(server, 'POST', `${base}/content/entries/${created.id}/preview-token`, {
        session: admin,
      }),
      201,
    );
    expect(link.url).toMatch(/^\/preview\?token=/);
    const preview = await fetch(`${server.baseUrl}${link.url}`);
    expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toBe('no-store');
    const draft = (await preview.json()) as Resolved;
    expect(draft.entry).toMatchObject({ id: created.id, status: 'draft' });
    expect(draft.data.layout[0]?.id).toBe('dishes-1');
    expect(Object.keys(draft.included.dish ?? {}).sort()).toEqual(
      [publishedDish.id, draftDish.id].sort(),
    );
    const forged = await fetch(`${server.baseUrl}/preview?token=${link.token.slice(0, -2)}xx`);
    expect(forged.status).toBe(401);
    await forged.body?.cancel();

    // Publish and deliver.
    // Publishing advances the revision (DB-01): the reordered draft was revision 2.
    const published = await action(created.id, 'publish');
    expect(published).toMatchObject({ status: 'published', revision: 3, publishedRevision: 3 });
    // A save still based on the pre-publish revision is a conflict and does not
    // overwrite the publication.
    const stalePublish = await request(server, 'PATCH', `${base}/content/entries/${created.id}`, {
      session: admin,
      body: { revision: 2, title: 'Stale after publish' },
    });
    expect(stalePublish.status).toBe(409);
    await stalePublish.body?.cancel();
    const delivered = await deliver('berlin');
    expect(delivered.status).toBe(200);
    expect(delivered.headers.get('cache-control')).toContain('public');
    const body = (await delivered.json()) as Resolved;
    expect(body.data.layout.map((block) => block.id)).toEqual([
      'dishes-1',
      'hero-1',
      'gallery-1',
      'intro-1',
      'hours-1',
    ]);
    expect(body.unavailableBlocks).toEqual([]);
    expect(body.included.dish?.[publishedDish.id]).toMatchObject({ name: 'Tagliatelle' });
    expect(body.included.dish?.[draftDish.id]).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('Secret special');
    expect(body.included.location?.[locationId]).toMatchObject({ openingHours: OPENING_HOURS });
    const asset = body.included.media?.[media.id];
    expect(asset).toMatchObject({ id: media.id, contentType: 'image/png', url: media.url });
    expect(asset?.url).toMatch(/^\/media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/);

    const versions = await json<{ data: { revision: number }[] }>(
      request(server, 'GET', `${base}/content/entries/${created.id}/versions`, { session: admin }),
      200,
    );
    expect(versions.data.map((version) => version.revision)).toEqual([published.revision]);
  });

  it('keeps delivering the published snapshot until the next publish, restores and unpublishes', async () => {
    const entry = await createPage('history', [hero('Version one'), hours()]);
    const v1 = await action(entry.id, 'publish');
    expect(v1).toMatchObject({
      revision: entry.revision + 1,
      publishedRevision: entry.revision + 1,
    });

    // Edit after publishing: the draft changes, delivery does not.
    const edited = await save(v1, {
      title: 'History (edited)',
      data: { layout: [hero('Version two'), intro('New text'), hours()] },
    });
    expect(edited).toMatchObject({ status: 'published', hasUnpublishedChanges: true });
    const stillOld = (await (await deliver('history')).json()) as Resolved;
    expect(stillOld.entry.title).toBe('Page history');
    expect(stillOld.data.layout.map((block) => block.id)).toEqual(['hero-1', 'hours-1']);
    expect(JSON.stringify(stillOld)).not.toContain('Version two');

    const v2 = await action(entry.id, 'publish');
    expect(v2).toMatchObject({
      revision: edited.revision + 1,
      publishedRevision: edited.revision + 1,
      hasUnpublishedChanges: false,
    });
    const fresh = (await (await deliver('history')).json()) as Resolved;
    expect(fresh.entry.title).toBe('History (edited)');
    expect(fresh.data.layout.map((block) => block.id)).toEqual(['hero-1', 'intro-1', 'hours-1']);

    const versions = await json<{ data: { revision: number; title: string }[] }>(
      request(server, 'GET', `${base}/content/entries/${entry.id}/versions`, { session: admin }),
      200,
    );
    expect(versions.data.map((version) => [version.revision, version.title])).toEqual([
      [v2.publishedRevision, 'History (edited)'],
      [v1.publishedRevision, 'Page history'],
    ]);

    // Restore the first version into the draft; delivery keeps the second until published.
    const restored = await action(entry.id, `versions/${String(v1.publishedRevision)}/restore`);
    expect(restored).toMatchObject({
      title: 'Page history',
      revision: v2.revision + 1,
      hasUnpublishedChanges: true,
    });
    expect(restored.data.layout.map((block) => block.id)).toEqual(['hero-1', 'hours-1']);
    expect(((await (await deliver('history')).json()) as Resolved).entry.title).toBe(
      'History (edited)',
    );
    const missingVersion = await request(
      server,
      'POST',
      `${base}/content/entries/${entry.id}/versions/99/restore`,
      { session: admin },
    );
    expect(missingVersion.status).toBe(404);
    await missingVersion.body?.cancel();

    const v3 = await action(entry.id, 'publish');
    expect(v3.publishedRevision).toBe(restored.revision + 1);
    const restoredDelivery = (await (await deliver('history')).json()) as Resolved;
    expect(restoredDelivery.entry.title).toBe('Page history');
    expect(JSON.stringify(restoredDelivery)).toContain('Version one');

    // Unpublish: no longer delivered, history kept, unpublishing twice is a conflict.
    const unpublished = await action(entry.id, 'unpublish');
    expect(unpublished).toMatchObject({ status: 'draft', publishedRevision: null });
    const gone = await deliver('history');
    expect(gone.status).toBe(404);
    await gone.body?.cancel();
    const again = await request(server, 'POST', `${base}/content/entries/${entry.id}/unpublish`, {
      session: admin,
    });
    expect(again.status).toBe(409);
    await again.body?.cancel();
    const history = await json<{ data: unknown[] }>(
      request(server, 'GET', `${base}/content/entries/${entry.id}/versions`, { session: admin }),
      200,
    );
    expect(history.data).toHaveLength(3);
  });

  it('serves uploaded media with safe headers and rejects disguised files', async () => {
    const file = await fetch(`${server.baseUrl}${media.url}`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(TINY_PNG);

    const listed = await json<{ data: { id: string; alt: string }[] }>(
      request(server, 'GET', `${base}/media`, { session: admin }),
      200,
    );
    expect(listed.data).toContainEqual(
      expect.objectContaining({ id: media.id, alt: 'Fresh pasta' }),
    );

    const disguised = new FormData();
    disguised.set('file', new File(['<script>alert(1)</script>'], 'x.png', { type: 'image/png' }));
    const rejected = await request(server, 'POST', `${base}/media`, {
      session: admin,
      body: disguised,
    });
    expect(rejected.status).toBe(400);
    await rejected.body?.cancel();
    const anonymous = await fetch(`${server.baseUrl}${base}/media`, {
      method: 'POST',
      body: pngForm(),
    });
    expect(anonymous.status).toBe(401);
    await anonymous.body?.cancel();

    for (const path of ['/media/../../etc/passwd', '/media/media/not-a-key.png']) {
      const response = await fetch(`${server.baseUrl}${path}`);
      expect(response.status, path).toBe(404);
      await response.body?.cancel();
    }
  });
});
