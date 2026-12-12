/**
 * D12 stage 1 against the real server and PostgreSQL: publishing without the
 * reviewed revision still works but is marked deprecated, and concurrent
 * publishes of the same revision are serialized (exactly one wins; dishes
 * 412, content 409).
 *
 * Requires ORVEN_TEST_DATABASE_URL (see .env.example).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  completeSetup,
  expectJson,
  request,
  startTestServer,
  type SetupSession,
  type TestServer,
} from './support/server.js';

interface Revisioned {
  id: string;
  revision: number;
}

describe('publishing names the reviewed revision (D12 stage 1)', () => {
  let server: TestServer;
  let admin: SetupSession;
  let base: string;

  beforeAll(async () => {
    server = await startTestServer();
    admin = await completeSetup(server, 'owner@example.test');
    base = `/v1/organizations/${admin.organizationId}`;
  });

  afterAll(async () => {
    await server.close();
  });

  const newDish = async (name: string) =>
    expectJson<Revisioned>(
      await request(server, 'POST', `${base}/dishes`, { session: admin, body: { name } }),
      201,
    );

  const newPage = async (slug: string) =>
    expectJson<Revisioned>(
      await request(server, 'POST', `${base}/content/entries`, {
        session: admin,
        body: {
          contentType: 'page',
          locale: 'en',
          template: 'standard',
          title: slug,
          slug,
          data: { layout: [] },
        },
      }),
      201,
    );

  it('marks a publish without a revision as deprecated, but still publishes', async () => {
    const dish = await newDish('Tagliatelle');
    const dishResponse = await request(server, 'POST', `${base}/dishes/${dish.id}/publish`, {
      session: admin,
    });
    expect(dishResponse.headers.get('deprecation')).toMatch(/^@\d+$/);
    expect(dishResponse.headers.get('link')).toMatch(
      /^<https:\/\/[^>]+publish-revision-migration\.md>; rel="deprecation"/,
    );
    expect((await expectJson<{ status: string }>(dishResponse, 200)).status).toBe('published');

    const page = await newPage('about');
    const pageResponse = await request(
      server,
      'POST',
      `${base}/content/entries/${page.id}/publish`,
      { session: admin },
    );
    expect(pageResponse.headers.get('deprecation')).toMatch(/^@\d+$/);
    expect(pageResponse.headers.get('link')).toMatch(
      /^<https:\/\/[^>]+publish-revision-migration\.md>; rel="deprecation"/,
    );
    expect((await expectJson<{ status: string }>(pageResponse, 200)).status).toBe('published');
  });

  it('sends no deprecation signal when the revision is named', async () => {
    const dish = await newDish('Ravioli');
    const response = await request(server, 'POST', `${base}/dishes/${dish.id}/publish`, {
      session: admin,
      headers: { 'if-match': `"${String(dish.revision)}"` },
    });
    expect(response.headers.get('deprecation')).toBeNull();
    expect(response.headers.get('link')).toBeNull();
    await expectJson(response, 200);
  });

  it('lets exactly one of concurrent dish publishes of the same revision win (412)', async () => {
    const dish = await newDish('Lasagne');
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(server, 'POST', `${base}/dishes/${dish.id}/publish`, {
          session: admin,
          headers: { 'if-match': `"${String(dish.revision)}"` },
        }),
      ),
    );
    const statuses = responses.map((response) => response.status).sort();
    for (const response of responses) await response.body?.cancel();
    expect(statuses).toEqual([200, 412, 412, 412, 412]);
    const versions = await expectJson<{ data: unknown[] }>(
      await request(server, 'GET', `${base}/dishes/${dish.id}/versions`, { session: admin }),
      200,
    );
    expect(versions.data).toHaveLength(1);
  });

  it('lets exactly one of concurrent content publishes of the same revision win (409)', async () => {
    const page = await newPage('race');
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(server, 'POST', `${base}/content/entries/${page.id}/publish`, {
          session: admin,
          body: { revision: page.revision },
        }),
      ),
    );
    const statuses = responses.map((response) => response.status).sort();
    for (const response of responses) await response.body?.cancel();
    expect(statuses).toEqual([200, 409, 409, 409, 409]);
    const versions = await expectJson<{ data: unknown[] }>(
      await request(server, 'GET', `${base}/content/entries/${page.id}/versions`, {
        session: admin,
      }),
      200,
    );
    expect(versions.data).toHaveLength(1);
  });
});
