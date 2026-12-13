/**
 * Mocked integration tests: the showcase services drive a real `@orven/sdk` client whose `fetch`
 * is the in-memory fake in `src/test/fake-orven.ts`. They verify request shapes, error mapping
 * and workspace handling. They do not prove anything about a live OrvenCMS server; the opt-in
 * live suite (`orven.live.test.ts`) does that.
 */
import { describe, expect, it, vi } from 'vitest';
import { ALICE, ORG_A, ORG_B, ORG_FOREIGN, VICTOR, createFakeOrven } from '../../test/fake-orven';
import type { FakeOrvenOptions } from '../../test/fake-orven';
import type { ConnectedDraft } from '../../lib/orven';
import {
  NoOrganizationError,
  TabContextChangedError,
  assertTabUser,
  buildOrvenClient,
  selectOrvenContext,
} from './client.server';
import { signIn } from './auth.server';
import {
  changeEntry,
  deleteMedia,
  getEntry,
  getOverview,
  listContentTypes,
  listEntries,
  listMedia,
  saveEntry,
  updateMediaAlt,
  uploadMedia,
} from './orven.service';

const API = 'https://cms.example.test';

function setup(options: FakeOrvenOptions = {}, cookie?: string, defaultOrganizationId?: string) {
  const fake = createFakeOrven(options);
  /** Signs a user in through the real sign-in path and returns their per-request client. */
  const signedIn = async (who: { email: string; password: string } = ALICE) => {
    const result = await signIn(
      { apiUrl: API },
      { email: who.email, password: who.password },
      { fetch: fake.fetch },
    );
    if (!result.ok) throw new Error(result.message);
    return {
      session: result.session,
      client: buildOrvenClient({ apiUrl: API }, { session: result.session, fetch: fake.fetch }),
    };
  };
  const context = async (who?: { email: string; password: string }) =>
    selectOrvenContext(
      (await signedIn(who)).client,
      { defaultOrganizationId, locale: undefined },
      cookie,
    );
  return { fake, signedIn, context };
}

const draft = (over: Partial<ConnectedDraft> = {}): ConnectedDraft => ({
  title: 'Spring menu',
  slug: 'spring-menu',
  excerpt: 'New dishes',
  body: '## Starters\n\nWild **garlic** soup.',
  coverImageId: null,
  seoTitle: '',
  seoDescription: '',
  ...over,
});

const createPost = async (
  ctx: Awaited<ReturnType<ReturnType<typeof setup>['context']>>,
  over = {},
) => {
  const result = await saveEntry(ctx, {
    kind: 'draft',
    contentType: 'blogPost',
    intent: 'save',
    draft: draft(over),
    bodyChanged: true,
  });
  if (!result.ok) throw new Error(result.message);
  return result.entry;
};

const png = () => new File([new Uint8Array([137, 80, 78, 71])], 'dish.png', { type: 'image/png' });

describe('workspace resolution', () => {
  it('uses the organization from the cookie when the user is a member', async () => {
    const { context } = setup({}, ORG_B);
    const ctx = await context();
    expect(ctx.organization.id).toBe(ORG_B);
    expect(ctx.locale).toBe('en');
  });

  it('ignores a forged cookie for an organization the user does not belong to', async () => {
    const { context, fake } = setup({}, ORG_FOREIGN, ORG_B);
    const ctx = await context();
    expect(ctx.organization.id).toBe(ORG_B);
    // Nothing was requested from the foreign organization.
    expect(fake.calls.some((call) => call.path.includes(ORG_FOREIGN))).toBe(false);
  });

  it('falls back to the first membership and fails clearly without one', async () => {
    const { context, fake } = setup({}, 'not-a-uuid');
    expect((await context()).organization.id).toBe(ORG_A);
    fake.organizations.clear();
    await expect(context()).rejects.toBeInstanceOf(NoOrganizationError);
  });

  it('acts as the signed-in user: their session cookie, never a bearer token', async () => {
    const { signedIn, fake } = setup();
    const { client, session } = await signedIn();
    const ctx = await selectOrvenContext(
      client,
      { defaultOrganizationId: undefined, locale: undefined },
      undefined,
    );
    await listEntries(ctx, { contentType: 'blogPost', limit: 10 });
    const authenticated = fake.calls.filter((call) => call.path !== '/v1/auth/login');
    expect(authenticated.length).toBeGreaterThan(0);
    for (const call of authenticated) {
      expect(call.authorization).toBeNull();
      expect(call.cookie).toBe(`orven_session=${session.token}`);
    }
  });

  it('shows each user only their own organizations', async () => {
    const { context, signedIn } = setup({}, ORG_A);
    // Victor is a member of ORG_B only: his ORG_A preference is ignored.
    const victor = await context(VICTOR);
    expect(victor.organizations.map((o) => o.id)).toEqual([ORG_B]);
    expect(victor.organization.id).toBe(ORG_B);
    // Asking for ORG_A directly as Victor: 404, as for an organization that does not exist.
    const { client } = await signedIn(VICTOR);
    await expect(client.organizations.get(ORG_A)).rejects.toMatchObject({ status: 404 });
    const alice = await context(ALICE);
    expect(alice.organizations.map((o) => o.id)).toEqual([ORG_A, ORG_B]);
  });

  describe('per-tab organization (strict, Phase 3A.1 F7)', () => {
    const select = async (who: typeof ALICE | typeof VICTOR, requested: string) => {
      const { signedIn } = setup();
      const { client } = await signedIn(who);
      return selectOrvenContext(
        client,
        { defaultOrganizationId: ORG_A, locale: undefined },
        requested,
        { strict: true },
      );
    };

    it('uses the organization the tab names when the user is a member', async () => {
      expect((await select(ALICE, ORG_B)).organization.id).toBe(ORG_B);
      expect((await select(ALICE, ORG_A)).organization.id).toBe(ORG_A);
    });

    it('refuses instead of falling back for an organization the user is not a member of', async () => {
      // Victor is a member of ORG_B only. A lenient (cookie) lookup would fall back to ORG_B;
      // a tab that named ORG_A must not silently read or write ORG_B.
      await expect(select(VICTOR, ORG_A)).rejects.toBeInstanceOf(TabContextChangedError);
      await expect(select(ALICE, ORG_FOREIGN)).rejects.toMatchObject({ reason: 'workspace' });
    });

    it('refuses a malformed organization id without asking OrvenCMS', async () => {
      const { signedIn, fake } = setup();
      const { client } = await signedIn(ALICE);
      const before = fake.calls.length;
      for (const bad of ['', 'not-a-uuid', `${ORG_A} `, '../organizations']) {
        await expect(
          selectOrvenContext(client, { defaultOrganizationId: ORG_A, locale: undefined }, bad, {
            strict: true,
          }),
        ).rejects.toBeInstanceOf(TabContextChangedError);
      }
      expect(fake.calls.length).toBe(before);
    });

    it('keeps the lenient fallback for the cookie', async () => {
      const { context } = setup({}, ORG_A);
      expect((await context(VICTOR)).organization.id).toBe(ORG_B);
    });
  });

  describe('per-tab user (Phase 3A.1 F8)', () => {
    it('accepts a tab without a user and a tab of the same user', async () => {
      const { session } = await setup().signedIn(ALICE);
      expect(() => assertTabUser(session, undefined)).not.toThrow();
      expect(() => assertTabUser(session, session.userId)).not.toThrow();
    });

    it('refuses a tab that shows another user than the session', async () => {
      const { session } = await setup().signedIn(VICTOR);
      expect(() => assertTabUser(session, ALICE.id)).toThrow(TabContextChangedError);
      expect(() => assertTabUser(session, '')).toThrow(TabContextChangedError);
      try {
        assertTabUser(session, ALICE.id);
      } catch (error) {
        expect(error).toMatchObject({ reason: 'account' });
      }
    });
  });

  it('sends the CSRF token of the session on unsafe requests only', async () => {
    const { signedIn, fake } = setup();
    const { client, session } = await signedIn();
    const ctx = await selectOrvenContext(
      client,
      { defaultOrganizationId: ORG_A, locale: undefined },
      undefined,
    );
    await createPost(ctx);
    const post = fake.calls.find(
      (call) => call.method === 'POST' && call.path.endsWith('/content/entries'),
    );
    expect(post?.csrf).toBe(session.csrfToken);
    const get = fake.calls.find(
      (call) => call.method === 'GET' && call.path === '/v1/organizations',
    );
    expect(get?.csrf).toBeNull();
  });
});

describe('content', () => {
  it('describes the content types and which one the editor handles', async () => {
    const { context } = setup();
    const types = await listContentTypes(await context());
    expect(types.map((t) => [t.name, t.kind, t.editable])).toEqual([
      ['page', 'collection', false],
      ['blogPost', 'collection', true],
      ['siteSettings', 'single', false],
    ]);
  });

  it('creates a blog post with rich text in the organization locale', async () => {
    const { context, fake } = setup();
    const created = await createPost(await context());
    const stored = fake.entries.get(created.entry.id);
    expect(stored).toMatchObject({ organizationId: ORG_A, locale: 'de', revision: 1 });
    expect(stored?.data).toEqual({
      excerpt: 'New dishes',
      body: {
        type: 'doc',
        content: [
          { type: 'heading', level: 2, children: [{ text: 'Starters' }] },
          {
            type: 'paragraph',
            children: [{ text: 'Wild ' }, { text: 'garlic', marks: ['bold'] }, { text: ' soup.' }],
          },
        ],
      },
    });
    expect(created.draft?.body).toBe('## Starters\n\nWild **garlic** soup.');
  });

  it('updates with the revision, keeps unknown fields and publishes on request', async () => {
    const { context, fake } = setup();
    const ctx = await context();
    const created = await createPost(ctx);
    const stored = fake.entries.get(created.entry.id);
    if (stored) stored.data = { ...stored.data, related: [{ id: 'other' }] };

    const result = await saveEntry(ctx, {
      kind: 'draft',
      id: created.entry.id,
      contentType: 'blogPost',
      revision: 1,
      intent: 'publish',
      draft: draft({ title: 'Spring menu 2026', seoTitle: 'Spring' }),
      bodyChanged: false,
    });
    expect(result.ok).toBe(true);
    const saved = fake.entries.get(created.entry.id);
    // Save → revision 2; publish of revision 2 → revision 3 (the API's DB-01 behaviour).
    expect(saved).toMatchObject({
      title: 'Spring menu 2026',
      revision: 3,
      publishedRevision: 3,
      status: 'published',
    });
    expect(saved?.data.related).toEqual([{ id: 'other' }]);
    expect(saved?.data.seo).toEqual({ metaTitle: 'Spring' });
    const publish = fake.calls.find((call) => call.path.endsWith('/publish'));
    expect(publish?.method).toBe('POST');
  });

  it('reports a stale revision as a conflict and changes nothing', async () => {
    const { context, fake } = setup();
    const ctx = await context();
    const created = await createPost(ctx);
    const result = await saveEntry(ctx, {
      kind: 'draft',
      id: created.entry.id,
      contentType: 'blogPost',
      revision: 7,
      intent: 'save',
      draft: draft({ title: 'Mine' }),
      bodyChanged: false,
    });
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(fake.entries.get(created.entry.id)?.title).toBe('Spring menu');
  });

  it('puts server validation errors on the form fields', async () => {
    const { context } = setup();
    const ctx = await context();
    await createPost(ctx);
    const duplicate = await saveEntry(ctx, {
      kind: 'draft',
      contentType: 'blogPost',
      intent: 'save',
      draft: draft(),
      bodyChanged: true,
    });
    expect(duplicate).toMatchObject({
      ok: false,
      code: 'validation',
      fieldErrors: { slug: 'Another entry already uses this slug.' },
    });

    // Title-and-slug saves send no data; the fake rejects the missing body with 422 issues.
    const missingBody = await saveEntry(ctx, {
      kind: 'basics',
      contentType: 'blogPost',
      intent: 'save',
      draft: { title: 'No body', slug: 'no-body' },
    });
    expect(missingBody).toMatchObject({ ok: false, fieldErrors: { body: 'Body is required' } });
  });

  it('validates locally before calling the API', async () => {
    const { context, fake } = setup();
    const ctx = await context();
    const before = fake.calls.length;
    const result = await saveEntry(ctx, {
      kind: 'draft',
      contentType: 'blogPost',
      intent: 'save',
      draft: draft({ slug: 'Not A Slug', seoTitle: 'x'.repeat(71) }),
      bodyChanged: true,
    });
    expect(result).toMatchObject({ ok: false, code: 'validation' });
    expect(!result.ok && Object.keys(result.fieldErrors ?? {})).toEqual(['slug', 'seoTitle']);
    // Only the (cached) schema lookup may have happened; no write.
    expect(fake.calls.slice(before).every((call) => call.method === 'GET')).toBe(true);
  });

  it('refuses unsupported Markdown instead of dropping it', async () => {
    const { context, fake } = setup();
    const result = await saveEntry(await context(), {
      kind: 'draft',
      contentType: 'blogPost',
      intent: 'save',
      draft: draft({ body: '| a | b |\n|---|---|' }),
      bodyChanged: true,
    });
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { body: expect.stringMatching(/Tables/) },
    });
    expect(fake.entries.size).toBe(0);
  });

  it('pages through entries with the cursor', async () => {
    const { context } = setup();
    const ctx = await context();
    for (const n of [1, 2, 3]) await createPost(ctx, { slug: `post-${String(n)}` });
    const first = await listEntries(ctx, { contentType: 'blogPost', limit: 2 });
    expect(first.data).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await listEntries(ctx, {
      contentType: 'blogPost',
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.data).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });

  it('publishes, unpublishes and deletes', async () => {
    const { context, fake } = setup();
    const ctx = await context();
    const { entry } = await createPost(ctx);
    expect(
      await changeEntry(ctx, { id: entry.id, action: 'publish', revision: entry.revision + 1 }),
    ).toMatchObject({ ok: false, code: 'conflict' });
    expect(
      await changeEntry(ctx, { id: entry.id, action: 'publish', revision: entry.revision }),
    ).toMatchObject({
      ok: true,
      entry: { status: 'published' },
    });
    expect(await changeEntry(ctx, { id: entry.id, action: 'unpublish' })).toMatchObject({
      ok: true,
      entry: { status: 'draft' },
    });
    expect(await changeEntry(ctx, { id: entry.id, action: 'delete' })).toEqual({
      ok: true,
      entry: null,
    });
    expect(fake.entries.size).toBe(0);
  });

  it('keeps organizations apart', async () => {
    const { signedIn, fake } = setup();
    const { client } = await signedIn();
    const ctxA = await selectOrvenContext(
      client,
      { defaultOrganizationId: ORG_A, locale: undefined },
      undefined,
    );
    const ctxB = await selectOrvenContext(
      client,
      { defaultOrganizationId: ORG_B, locale: undefined },
      undefined,
    );
    const { entry } = await createPost(ctxA);
    // The entry id is known, but the request runs in organization B: the API answers 404.
    await expect(getEntry(ctxB, entry.id)).rejects.toMatchObject({ status: 404 });
    expect(await changeEntry(ctxB, { id: entry.id, action: 'delete' })).toMatchObject({
      code: 'not_found',
    });
    expect((await listEntries(ctxB, { contentType: 'blogPost', limit: 50 })).data).toEqual([]);
    expect(fake.entries.has(entry.id)).toBe(true);
  });
});

describe('errors', () => {
  it('maps a missing permission to forbidden', async () => {
    const { context } = setup({ permissions: ['content:read'] });
    const ctx = await context();
    const result = await saveEntry(ctx, {
      kind: 'draft',
      contentType: 'blogPost',
      intent: 'save',
      draft: draft(),
      bodyChanged: true,
    });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('reports an ended session (401) and logs without the session token', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { signedIn, fake } = setup();
    const { client, session } = await signedIn();
    const ctx = await selectOrvenContext(
      client,
      { defaultOrganizationId: undefined, locale: undefined },
      undefined,
    );
    // Logged out elsewhere, password changed, or expired: OrvenCMS forgets the session.
    fake.revokeSessionsOf(ALICE.id);
    await expect(
      selectOrvenContext(
        client,
        { defaultOrganizationId: undefined, locale: undefined },
        undefined,
      ),
    ).rejects.toMatchObject({ status: 401 });
    const saved = await saveEntry(ctx, {
      kind: 'basics',
      contentType: 'page',
      intent: 'save',
      draft: { title: 'x', slug: 'x' },
    });
    expect(saved).toMatchObject({ ok: false, code: 'unauthorized' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('GET /v1/organizations → 401'));
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(session.token);
    expect(logged).not.toContain(session.csrfToken);
    warn.mockRestore();
  });

  it('maps an unreachable server to unavailable', async () => {
    const { context } = setup();
    const ctx = await context();
    const offline = createFakeOrven({ offline: true });
    const offlineCtx = {
      ...ctx,
      client: buildOrvenClient(
        { apiUrl: API },
        {
          session: {
            apiCookie: 'orven_session',
            userId: '01a00000-0000-7000-8000-000000000001',
            token: 'x'.repeat(43),
            csrfToken: 'y'.repeat(43),
          },
          fetch: offline.fetch,
        },
      ),
    };
    const result = await saveEntry(offlineCtx, {
      kind: 'basics',
      contentType: 'page',
      intent: 'save',
      draft: { title: 'x', slug: 'x' },
    });
    expect(result).toMatchObject({ ok: false, code: 'unavailable' });
    expect(!result.ok && result.message).not.toContain('10.0.0.7');
  });
});

describe('media', () => {
  it('uploads, describes, lists with preview URLs and deletes', async () => {
    const { context } = setup();
    const ctx = await context();
    const uploaded = await uploadMedia(ctx, { file: png(), alt: ' Soup ' });
    if (!uploaded.ok) throw new Error(uploaded.message);
    expect(uploaded.asset).toMatchObject({
      fileName: 'dish.png',
      alt: 'Soup',
      url: `${API}/media/${ORG_A}/${uploaded.asset.id}.png`,
      previewUrl: `${API}/media/${ORG_A}/${uploaded.asset.id}.png`,
    });
    expect(await updateMediaAlt(ctx, { id: uploaded.asset.id, alt: '' })).toMatchObject({
      ok: true,
      asset: { alt: null },
    });
    const page = await listMedia(ctx, {});
    expect(page.data.map((a) => a.id)).toEqual([uploaded.asset.id]);
    expect(await deleteMedia(ctx, { id: uploaded.asset.id })).toEqual({ ok: true });
  });

  it('checks type and size before anything leaves this server', async () => {
    const { context, fake } = setup();
    const ctx = await context();
    const before = fake.calls.length;
    const svg = new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' });
    expect(await uploadMedia(ctx, { file: svg, alt: '' })).toMatchObject({
      ok: false,
      code: 'validation',
    });
    const huge = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    expect(await uploadMedia(ctx, { file: huge, alt: '' })).toMatchObject({
      ok: false,
      code: 'validation',
    });
    expect(fake.calls.length).toBe(before);
  });

  it('reports a file that content still uses as a conflict', async () => {
    const { context } = setup();
    const ctx = await context();
    const uploaded = await uploadMedia(ctx, { file: png(), alt: '' });
    if (!uploaded.ok) throw new Error(uploaded.message);
    await createPost(ctx, { coverImageId: uploaded.asset.id });
    expect(await deleteMedia(ctx, { id: uploaded.asset.id })).toMatchObject({
      ok: false,
      code: 'conflict',
    });
  });
});

describe('overview', () => {
  it('counts the first page of each list', async () => {
    const { context } = setup();
    const ctx = await context();
    await createPost(ctx);
    const overview = await getOverview(ctx, 'cms.example.test');
    expect(overview.organization.id).toBe(ORG_A);
    expect(overview.contentTypes.find((t) => t.name === 'blogPost')).toMatchObject({
      count: 1,
      more: false,
    });
    expect(overview.media).toEqual({ count: 0, more: false });
  });
});
