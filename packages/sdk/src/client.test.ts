import { describe, expect, it } from 'vitest';
import { OrvenApiError, createOrvenClient } from './index.js';

function recordingFetch(response: Response) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push({ url, init });
    return Promise.resolve(response);
  };
  return { calls, fetch };
}

describe('createOrvenClient', () => {
  it('sends authenticated JSON requests with query parameters', async () => {
    const { calls, fetch } = recordingFetch(Response.json({ data: [], nextCursor: null }));
    const client = createOrvenClient({
      baseUrl: 'https://cms.example.com/',
      token: () => 'tok',
      fetch,
    });
    await client.dishes.list('org-1', { limit: 5, status: 'published', brandId: undefined });
    expect(calls[0]?.url).toBe(
      'https://cms.example.com/v1/organizations/org-1/dishes?limit=5&status=published',
    );
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it('requires the reviewed revision when publishing and sends it (D12)', async () => {
    const calls: { init: RequestInit | undefined }[] = [];
    const fetch: typeof globalThis.fetch = (_input, init) => {
      calls.push({ init });
      return Promise.resolve(Response.json({ id: 'x' }));
    };
    const client = createOrvenClient({ baseUrl: 'http://api', fetch });
    await client.dishes.publish('o1', 'd1', { revision: 3 });
    expect((calls[0]?.init?.headers as Record<string, string>)['if-match']).toBe('"3"');
    await client.content.entries.publish('o1', 'e1', { revision: 4 });
    expect(calls[1]?.init?.body).toBe('{"revision":4}');
    // Compile-time contract (checked by typecheck, never run): no publish without a revision.
    const _withoutRevision = async () => {
      // @ts-expect-error -- options with the revision are required
      await client.dishes.publish('o1', 'd1');
      // @ts-expect-error -- the revision is required
      await client.content.entries.publish('o1', 'e1', {});
    };
    expect(typeof _withoutRevision).toBe('function');
  });

  it('serializes bodies', async () => {
    const { calls, fetch } = recordingFetch(Response.json({ id: 'o1' }, { status: 201 }));
    const client = createOrvenClient({ baseUrl: 'http://api', fetch });
    await client.organizations.create({ name: 'Org' });
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBe('{"name":"Org"}');
  });

  it('throws OrvenApiError carrying the problem document', async () => {
    const problem = {
      type: 'urn:orven:problem:not_found',
      title: 'Not Found',
      status: 404,
      detail: 'Dish "x" not found',
      code: 'not_found',
    };
    const { fetch } = recordingFetch(new Response(JSON.stringify(problem), { status: 404 }));
    const client = createOrvenClient({ baseUrl: 'http://api', fetch });
    const error = await client.dishes.get('o', 'x').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OrvenApiError);
    expect(error).toMatchObject({ status: 404, code: 'not_found', message: 'Dish "x" not found' });
  });

  it('exposes the stable conflict reason and public details', async () => {
    const problem = {
      type: 'urn:orven:problem:conflict',
      title: 'Conflict',
      status: 409,
      detail: 'The entry was changed by someone else; reload and retry',
      code: 'conflict',
      reason: 'stale_revision',
      details: { currentRevision: 5 },
    };
    const { fetch } = recordingFetch(new Response(JSON.stringify(problem), { status: 409 }));
    const client = createOrvenClient({ baseUrl: 'http://api', fetch });
    const error = await client.content.entries
      .update('o', 'e', { revision: 4, title: 'x' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OrvenApiError);
    expect(error).toMatchObject({ status: 409, code: 'conflict', reason: 'stale_revision' });
    expect((error as OrvenApiError).problem?.details?.currentRevision).toBe(5);
  });

  it('leaves the reason undefined for problems without one', async () => {
    const problem = { type: 't', title: 'Conflict', status: 409, detail: 'd', code: 'conflict' };
    const { fetch } = recordingFetch(new Response(JSON.stringify(problem), { status: 409 }));
    const client = createOrvenClient({ baseUrl: 'http://api', fetch });
    const error = await client.dishes.get('o', 'x').catch((caught: unknown) => caught);
    expect((error as OrvenApiError).reason).toBeUndefined();
  });

  it('handles 204 responses', async () => {
    const { fetch } = recordingFetch(new Response(null, { status: 204 }));
    const client = createOrvenClient({ baseUrl: 'http://api', fetch });
    await expect(client.dishes.delete('o', 'd')).resolves.toBeUndefined();
  });
});
