/**
 * The README examples, compiled by `typecheck` and run against a recording
 * fetch, so they cannot drift from the client's signatures.
 */
import { describe, expect, it } from 'vitest';
import { OrvenApiError, createOrvenClient, type ProblemDocument } from './index.js';

function respondWith(body: unknown, status = 200) {
  const urls: string[] = [];
  const fetch: typeof globalThis.fetch = (input) => {
    urls.push(input instanceof Request ? input.url : input.toString());
    return Promise.resolve(
      status === 204 ? new Response(null, { status }) : Response.json(body, { status }),
    );
  };
  return { urls, fetch };
}

describe('README examples', () => {
  it('bearer mode lists dishes', async () => {
    const { urls, fetch } = respondWith({ data: [], nextCursor: null });
    const getAccessToken = () => 'token';
    const organizationId = 'org';
    const orven = createOrvenClient({
      baseUrl: 'https://cms.example.com',
      token: () => getAccessToken(),
      fetch,
    });
    const { data: dishes } = await orven.dishes.list(organizationId, { status: 'published' });
    expect(dishes).toEqual([]);
    expect(urls[0]).toBe('https://cms.example.com/v1/organizations/org/dishes?status=published');
  });

  it('cookie-session mode creates an entry', async () => {
    const { urls, fetch } = respondWith({ id: 'e1' }, 201);
    const organizationId = 'org';
    const orven = createOrvenClient({ baseUrl: 'http://cms.test', credentials: 'include', fetch });
    await orven.content.entries.create(organizationId, {
      contentType: 'page',
      locale: 'en',
      title: 'About us',
      slug: 'about-us',
    });
    expect(urls[0]).toBe('http://cms.test/v1/organizations/org/content/entries');
  });

  it('handles conflicts by reason', async () => {
    const problem: ProblemDocument = {
      type: 'urn:orven:problem:conflict',
      title: 'Conflict',
      status: 409,
      detail: 'Slug already in use',
      code: 'conflict',
      reason: 'slug_taken',
      details: { field: 'slug' },
    };
    const { fetch } = respondWith(problem, 409);
    const orven = createOrvenClient({ baseUrl: 'http://cms.test', fetch });
    const organizationId = 'org';
    const entryId = 'e1';
    const revision = 1;
    const title = 'New';
    let handled: string | undefined;
    try {
      await orven.content.entries.update(organizationId, entryId, { revision, title });
    } catch (error) {
      if (error instanceof OrvenApiError && error.code === 'conflict') {
        if (error.reason === 'stale_revision') {
          handled = `reload ${String(error.problem?.details?.currentRevision)}`;
        } else if (error.reason === 'slug_taken' || error.reason === 'published_slug_taken') {
          handled = error.problem?.details?.field;
        }
      }
    }
    expect(handled).toBe('slug');
  });
});
