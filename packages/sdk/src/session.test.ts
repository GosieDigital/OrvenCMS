import { describe, expect, it } from 'vitest';
import { OrvenApiError, createOrvenClient, type FailedRequest } from './index.js';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: RequestInit['body'];
  credentials: RequestInit['credentials'];
}

/** A fetch mock that answers from a queue and records every request. */
function scriptedFetch(...responses: Response[]) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    calls.push({
      url: input instanceof Request ? input.url : input.toString(),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
      credentials: init?.credentials,
    });
    const next = responses.shift();
    return Promise.resolve(next ?? new Response(null, { status: 204 }));
  };
  return { calls, fetch };
}

const session = {
  user: { id: 'u1', email: 'maria@example.com', displayName: 'Maria' },
  authMethod: 'session',
  csrfToken: 'csrf-123',
  expiresAt: '2030-01-01T00:00:00.000Z',
  memberships: [],
  permissions: [],
};

describe('cookie sessions', () => {
  it('remembers the CSRF token from login and sends it on unsafe requests only', async () => {
    const { calls, fetch } = scriptedFetch(
      Response.json(session),
      Response.json({ data: [], nextCursor: null }),
      Response.json({ id: 'b1' }, { status: 201 }),
      new Response(null, { status: 204 }),
      Response.json({ id: 'b2' }, { status: 201 }),
    );
    const client = createOrvenClient({ baseUrl: 'http://cms.test', credentials: 'include', fetch });
    await client.auth.login({ email: 'maria@example.com', password: 'secret passphrase' });
    expect(calls[0]).toMatchObject({
      url: 'http://cms.test/v1/auth/login',
      method: 'POST',
      credentials: 'include',
    });
    expect(client.getCsrfToken()).toBe('csrf-123');

    await client.brands.list('org-1');
    expect(calls[1]?.headers['x-orven-csrf']).toBeUndefined();
    await client.brands.create('org-1', { name: 'Trattoria' });
    expect(calls[2]?.headers['x-orven-csrf']).toBe('csrf-123');

    await client.auth.logout();
    expect(calls[3]?.headers['x-orven-csrf']).toBe('csrf-123');
    expect(client.getCsrfToken()).toBeUndefined();
    await client.brands.create('org-1', { name: 'Other' });
    expect(calls[4]?.headers['x-orven-csrf']).toBeUndefined();
  });

  it('completes setup and reads the session', async () => {
    const { calls, fetch } = scriptedFetch(
      Response.json({
        deploymentMode: 'self-hosted',
        installed: false,
        setupAvailable: true,
        requiresSetupToken: false,
        passwordLogin: true,
      }),
      Response.json(session, { status: 201 }),
      Response.json({ ...session, csrfToken: 'csrf-456' }),
    );
    const absolute = createOrvenClient({ baseUrl: 'http://cms.test', fetch });
    expect((await absolute.setup.status()).setupAvailable).toBe(true);
    await absolute.setup.complete({
      admin: { name: 'Maria', email: 'maria@example.com', password: 'a long passphrase' },
      organization: { name: 'Trattoria' },
      defaultLocale: 'en',
      timeZone: 'Europe/Berlin',
    });
    expect(calls[1]?.url).toBe('http://cms.test/v1/setup');
    expect(absolute.getCsrfToken()).toBe('csrf-123');
    await absolute.auth.session();
    expect(absolute.getCsrfToken()).toBe('csrf-456');
  });

  it('shares the session with scoped clients and sends the active brand/location', async () => {
    const { calls, fetch } = scriptedFetch(
      Response.json(session),
      Response.json({ permissions: [] }),
      Response.json({ id: 'e1' }, { status: 201 }),
    );
    const client = createOrvenClient({ baseUrl: 'http://cms.test', fetch });
    await client.auth.session();
    const scoped = client.withScope({ brandId: 'b1', locationId: 'l1' });
    await scoped.access('org-1');
    expect(calls[1]?.headers).toMatchObject({ 'x-orven-brand': 'b1', 'x-orven-location': 'l1' });
    await scoped.content.entries.create('org-1', {
      contentType: 'page',
      locale: 'en',
      title: 'Home',
    });
    expect(calls[2]?.headers['x-orven-csrf']).toBe('csrf-123');
  });

  it('reports failed requests to onError before throwing', async () => {
    const problem = {
      type: 'urn:orven:problem:unauthenticated',
      title: 'Unauthorized',
      status: 401,
      detail: 'Session expired',
      code: 'unauthenticated',
    };
    const { fetch } = scriptedFetch(new Response(JSON.stringify(problem), { status: 401 }));
    const failures: FailedRequest[] = [];
    const client = createOrvenClient({
      baseUrl: 'http://cms.test',
      fetch,
      onError: (error, request) => {
        expect(error.status).toBe(401);
        failures.push(request);
      },
    });
    await expect(client.organizations.list()).rejects.toBeInstanceOf(OrvenApiError);
    expect(failures).toEqual([{ method: 'GET', path: '/v1/organizations' }]);
  });

  it('does not fail on non-JSON error bodies', async () => {
    const { fetch } = scriptedFetch(new Response('Bad gateway', { status: 502 }));
    const client = createOrvenClient({ baseUrl: 'http://cms.test', fetch });
    await expect(client.system.health()).rejects.toMatchObject({
      status: 502,
      code: 'http_error',
      problem: undefined,
    });
  });
});

describe('content, members and media', () => {
  it('builds the content entry, version and preview routes', async () => {
    const { calls, fetch } = scriptedFetch(
      Response.json({ data: [], nextCursor: null }),
      Response.json({ id: 'e1', revision: 2 }),
      Response.json({ id: 'e1' }),
      Response.json({ id: 'e1' }),
      Response.json({ id: 'e1' }),
      Response.json({ token: 't', url: '/preview?token=t', expiresAt: 'x' }, { status: 201 }),
      Response.json({ data: [] }),
      new Response(null, { status: 204 }),
    );
    const client = createOrvenClient({ baseUrl: 'http://cms.test/', fetch });
    await client.content.entries.list('o1', { contentType: 'page', locale: 'en' });
    await client.content.entries.update('o1', 'e1', { revision: 1, title: 'New' });
    await client.content.entries.publish('o1', 'e1', { revision: 2 });
    await client.content.entries.unpublish('o1', 'e1');
    await client.content.entries.restore('o1', 'e1', 3);
    const token = await client.content.entries.previewToken('o1', 'e1');
    await client.content.entries.versions('o1', 'e1');
    await client.content.entries.delete('o1', 'e1');
    const base = 'http://cms.test/v1/organizations/o1/content/entries';
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `GET ${base}?contentType=page&locale=en`,
      `PATCH ${base}/e1`,
      `POST ${base}/e1/publish`,
      `POST ${base}/e1/unpublish`,
      `POST ${base}/e1/versions/3/restore`,
      `POST ${base}/e1/preview-token`,
      `GET ${base}/e1/versions`,
      `DELETE ${base}/e1`,
    ]);
    expect(calls[1]?.body).toBe('{"revision":1,"title":"New"}');
    expect(calls[2]?.body).toBe('{"revision":2}');
    expect(client.resolveUrl(token.url)).toBe('http://cms.test/preview?token=t');
    expect(client.resolveUrl('https://cdn.example.com/a.png')).toBe(
      'https://cdn.example.com/a.png',
    );
  });

  it('manages members and access', async () => {
    const { calls, fetch } = scriptedFetch(
      Response.json({ permissions: ['content:read'] }),
      Response.json({ data: [] }),
      Response.json({ id: 'm1' }, { status: 201 }),
      new Response(null, { status: 204 }),
    );
    const client = createOrvenClient({ baseUrl: 'http://cms.test', fetch });
    expect((await client.access('o1')).permissions).toEqual(['content:read']);
    await client.members.list('o1');
    await client.members.add('o1', { email: 'a@b.de', role: 'editor', brandId: 'b1' });
    await client.members.revoke('o1', 'm1');
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET http://cms.test/v1/organizations/o1/access',
      'GET http://cms.test/v1/organizations/o1/members',
      'POST http://cms.test/v1/organizations/o1/members',
      'DELETE http://cms.test/v1/organizations/o1/members/m1',
    ]);
  });

  it('uploads media as multipart form data without a JSON content type', async () => {
    const { calls, fetch } = scriptedFetch(
      Response.json({ id: 'm1', url: '/media/x' }, { status: 201 }),
      Response.json({ id: 'm1', alt: 'Pasta' }),
    );
    const client = createOrvenClient({ baseUrl: 'http://cms.test', fetch, csrfToken: 'c' });
    const file = new File([new Uint8Array([1, 2, 3])], 'pasta.png', { type: 'image/png' });
    await client.media.upload('o1', { file, alt: 'Pasta' });
    const body = calls[0]?.body;
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get('alt')).toBe('Pasta');
    const uploaded = (body as FormData).get('file');
    expect(uploaded instanceof File ? uploaded.name : null).toBe('pasta.png');
    expect(calls[0]?.headers['content-type']).toBeUndefined();
    expect(calls[0]?.headers['x-orven-csrf']).toBe('c');
    await client.media.update('o1', 'm1', { alt: 'Pasta' });
    expect(calls[1]).toMatchObject({ method: 'PATCH', body: '{"alt":"Pasta"}' });
  });

  it('sends the brand and location of a scoped media upload', async () => {
    const { calls, fetch } = scriptedFetch(
      Response.json({ id: 'm1' }, { status: 201 }),
      Response.json({ id: 'm2' }, { status: 201 }),
    );
    const client = createOrvenClient({ baseUrl: 'http://cms.test', fetch, csrfToken: 'c' });
    const file = new File([new Uint8Array([1])], 'logo.png', { type: 'image/png' });
    await client.media.upload('o1', { file, brandId: 'b1', locationId: 'l1' });
    expect((calls[0]?.body as FormData).get('brandId')).toBe('b1');
    expect((calls[0]?.body as FormData).get('locationId')).toBe('l1');
    await client.media.upload('o1', { file, brandId: null });
    expect((calls[1]?.body as FormData).has('brandId')).toBe(false);
    expect((calls[1]?.body as FormData).has('locationId')).toBe(false);
  });

  it('reads the delivery API', async () => {
    const { calls, fetch } = scriptedFetch(
      Response.json({ data: {}, included: {} }),
      Response.json({ data: [], nextCursor: null }),
      Response.json({ data: {}, included: {} }),
      Response.json({ data: {}, included: {} }),
    );
    const client = createOrvenClient({ baseUrl: 'http://cms.test', fetch });
    await client.delivery.get('o1', 'page', 'home', { locale: 'en', brandId: 'b1' });
    await client.delivery.list('o1', 'blogPost', { locale: 'de', limit: 5 });
    await client.delivery.get('o1', 'siteSettings', null, { locale: 'en' });
    await client.delivery.preview('tok en');
    expect(calls.map((call) => call.url)).toEqual([
      'http://cms.test/delivery/v1/o1/page/home?locale=en&brandId=b1',
      'http://cms.test/delivery/v1/o1/blogPost?locale=de&limit=5',
      'http://cms.test/delivery/v1/o1/siteSettings?locale=en',
      'http://cms.test/preview?token=tok+en',
    ]);
  });
});
